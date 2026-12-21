"use client";
import { addEdge, Background, Controls, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, useEdgesState, useNodesState, useReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { io } from "socket.io-client";
import { api, tone, type Config, type Definition, type Execution, type NodeType, type Workflow } from "@/lib/api";
import { Fields } from "./fields";

type FlowNode = Node<{ kind: NodeType; config: Config; status?: string }>;
const labels: Record<NodeType, string> = { manual: "Manual Trigger", webhook: "Webhook", cron: "Cron", http: "HTTP Request", condition: "Condition", transform: "Transform" };
const defaults: Partial<Record<NodeType, Config>> = { cron: { pattern: "0 * * * *" }, http: { method: "GET", url: "https://" }, condition: { operator: "equals" }, transform: { output: {} } };

function Card({ id, data, selected }: NodeProps<FlowNode>) {
  return (
    <div className={`w-44 rounded-lg border bg-zinc-900 p-3 text-sm ${selected ? "border-orange-500" : "border-zinc-700"}`}>
      {!["manual", "webhook", "cron"].includes(data.kind) && <Handle type="target" position={Position.Left} />}
      <b>{labels[data.kind]}</b>
      <p className="text-xs text-zinc-500">{id}</p>
      {data.status && <p className={tone(data.status)}>● {data.status}</p>}
      {data.kind === "condition" ? (
        ["true", "false"].map((b, i) => (
          <div key={b} className="text-right text-xs">
            {b}
            <Handle id={b} type="source" position={Position.Right} style={{ top: `${65 + i * 20}%` }} />
          </div>
        ))
      ) : <Handle type="source" position={Position.Right} />}
    </div>
  );
}
const nodeTypes = { flint: Card };

function Editor() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const flow = useReactFlow();
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [name, setName] = useState("Untitled workflow");
  const [workflow, setWorkflow] = useState<Workflow>();
  const [runs, setRuns] = useState<Execution[]>([]);
  const [runId, setRunId] = useState("");
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(id !== "new");
  const [busy, setBusy] = useState(false);

  const definition: Definition = {
    nodes: nodes.map((n) => ({ id: n.id, type: n.data.kind, config: n.data.config, position: n.position })),
    edges: edges.map((e) => ({ from: e.source, to: e.target, ...(e.sourceHandle && { when: e.sourceHandle as "true" | "false" }) })),
  };
  const snapshot = JSON.stringify([name, definition]);
  const dirty = snapshot !== saved;
  const fail = (e: unknown) => setError((e as Error).message);
  const refresh = useCallback(() => api<Execution[]>(`/workflows/${id}/executions`).then(setRuns).catch(fail), [id]);

  useEffect(() => {
    if (id === "new") return;
    api<Workflow[]>("/workflows").then((list) => {
      const found = list.find((w) => w.id === id);
      if (!found) throw new Error("Workflow not found");
      const loadedNodes: FlowNode[] = found.definition.nodes.map((n, i) => ({ id: n.id, type: "flint", position: n.position ?? { x: i * 220, y: 100 }, data: { kind: n.type, config: n.config } }));
      const loadedEdges = found.definition.edges.map((e) => ({ id: `${e.from}-${e.to}-${e.when ?? ""}`, source: e.from, target: e.to, sourceHandle: e.when ?? null }));
      setWorkflow(found);
      setName(found.name);
      setNodes(loadedNodes);
      setEdges(loadedEdges);
      setSaved(JSON.stringify([found.name, {
        nodes: loadedNodes.map((n) => ({ id: n.id, type: n.data.kind, config: n.data.config, position: n.position })),
        edges: loadedEdges.map((e) => ({ from: e.source, to: e.target, ...(e.sourceHandle && { when: e.sourceHandle }) })),
      }]));
      refresh();
    }).catch(fail).finally(() => setLoading(false));
    const socket = io(process.env.NEXT_PUBLIC_SOCKET_URL ?? "http://localhost:4000", { auth: { token: localStorage.getItem("token") } });
    socket.on("connect", refresh).on("execution", refresh).on("connect_error", () => setError("Live updates disconnected"));
    return () => void socket.disconnect();
  }, [id, refresh, setNodes, setEdges]);

  const add = (kind: NodeType, position = { x: 80 + nodes.length * 30, y: 80 + nodes.length * 30 }) =>
    setNodes((all) => [...all, { id: `${kind}-${crypto.randomUUID().slice(0, 4)}`, type: "flint", position, data: { kind, config: defaults[kind] ?? {} } }]);

  async function act(task: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try { await task(); } catch (e) { fail(e); }
    setBusy(false);
  }
  const save = (enabled = workflow?.enabled ?? false) => act(async () => {
    if (document.querySelector("[data-invalid=true]")) throw new Error("Fix invalid JSON before saving");
    const result = await api<Workflow>(id === "new" ? "/workflows" : `/workflows/${id}`, id === "new" ? "POST" : "PUT", { name, definition, enabled });
    setWorkflow(result);
    setSaved(snapshot);
    if (id === "new") router.replace(`/workflows/${result.id}`);
  });

  const run = runs.find((r) => r.id === runId) ?? runs[0];
  const selected = nodes.find((n) => n.selected);
  const shown = nodes.map((n) => ({ ...n, data: { ...n.data, status: run?.steps.find((s) => s.nodeId === n.id)?.status } }));

  if (loading) return <p className="p-8 text-zinc-500">Loading…</p>;
  return (
    <main className="flex min-h-dvh flex-col lg:h-dvh">
      <header className="flex flex-wrap items-center gap-2 border-b border-zinc-800 p-3">
        <Link href="/" className="btn">←</Link>
        <input className="!w-56" value={name} onChange={(e) => setName(e.target.value)} />
        <span className="mr-auto text-xs text-zinc-500">{dirty ? "Unsaved changes" : "Saved"}</span>
        <button className="btn primary" disabled={busy || !nodes.length} onClick={() => save()}>Save</button>
        {workflow && <>
          <button className="btn" disabled={busy} onClick={() => save(!workflow.enabled)}>{workflow.enabled ? "Disable" : "Enable"}</button>
          <button className="btn" disabled={busy || dirty} onClick={() => act(async () => { await api(`/workflows/${id}/run`, "POST", {}); setRunId(""); await refresh(); })}>Run</button>
          <button className="btn text-red-400" disabled={busy} onClick={() => confirm("Delete this workflow and its history?") && act(async () => { await api(`/workflows/${id}`, "DELETE"); router.push("/"); })}>Delete</button>
        </>}
      </header>
      {error && <p className="bg-red-950 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <nav className="flex gap-2 overflow-x-auto border-zinc-800 p-3 lg:flex-col lg:border-r">
          {(Object.keys(labels) as NodeType[]).map((k) => (
            <button key={k} className="btn shrink-0 text-left" draggable onDragStart={(e) => e.dataTransfer.setData("kind", k)} onClick={() => add(k)}>{labels[k]}</button>
          ))}
        </nav>
        <div className="h-[60dvh] lg:h-auto lg:flex-1" onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
          const kind = e.dataTransfer.getData("kind") as NodeType;
          if (kind in labels) add(kind, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
        }}>
          <ReactFlow colorMode="dark" nodes={shown} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={(c) => setEdges((all) => addEdge(c, all))} fitView={id !== "new"}>
            <Background />
            <Controls />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </div>
        <aside className="w-full space-y-3 overflow-y-auto border-t border-zinc-800 p-4 lg:w-80 lg:border-l lg:border-t-0">
          {selected ? (
            <section key={selected.id} className="space-y-3">
              <h2 className="font-semibold">{labels[selected.data.kind]}</h2>
              <Fields type={selected.data.kind} config={selected.data.config} onChange={(config) => setNodes((all) => all.map((n) => (n.id === selected.id ? { ...n, data: { ...n.data, config } } : n)))} />
              <p className="break-all text-xs text-zinc-500">
                {selected.data.kind === "webhook" ? (workflow ? `POST /api/hooks/${workflow.id}/${workflow.secret} (enable to receive)` : "Save to get the URL") : `Use {{input.…}} or {{nodes.<id>.…}}`}
              </p>
              <button className="btn text-red-400" onClick={() => flow.deleteElements({ nodes: [{ id: selected.id }] })}>Remove node</button>
            </section>
          ) : <p className="text-sm text-zinc-500">Select a node to configure it.</p>}
          <h2 className="pt-3 font-semibold">Executions</h2>
          {!runs.length && <p className="text-sm text-zinc-500">No executions yet.</p>}
          {!!runs.length && (
            <select value={run?.id} onChange={(e) => setRunId(e.target.value)}>
              {runs.map((r) => <option key={r.id} value={r.id}>{new Date(r.createdAt).toLocaleString()} · {r.status}</option>)}
            </select>
          )}
          {run?.error && <p className="text-sm text-red-400">{run.error}</p>}
          {run && [...run.steps].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).map((s) => (
            <details key={s.nodeId} className="card text-sm">
              <summary>{s.nodeId} <span className={tone(s.status)}>{s.status}</span> · attempt {s.attempts}</summary>
              <pre className="mt-2 overflow-x-auto text-xs">{s.error ?? JSON.stringify(s.output, null, 2)}</pre>
            </details>
          ))}
        </aside>
      </div>
    </main>
  );
}

export default function Page() {
  return <ReactFlowProvider><Editor /></ReactFlowProvider>;
}
