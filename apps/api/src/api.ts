import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { hash, verify, sign, userFrom, limit } from "./auth.js";
import { Server } from "socket.io";
import { z } from "zod";
import { db, queue, redis, encrypt, jobOptions, required } from "@flint/shared";
import { definitionSchema, type Definition } from "@flint/shared/definition";

const JWT_SECRET = required("JWT_SECRET");
const app = express();
app.use(express.json({ limit: "256kb" }));

const account = z.object({ email: z.string().email().toLowerCase(), password: z.string().min(10).max(200) });
const token = (id: string) => ({ token: sign(id, JWT_SECRET) });
app.use("/auth", limit(20, 60_000));

app.post("/auth/register", async (req, res) => {
  const { email, password } = account.parse(req.body);
  if (await db.user.findUnique({ where: { email } })) return void res.status(409).json({ error: "Email already registered" });
  const user = await db.user.create({ data: { email, password: await hash(password) } });
  res.status(201).json(token(user.id));
});

app.post("/auth/login", async (req, res) => {
  const { email, password } = account.parse(req.body);
  const user = await db.user.findUnique({ where: { email } });
  if (!user || !(await verify(password, user.password))) return void res.status(401).json({ error: "Invalid credentials" });
  res.json(token(user.id));
});

async function enqueue(workflow: { id: string; definition: unknown }, input: object) {
  const execution = await db.execution.create({ data: { workflowId: workflow.id, definition: workflow.definition as object, input } });
  try {
    await queue.add("run", { executionId: execution.id }, jobOptions);
  } catch (error) {
    await db.execution.update({ where: { id: execution.id }, data: { status: "failed", error: "Could not queue execution" } });
    throw error;
  }
  return { executionId: execution.id };
}

app.post("/hooks/:id/:secret", async (req, res) => {
  const workflow = await db.workflow.findFirst({ where: { id: req.params.id, secret: req.params.secret, enabled: true } });
  const definition = workflow?.definition as unknown as Definition | undefined;
  if (!workflow || !definition?.nodes.some((n) => n.type === "webhook")) return void res.sendStatus(404);
  res.status(202).json(await enqueue(workflow, { body: req.body ?? null, query: req.query }));
});

const auth: RequestHandler = (req, res, next) => {
  try {
    res.locals.userId = userFrom(req.headers.authorization?.replace("Bearer ", ""), JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Unauthorized" });
  }
};
app.use(auth);

const workflowSchema = z.object({ name: z.string().min(1).max(100), definition: definitionSchema, enabled: z.boolean().default(false) });

async function schedule(id: string, definition: Definition, enabled: boolean) {
  const cron = definition.nodes.find((n) => n.type === "cron");
  if (!enabled || !cron) return void (await queue.removeJobScheduler(id));
  await queue.upsertJobScheduler(id, { pattern: String(cron.config.pattern) }, { name: "cron", data: { workflowId: id }, opts: jobOptions });
}

const owned = async (id: string, userId: string) => db.workflow.findFirstOrThrow({ where: { id, userId } });

app.get("/workflows", async (_req, res) => {
  res.json(await db.workflow.findMany({ where: { userId: res.locals.userId } }));
});

app.post("/workflows", async (req, res) => {
  const data = workflowSchema.parse(req.body);
  const workflow = await db.workflow.create({ data: { ...data, userId: res.locals.userId, secret: randomBytes(24).toString("hex") } });
  try {
    await schedule(workflow.id, data.definition, data.enabled);
  } catch (error) {
    await db.workflow.delete({ where: { id: workflow.id } });
    throw error;
  }
  res.status(201).json(workflow);
});

app.put("/workflows/:id", async (req, res) => {
  const data = workflowSchema.parse(req.body);
  const { id } = await owned(req.params.id, res.locals.userId);
  await schedule(id, data.definition, data.enabled);
  res.json(await db.workflow.update({ where: { id }, data }));
});

app.delete("/workflows/:id", async (req, res) => {
  const { id } = await owned(req.params.id, res.locals.userId);
  await queue.removeJobScheduler(id);
  await db.workflow.delete({ where: { id } });
  res.sendStatus(204);
});

app.post("/workflows/:id/run", async (req, res) => {
  const workflow = await owned(req.params.id, res.locals.userId);
  res.status(202).json(await enqueue(workflow, req.body ?? {}));
});

app.get("/workflows/:id/executions", async (req, res) => {
  const { id } = await owned(req.params.id, res.locals.userId);
  res.json(await db.execution.findMany({ where: { workflowId: id }, orderBy: { createdAt: "desc" }, take: 50, include: { steps: true } }));
});

app.put("/credentials/:name", async (req, res) => {
  const secret = z.object({ host: z.string().min(1), header: z.string().min(1), value: z.string().min(1) }).parse(req.body);
  const key = { userId: res.locals.userId as string, name: req.params.name };
  const data = encrypt(JSON.stringify(secret));
  await db.credential.upsert({ where: { userId_name: key }, create: { ...key, data }, update: { data } });
  res.sendStatus(204);
});

const errors: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof z.ZodError) return void res.status(400).json({ error: error.issues });
  if (error.code === "P2025") return void res.sendStatus(404);
  if (error.code === "P2002") return void res.sendStatus(409);
  if (error.status < 500) return void res.status(error.status).json({ error: "Bad request" });
  console.error(error);
  res.status(500).json({ error: "Internal server error" });
};
app.use(errors);

const server = createServer(app);
const io = new Server(server, { cors: { origin: process.env.WEB_ORIGIN ?? "http://localhost:3000" } });
io.use((socket, next) => {
  try {
    socket.join(userFrom(socket.handshake.auth.token, JWT_SECRET));
    next();
  } catch {
    next(new Error("Unauthorized"));
  }
});

const subscriber = redis();
await subscriber.subscribe("flint:events");
subscriber.on("message", (_channel, message) => {
  const { userId, ...event } = JSON.parse(message);
  io.to(userId).emit("execution", event);
});

const port = Number(process.env.PORT ?? 4000);
server.listen(port, () => console.log(`Flint API on :${port}`));
