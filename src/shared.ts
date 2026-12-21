import { PrismaClient } from "@prisma/client";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

export const JWT_SECRET = required("JWT_SECRET");
const KEY = Buffer.from(required("ENCRYPTION_KEY"), "hex");
if (KEY.length !== 32) throw new Error("ENCRYPTION_KEY must be 64 hex characters");

export const db = new PrismaClient();
export const redis = () => new Redis(required("REDIS_URL"), { maxRetriesPerRequest: null });
export const queue = new Queue("flint", { connection: redis() });
export const jobOptions = { attempts: 3, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 500, removeOnFail: 500 };

export function encrypt(text: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", KEY, iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function decrypt(data: string) {
  const raw = Buffer.from(data, "base64");
  const decipher = createDecipheriv("aes-256-gcm", KEY, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}
