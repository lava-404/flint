import { useState } from "react";
import type { Config, NodeType } from "@/lib/api";

const fields: Record<NodeType, string[]> = {
  manual: [], webhook: [], cron: ["pattern"], http: ["method", "url", "credential", "headers", "body"],
  condition: ["left", "operator", "right"], transform: ["output"],
};
const options: Record<string, string[]> = {
  method: ["GET", "POST", "PUT", "PATCH", "DELETE"],
  operator: ["equals", "notEquals", "greaterThan", "lessThan", "contains"],
};

function Json({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const [text, setText] = useState(value === undefined ? "" : JSON.stringify(value, null, 2));
  const [invalid, setInvalid] = useState(false);
  return (
    <>
      <textarea rows={5} value={text} data-invalid={invalid} onChange={(e) => {
        setText(e.target.value);
        try {
          onChange(e.target.value.trim() ? JSON.parse(e.target.value) : undefined);
          setInvalid(false);
        } catch {
          setInvalid(true);
        }
      }} />
      {invalid && <span className="text-red-400">Invalid JSON</span>}
    </>
  );
}

export function Fields({ type, config, onChange }: { type: NodeType; config: Config; onChange: (c: Config) => void }) {
  return fields[type].map((name) => {
    const set = (value: unknown) => onChange({ ...config, [name]: value === "" ? undefined : value });
    return (
      <label key={name} className="block text-xs capitalize text-zinc-400">
        {name}
        {["headers", "body", "output"].includes(name) ? <Json value={config[name]} onChange={set} />
          : options[name] ? (
            <select value={String(config[name] ?? options[name][0])} onChange={(e) => set(e.target.value)}>
              {options[name].map((o) => <option key={o}>{o}</option>)}
            </select>
          ) : <input value={String(config[name] ?? "")} onChange={(e) => set(e.target.value)} />}
      </label>
    );
  });
}
