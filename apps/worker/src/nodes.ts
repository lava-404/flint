import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { Agent, fetch } from "undici";
import { db, decrypt } from "@flint/shared";
import { render } from "./template.js";
import type { Node } from "@flint/shared/definition";

const blocked = new BlockList();
for (const [ip, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16]] as const) blocked.addSubnet(ip, bits);
for (const [ip, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10]] as const) blocked.addSubnet(ip, bits, "ipv6");

const isBlocked = (a: { address: string; family: number }) => blocked.check(a.address, a.family === 6 ? "ipv6" : "ipv4");

const dispatcher = new Agent({
  maxResponseSize: 1_000_000,
  connect: {
    lookup(host, options, done) {
      lookup(host, { all: true }).then((list) => {
        if (list.some(isBlocked)) done(new Error("Private network addresses are blocked"), []);
        else if (options.all) done(null, list);
        else done(null, list[0].address, list[0].family);
      }, (error) => done(error, []));
    },
  },
});

async function request(config: any, userId: string, key: string) {
  const url = new URL(config.url);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only http(s) URLs are allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  if (addresses.some(isBlocked)) throw new Error("Private network addresses are blocked");

  const headers = new Headers(config.headers);
  if (config.credential) {
    const saved = await db.credential.findUnique({ where: { userId_name: { userId, name: config.credential } } });
    if (!saved) throw new Error("Credential not found");
    const secret = JSON.parse(decrypt(saved.data));
    if (url.protocol !== "https:" || url.host !== secret.host) throw new Error("Credential is not allowed for this URL");
    headers.set(secret.header, secret.value);
  }
  headers.set("idempotency-key", key);
  const hasBody = config.body !== undefined;
  if (hasBody && !headers.has("content-type")) headers.set("content-type", "application/json");

  const response = await fetch(url, {
    dispatcher,
    method: config.method ?? "GET",
    headers,
    body: hasBody ? JSON.stringify(config.body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  let body: unknown = text;
  try { body = JSON.parse(text); } catch {}
  return { status: response.status, body };
}

export async function runNode(node: Node, context: any, userId: string, key: string): Promise<any> {
  const config = render(node.config, context);
  switch (node.type) {
    case "http":
      return request(config, userId, key);
    case "transform":
      return config.output ?? null;
    case "condition": {
      const { left, operator, right } = config;
      const operations: Record<string, () => boolean> = {
        equals: () => String(left) === String(right),
        notEquals: () => String(left) !== String(right),
        greaterThan: () => Number(left) > Number(right),
        lessThan: () => Number(left) < Number(right),
        contains: () => String(left).includes(String(right)),
      };
      if (!Object.hasOwn(operations, operator)) throw new Error("Unknown operator");
      return operations[operator]();
    }
    default:
      return context.input;
  }
}
