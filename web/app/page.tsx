"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { api, tone, type Execution, type Workflow } from "@/lib/api";

type Row = Workflow & { runs: Execution[] };

export default function Home() {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [rows, setRows] = useState<Row[]>();
  const [error, setError] = useState("");

  useEffect(() => setSignedIn(!!localStorage.getItem("token")), []);
  useEffect(() => {
    if (!signedIn) return;
    api<Workflow[]>("/workflows")
      .then((list) => Promise.all(list.map(async (w) => ({ ...w, runs: await api<Execution[]>(`/workflows/${w.id}/executions`) }))))
      .then(setRows)
      .catch((e: Error) => setError(e.message));
  }, [signedIn]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      const { token } = await api<{ token: string }>(`/auth/${mode}`, "POST", Object.fromEntries(new FormData(event.currentTarget)));
      localStorage.setItem("token", token);
      setSignedIn(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (signedIn === undefined) return null;
  if (!signedIn)
    return (
      <form onSubmit={submit} className="card mx-4 mt-24 space-y-3 sm:mx-auto sm:max-w-sm">
        <h1 className="text-xl font-semibold">Flint</h1>
        <input name="email" type="email" placeholder="Email" required />
        <input name="password" type="password" placeholder="Password (10+ characters)" minLength={10} required />
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button className="btn primary w-full">{mode === "login" ? "Log in" : "Create account"}</button>
        <button type="button" className="text-sm text-zinc-500" onClick={() => setMode(mode === "login" ? "register" : "login")}>
          {mode === "login" ? "Need an account? Register" : "Have an account? Log in"}
        </button>
      </form>
    );

  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4 sm:p-8">
      <header className="flex items-center gap-2">
        <h1 className="mr-auto text-xl font-semibold">Workflows</h1>
        <Link href="/workflows/new" className="btn primary">New workflow</Link>
        <button className="btn" onClick={() => { localStorage.removeItem("token"); setSignedIn(false); setRows(undefined); }}>Log out</button>
      </header>
      {error && <p className="text-red-400">{error}</p>}
      {!rows && !error && <p className="text-zinc-500">Loading…</p>}
      {rows?.length === 0 && <p className="card text-zinc-500">No workflows yet. Create your first one.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {rows?.map((w) => (
          <Link key={w.id} href={`/workflows/${w.id}`} className="card hover:border-zinc-600">
            <div className="flex justify-between">
              <b>{w.name}</b>
              <span className={w.enabled ? "text-emerald-400" : "text-zinc-500"}>{w.enabled ? "Enabled" : "Disabled"}</span>
            </div>
            {w.runs.length === 0 && <p className="mt-2 text-sm text-zinc-500">No executions</p>}
            {w.runs.slice(0, 3).map((r) => (
              <p key={r.id} className="mt-2 flex justify-between text-sm">
                <span className={tone(r.status)}>{r.status}</span>
                <time className="text-zinc-500">{new Date(r.createdAt).toLocaleString()}</time>
              </p>
            ))}
          </Link>
        ))}
      </div>
    </main>
  );
}
