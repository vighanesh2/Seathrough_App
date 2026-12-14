import { canonicalJson, fingerprint } from "@/lib/lesson-cache/keys";

/** Same canonical JSON + SHA-256 the lesson cache uses for its keys. */
export function requestHash(kind: string, input: unknown): string {
  return fingerprint({ kind, input });
}

export { canonicalJson };

/** Client-generated, opaque, bounded. */
export function validIdempotencyKey(raw: string | null): string | null {
  const key = raw?.trim() ?? "";
  return /^[A-Za-z0-9_.:-]{8,128}$/.test(key) ? key : null;
}
