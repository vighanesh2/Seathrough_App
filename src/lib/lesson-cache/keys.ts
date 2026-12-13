import { createHash } from "node:crypto";

/** Deterministic JSON: sorted object keys, no undefined, finite numbers only. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (value === null) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("non-finite number in cache context");
    return value;
  }
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map((v) => (v === undefined ? null : canonicalize(v)));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as object).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v === undefined) continue;
      out[k] = canonicalize(v);
    }
    return out;
  }
  throw new TypeError(`unsupported ${typeof value} in cache context`);
}

export function fingerprint(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

/**
 * Hashed keys keep raw questions out of Redis key names. Hashing is not
 * encryption or access control — eligibility decides what may be shared.
 * `{fp}` hash tags keep entry + lease in one slot if Redis Cluster is used.
 */
export function cacheKeys(namespace: string, kind: string, fp: string) {
  return {
    entry: `${namespace}:${kind}:exact:{${fp}}`,
    lease: `${namespace}:${kind}:lease:{${fp}}`,
  };
}

