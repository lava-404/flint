const get = (source: any, path: string) =>
  path.split(".").reduce((value, key) => (value != null && Object.hasOwn(value, key) ? value[key] : undefined), source);

export function render(value: any, context: object): any {
  if (typeof value === "string") {
    const whole = value.match(/^\{\{\s*([\w.-]+)\s*\}\}$/);
    if (whole) return get(context, whole[1]) ?? null;
    return value.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, path) => String(get(context, path) ?? ""));
  }
  if (Array.isArray(value)) return value.map((v) => render(v, context));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, render(v, context)]));
  return value;
}

