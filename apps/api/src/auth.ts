import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";

const derive = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;

export const hash = async (password: string, salt = randomBytes(16).toString("hex")) => `${salt}:${(await derive(password, salt, 64)).toString("hex")}`;
export const verify = async (password: string, stored: string) => timingSafeEqual(Buffer.from(await hash(password, stored.split(":")[0])), Buffer.from(stored));
export const sign = (sub: string, secret: string) => jwt.sign({ sub }, secret, { expiresIn: "1d" });
export const userFrom = (token = "", secret: string) => (jwt.verify(token, secret, { algorithms: ["HS256"] }) as { sub: string }).sub;

export function limit(max: number, windowMs: number): RequestHandler {
  const hits = new Map<string, number>();
  setInterval(() => hits.clear(), windowMs).unref();
  return (req, res, next) => {
    const key = req.ip ?? "";
    hits.set(key, (hits.get(key) ?? 0) + 1);
    if (hits.get(key)! > max) return void res.status(429).json({ error: "Too many attempts" });
    next();
  };
}
