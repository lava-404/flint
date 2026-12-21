import { render } from "../apps/worker/src/template.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { definitionSchema, sort, isActive } from "@flint/shared/definition";
import { hash, verify, sign, userFrom } from "../apps/api/src/auth.js";

const node = (id: string, type = "transform") => ({ id, type, config: {} });
const branch = definitionSchema.parse({
  nodes: [node("yes"), node("no"), node("if", "condition")],
  edges: [{ from: "if", to: "yes", when: "true" }, { from: "if", to: "no", when: "false" }],
});

test("sorts in dependency order", () => assert.equal(sort(branch)[0].id, "if"));
test("follows only the matching branch", () => {
  const done = new Set(["if"]);
  assert.equal(isActive(branch, "yes", done, { if: true }), true);
  assert.equal(isActive(branch, "no", done, { if: true }), false);
});
test("rejects cycles", () => {
  const result = definitionSchema.safeParse({ nodes: [node("a"), node("b")], edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }] });
  assert.equal(result.success, false);
});
test("verifies passwords and tokens", async () => {
  const stored = await hash("correct horse battery");
  assert.equal(await verify("correct horse battery", stored), true);
  assert.equal(await verify("wrong password!", stored), false);
  assert.equal(userFrom(sign("u1", "s"), "s"), "u1");
  assert.throws(() => userFrom(sign("u1", "s"), "other"));
});

test("orders a diamond with the join last", () => {
  const def = definitionSchema.parse({ nodes: ["d", "b", "c", "a"].map((id) => node(id)), edges: [["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]].map(([from, to]) => ({ from, to })) });
  const order = sort(def).map((n) => n.id);
  assert.equal(order[0], "a");
  assert.equal(order[3], "d");
});
test("transforms data with templates", () => {
  const context = { input: { n: 5, name: "x" } };
  assert.deepEqual(render({ a: "{{input.n}}", b: ["hi {{input.name}}"], c: "{{input.constructor}}" }, context), { a: 5, b: ["hi x"], c: null });
});
