import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { io, type Socket } from "socket.io-client";
import { db, queue, redis } from "@flint/shared";
const store = redis();

const base = "http://127.0.0.1:4100";
const hits: Record<string, { key?: string }[]> = {};
let failures = 0;
let hang = 0;
const target = createServer((req, res) => {
  (hits[req.url!] ??= []).push({ key: req.headers["idempotency-key"] as string });
  if (req.url === "/flaky" && failures-- > 0) return void res.writeHead(500).end();
  if (req.url === "/slow" && hang-- > 0) return;
  setTimeout(() => res.end('{"ok":true}'), 300);
});
let children: ChildProcess[] = [];
let api: ChildProcess;

const start = (file: string, preload: string[] = []) =>
  spawn(process.execPath, ["--import", "tsx", ...preload, file], { env: { ...process.env, PORT: "4100", WORKER_LOCK_MS: "2000" }, stdio: ["ignore", "ignore", "inherit"] });
const worker = (preload = ["--import", "./tests/allow-loopback.mjs"]) => {
  const child = start("apps/worker/src/worker.ts", preload);
  children.push(child);
  return child;
};
async function until<T>(check: () => Promise<T> | T, ms = 30_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const value = await Promise.resolve().then(check).catch(() => undefined);
    if (value) return value as NonNullable<T>;
  }
  throw new Error("Timed out");
}
async function call(path: string, token = "", body?: unknown, method = body ? "POST" : "GET") {
  const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const user = async () => (await call("/auth/register", "", { email: `${crypto.randomUUID()}@test.dev`, password: "long-password-1" })).body.token as string;
const url = (path: string) => `http://127.0.0.1:${(target.address() as { port: number }).port}${path}`;
const http = (id: string, config: object) => ({ id, type: "http", config });
async function create(token: string, nodes: { id: string }[], enabled = false) {
  const edges = nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id }));
  const res = await call("/workflows", token, { name: "t", enabled, definition: { nodes, edges } });
  assert.equal(res.status, 201);
  return res.body as { id: string; secret: string };
}
const run = async (token: string, id: string) => (await call(`/workflows/${id}/run`, token, {})).body.executionId as string;
const finished = (id: string) =>
  until(async () => {
    const found = await db.execution.findUnique({ where: { id }, include: { steps: true } });
    return found && ["succeeded", "failed"].includes(found.status) ? found : null;
  });

let alice: string;
let bob: string;
before(async () => {
  await new Promise<void>((done) => target.listen(0, "127.0.0.1", done));
  api = start("apps/api/src/api.ts");
  await until(async () => (await fetch(base)).status);
  [alice, bob] = [await user(), await user()];
});
beforeEach(async () => {
  await store.flushdb();
  for (const key in hits) delete hits[key];
  failures = hang = 0;
});
afterEach(async () => {
  await Promise.all(children.map((c) => c.exitCode !== null || c.signalCode ? null : new Promise((done) => c.once("exit", done).kill("SIGKILL"))));
  children = [];
});
after(async () => {
  api.kill("SIGKILL");
  target.closeAllConnections();
  target.close();
  const client = await queue.client;
  await queue.close();
  client.disconnect();
  await db.$disconnect();
  store.disconnect();
});

test("authenticates and isolates users", async () => {
  assert.equal((await call("/workflows", "bad")).status, 401);
  const { id } = await create(alice, [{ id: "a", type: "manual" } as { id: string }]);
  assert.equal((await call("/workflows", alice)).body.some((w: { id: string }) => w.id === id), true);
  assert.equal((await call("/workflows", bob)).body.length, 0);
  assert.equal((await call(`/workflows/${id}/executions`, bob)).status, 404);
  assert.equal((await call(`/workflows/${id}/run`, bob, {})).status, 404);
  assert.equal((await call(`/workflows/${id}`, bob, undefined, "DELETE")).status, 404);
});

test("encrypts credentials and blocks unsafe requests", async () => {
  await call("/credentials/api", alice, { host: "203.0.113.1", header: "x-key", value: "topsecret" }, "PUT");
  const saved = await db.credential.findFirstOrThrow({ where: { name: "api" } });
  assert.equal(saved.data.includes("topsecret"), false);
  worker([]);
  for (const [token, config, message] of [
    [alice, { url: "http://169.254.169.254/" }, /Private network/],
    [alice, { url: "http://localhost:1/" }, /Private network|fetch failed/],
    [alice, { url: "http://203.0.113.1/", credential: "api" }, /not allowed/],
    [bob, { url: "https://203.0.113.1/", credential: "api" }, /not found/],
  ] as const) {
    const { id } = await create(token, [http("h", config)]);
    const result = await finished(await run(token, id));
    assert.equal(result.status, "failed");
    assert.match(result.error!, message);
  }
});

test("retries and resumes after successful nodes", async () => {
  failures = 1;
  worker();
  const { id } = await create(alice, [http("one", { url: url("/once") }), http("two", { url: url("/flaky") })]);
  const result = await finished(await run(alice, id));
  assert.equal(result.status, "succeeded");
  assert.equal(hits["/once"].length, 1);
  assert.equal(hits["/flaky"].length, 2);
  assert.equal(hits["/flaky"][0].key, hits["/flaky"][1].key);
});

for (const [crashes, expected] of [[1, "succeeded"], [2, "failed"]] as const) {
  test(`${crashes} worker crash(es) end as ${expected}`, async () => {
    hang = crashes;
    const { id } = await create(alice, [http("s", { url: url("/slow") })]);
    let current = worker();
    const executionId = await run(alice, id);
    for (let i = 1; i <= crashes; i++) {
      await until(() => hits["/slow"]?.length === i);
      current.kill("SIGKILL");
      current = worker();
    }
    const result = await finished(executionId);
    assert.equal(result.status, expected);
    assert.equal(result.steps.some((s) => s.status === "running"), false);
  });
}

test("runs duplicate deliveries once and separate executions independently", async () => {
  const { id } = await create(alice, [http("d", { url: url("/dup") })]);
  const first = await run(alice, id);
  await queue.add("run", { executionId: first });
  const second = await run(alice, id);
  worker();
  worker();
  await Promise.all([finished(first), finished(second)]);
  await until(async () => (await queue.getJobCountByTypes("waiting", "active", "delayed")) === 0);
  assert.equal(hits["/dup"].length, 2);
});

test("accepts webhooks and fires cron schedules", async () => {
  worker();
  const hook = await create(alice, [{ id: "w", type: "webhook" } as { id: string }], true);
  assert.equal((await call(`/hooks/${hook.id}/wrong`, "", {})).status, 404);
  const accepted = await call(`/hooks/${hook.id}/${hook.secret}`, "", { a: 1 });
  assert.equal((await finished(accepted.body.executionId)).status, "succeeded");
  const cron = await create(alice, [{ id: "c", type: "cron", config: { pattern: "* * * * * *" } } as { id: string }], true);
  await until(() => db.execution.findFirst({ where: { workflowId: cron.id, status: "succeeded" } }));
  await call(`/workflows/${cron.id}`, alice, undefined, "DELETE");
});

test("delivers events only to the owner", async () => {
  const connect = (token: string) => {
    const socket = io(base, { auth: { token }, transports: ["websocket"] });
    const events: { executionId: string; status?: string }[] = [];
    socket.on("execution", (e) => events.push(e));
    return new Promise<{ socket: Socket; events: typeof events }>((done, fail) => socket.on("connect", () => done({ socket, events })).on("connect_error", (e) => { socket.close(); fail(e); }));
  };
  await assert.rejects(connect("bad"), /Unauthorized/);
  const [owner, other] = [await connect(alice), await connect(bob)];
  worker();
  const { id } = await create(alice, [{ id: "a", type: "manual" } as { id: string }]);
  const executionId = await run(alice, id);
  await until(() => owner.events.some((e) => e.executionId === executionId && e.status === "succeeded"));
  assert.equal(other.events.length, 0);
  owner.socket.close();
  other.socket.close();
});
