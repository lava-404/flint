import { z } from "zod";

const node = z.object({
  id: z.string().regex(/^[\w-]+$/),
  type: z.enum(["manual", "webhook", "cron", "http", "condition", "transform"]),
  config: z.record(z.any()).default({}),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
});
const edge = z.object({ from: z.string(), to: z.string(), when: z.enum(["true", "false"]).optional() });

export const definitionSchema = z
  .object({ nodes: z.array(node).min(1).max(100), edges: z.array(edge).max(300) })
  .superRefine((def, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const ids = new Set(def.nodes.map((n) => n.id));
    if (ids.size !== def.nodes.length) fail("Node ids must be unique");
    if (def.edges.some((e) => !ids.has(e.from) || !ids.has(e.to))) return fail("Edge references unknown node");
    if (def.nodes.filter((n) => n.type === "cron").length > 1) fail("Only one cron node is allowed");
    if (def.edges.some((e) => !!e.when !== (def.nodes.find((n) => n.id === e.from)?.type === "condition"))) fail("Condition edges need a branch, others must not have one");
    if (sort(def).length !== def.nodes.length) fail("Workflow contains a cycle");
  });

export type Definition = z.infer<typeof definitionSchema>;
export type Node = Definition["nodes"][number];

export function sort({ nodes, edges }: Definition) {
  const pending = new Map(nodes.map((n) => [n.id, edges.filter((e) => e.to === n.id).length]));
  const ready = nodes.filter((n) => pending.get(n.id) === 0);
  for (let i = 0; i < ready.length; i++) {
    for (const e of edges.filter((e) => e.from === ready[i].id)) {
      pending.set(e.to, pending.get(e.to)! - 1);
      if (pending.get(e.to) === 0) ready.push(nodes.find((n) => n.id === e.to)!);
    }
  }
  return ready;
}

export const isActive = (def: Definition, id: string, completed: Set<string>, outputs: Record<string, unknown>) => {
  const incoming = def.edges.filter((e) => e.to === id);
  return !incoming.length || incoming.some((e) => completed.has(e.from) && (!e.when || String(outputs[e.from]) === e.when));
};
