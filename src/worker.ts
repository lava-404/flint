import { Worker, DelayedError, type Job } from "bullmq";
import { db, redis, jobOptions } from "./shared.js";
import { sort, isActive, type Definition } from "./engine/definition.js";
import { runNode } from "./engine/nodes.js";

const publisher = redis();
const lockMs = Number(process.env.WORKER_LOCK_MS ?? 30_000);

async function run(job: Job) {
  if (!job.data.executionId) {
    const workflow = await db.workflow.findUnique({ where: { id: job.data.workflowId } });
    if (!workflow?.enabled) return;
    const created = await db.execution.create({ data: { workflowId: workflow.id, definition: workflow.definition!, input: {} } });
    await job.updateData({ ...job.data, executionId: created.id });
  }
  const id: string = job.data.executionId;
  const execution = await db.execution.findUnique({ where: { id }, include: { workflow: true, steps: true } });
  if (!execution || ["succeeded", "failed"].includes(execution.status)) return;
  const { userId } = execution.workflow;
  const definition = execution.definition as unknown as Definition;
  const emit = (data: object) => publisher.publish("flint:events", JSON.stringify({ userId, executionId: id, ...data }));
  const setStatus = async (status: string, error: string | null = null) => {
    await db.execution.update({ where: { id }, data: { status, error } });
    await emit({ status, error });
  };

  const previous = new Map(execution.steps.map((s) => [s.nodeId, s]));
  const context = { input: execution.input, nodes: {} as Record<string, unknown> };
  const completed = new Set<string>();

  await setStatus("running");
  for (const node of sort(definition)) {
    const active = isActive(definition, node.id, completed, context.nodes);
    const key = { executionId_nodeId: { executionId: id, nodeId: node.id } };
    const save = async (status: string, output?: any, error: string | null = null) => {
      const data = { status, output: output ?? undefined, error, attempts: job.attemptsMade + 1 };
      await db.step.upsert({ where: key, create: { executionId: id, nodeId: node.id, ...data }, update: data });
      await emit({ nodeId: node.id, step: status, error });
    };

    if (!active) { await save("skipped"); continue; }
    const done = previous.get(node.id);
    if (done?.status === "succeeded") {
      context.nodes[node.id] = done.output;
      completed.add(node.id);
      continue;
    }
    await save("running");
    try {
      context.nodes[node.id] = await runNode(node, context, userId, `${id}-${node.id}`);
      completed.add(node.id);
      await save("succeeded", context.nodes[node.id]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      await save("failed", undefined, message);
      await setStatus(job.attemptsMade + 1 < (job.opts.attempts ?? jobOptions.attempts) ? "retrying" : "failed", message);
      throw error;
    }
  }
  await setStatus("succeeded");
}

async function exclusive(job: Job, token = "") {
  const key = `flint:lock:${job.data.executionId ?? job.id}`;
  if (!(await publisher.set(key, token, "PX", lockMs, "NX"))) {
    await job.moveToDelayed(Date.now() + 1000, token);
    throw new DelayedError();
  }
  const renew = setInterval(() => publisher.pexpire(key, lockMs).catch(console.error), lockMs / 3);
  try {
    await run(job);
  } finally {
    clearInterval(renew);
    await publisher.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end", 1, key, token);
  }
}

const worker = new Worker("flint", exclusive, { connection: redis(), concurrency: 5, lockDuration: lockMs, stalledInterval: lockMs });
worker.on("error", console.error);
worker.on("failed", async (job, error) => {
  const id = job?.data.executionId;
  if (!id || !job.finishedOn) return;
  try {
    await db.step.updateMany({ where: { executionId: id, status: "running" }, data: { status: "failed", error: error.message } });
    const execution = await db.execution.update({ where: { id }, data: { status: "failed", error: error.message }, include: { workflow: true } });
    await publisher.publish("flint:events", JSON.stringify({ userId: execution.workflow.userId, executionId: id, status: "failed" }));
  } catch (cause) {
    console.error(cause);
  }
});
