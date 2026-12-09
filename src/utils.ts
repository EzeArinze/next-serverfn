/**
 * FormData → plain object for validation.
 * - Repeated keys become arrays (`<select multiple>`, checkbox groups).
 * - Next.js internal `$ACTION_*` fields are dropped.
 * - Values stay strings/Files: use schema coercion (e.g. `z.coerce.number()`).
 */
export function formDataToObject(fd: FormData): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  for (const key of new Set(fd.keys())) {
    if (key.startsWith("$ACTION_")) continue;
    const values = fd.getAll(key);
    obj[key] = values.length > 1 ? values : values[0];
  }
  return obj;
}

export function isFormData(value: unknown): value is FormData {
  return typeof FormData !== "undefined" && value instanceof FormData;
}

/**
 * Finds the first value that Next.js could not serialize into a `"use cache"` key.
 * Returns its path (e.g. `"ctx.db"`) or `null` if everything is plain data.
 */
export function findUnserializable(value: unknown, path: string, seen: Set<unknown> = new Set()): string | null {
  if (value === null || value === undefined) return null;
  const t = typeof value;
  if (t === "string" || t === "number" || t === "boolean" || t === "bigint") return null;
  if (t === "function" || t === "symbol") return path;
  if (t !== "object") return path;

  if (seen.has(value)) return null;
  seen.add(value);

  if (value instanceof Date || value instanceof URL || value instanceof RegExp) return null;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return null;

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const bad = findUnserializable(value[i], `${path}[${i}]`, seen);
      if (bad) return bad;
    }
    return null;
  }
  if (value instanceof Map) {
    for (const [k, v] of value) {
      const bad = findUnserializable(k, `${path}<key>`, seen) ?? findUnserializable(v, `${path}.get(${String(k)})`, seen);
      if (bad) return bad;
    }
    return null;
  }
  if (value instanceof Set) {
    for (const v of value) {
      const bad = findUnserializable(v, `${path}<item>`, seen);
      if (bad) return bad;
    }
    return null;
  }

  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return path; // class instance

  for (const [k, v] of Object.entries(value)) {
    const bad = findUnserializable(v, `${path}.${k}`, seen);
    if (bad) return bad;
  }
  return null;
}
