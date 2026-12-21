export type NodeType = "manual" | "webhook" | "cron" | "http" | "condition" | "transform";
export type Config = Record<string, unknown>;
export interface Definition {
  nodes: { id: string; type: NodeType; config: Config; position?: { x: number; y: number } }[];
  edges: { from: string; to: string; when?: "true" | "false" }[];
}
export interface Workflow { id: string; name: string; enabled: boolean; secret: string; definition: Definition }
export interface Step { nodeId: string; status: string; output: unknown; error: string | null; attempts: number; updatedAt: string }
export interface Execution { id: string; status: string; error: string | null; createdAt: string; steps: Step[] }

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const token = localStorage.getItem("token");
  const response = await fetch(`/api${path}`, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 401 && !path.startsWith("/auth")) {
    localStorage.removeItem("token");
    location.assign("/");
  }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = data?.error;
    throw new Error(Array.isArray(error) ? error.map((e: { message: string }) => e.message).join(", ") : error ?? `Request failed (${response.status})`);
  }
  return data as T;
}

export const tone = (status?: string) =>
  status === "succeeded" ? "text-emerald-400" : status === "failed" ? "text-red-400" : status === "running" || status === "retrying" ? "text-amber-400" : "text-zinc-500";
