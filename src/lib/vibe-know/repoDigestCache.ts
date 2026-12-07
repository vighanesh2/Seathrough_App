import {
  fetchRepoSourceFiles,
  type RepoSourceFile,
} from "@/lib/data-flow/repoFiles";

type CachedRepo = {
  fullName: string;
  ref: string;
  private: boolean;
  files: RepoSourceFile[];
  expiresAt: number;
};

const TTL_MS = 8 * 60 * 1000;
const cache = new Map<string, CachedRepo>();
const inflight = new Map<string, Promise<CachedRepo>>();

function cacheKey(fullName: string, ref: string | undefined, maxFiles: number) {
  return `${fullName.toLowerCase()}@${(ref || "default").toLowerCase()}#${maxFiles}`;
}

/**
 * Shared short-TTL cache so intake → suggest → run → detail don't re-download
 * the same public repo four times in one session.
 */
export async function getCachedRepoSourceFiles(input: {
  fullName: string;
  ref?: string;
  maxFiles?: number;
}): Promise<CachedRepo> {
  const maxFiles = input.maxFiles ?? 90;
  const key = cacheKey(input.fullName, input.ref, maxFiles);
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit;

  const pending = inflight.get(key);
  if (pending) return pending;

  const job = (async () => {
    const fetched = await fetchRepoSourceFiles({
      fullName: input.fullName,
      ref: input.ref,
      maxFiles,
    });
    const row: CachedRepo = {
      fullName: fetched.fullName,
      ref: fetched.ref,
      private: fetched.private,
      files: fetched.files,
      expiresAt: Date.now() + TTL_MS,
    };
    cache.set(key, row);
    return row;
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, job);
  return job;
}

/** Prefer files whose path/content look related to the check + feature. */
export function pickRelevantFiles(
  files: RepoSourceFile[],
  query: string,
  limit = 14,
): RepoSourceFile[] {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOP.has(t));
  const scored = files
    .map((f) => {
      const path = f.path.toLowerCase();
      const head = f.content.slice(0, 2500).toLowerCase();
      let score = 0;
      for (const t of tokens) {
        if (path.includes(t)) score += 6;
        if (head.includes(t)) score += 2;
      }
      if (/(auth|login|register|password|jwt|session|middleware|security|env)/i.test(path)) {
        score += 3;
      }
      if (/\.(ts|tsx|js|jsx|py)$/i.test(path)) score += 1;
      return { f, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.f.path.localeCompare(b.f.path));

  const picked = scored.slice(0, limit).map((x) => x.f);
  if (picked.length >= Math.min(6, limit)) return picked;

  // Fallback: a small stable slice so the model still has context.
  const rest = files
    .filter((f) => !picked.some((p) => p.path === f.path))
    .sort((a, b) => a.path.localeCompare(b.path))
    .slice(0, Math.max(0, limit - picked.length));
  return [...picked, ...rest];
}

const STOP = new Set([
  "the",
  "and",
  "for",
  "that",
  "with",
  "from",
  "this",
  "into",
  "when",
  "user",
  "users",
  "app",
  "code",
  "file",
  "ensure",
  "verify",
  "check",
  "confirm",
  "should",
  "must",
  "have",
  "been",
  "using",
  "before",
  "after",
  "their",
  "them",
  "are",
  "was",
  "will",
]);

/** Compact digest for one check — much smaller than full intake digest. */
export function formatCheckDigest(input: {
  fullName: string;
  ref: string;
  files: RepoSourceFile[];
  feature: string;
  checkLabel: string;
}): string {
  const relevant = pickRelevantFiles(
    input.files,
    `${input.feature} ${input.checkLabel}`,
    12,
  );
  const bodies = relevant.map((f) => {
    const clipped = f.content.replace(/\r\n/g, "\n").slice(0, 700);
    return `--- ${f.path} ---\n${clipped}`;
  });
  return [
    `Repository: ${input.fullName}@${input.ref}`,
    `Feature: ${input.feature}`,
    `Check: ${input.checkLabel}`,
    "",
    "Relevant excerpts:",
    ...bodies,
  ].join("\n");
}

/** Pull a short snippet from cached files by path hint. */
export function snippetFromFiles(
  files: RepoSourceFile[],
  pathHint: string,
  maxChars = 900,
): { path: string; code: string } | null {
  const hint = pathHint.trim().toLowerCase();
  if (!hint || hint === "—" || hint === "-") return null;
  const base = hint.split("/").pop() || hint;
  const hit =
    files.find((f) => f.path.toLowerCase() === hint) ||
    files.find((f) => f.path.toLowerCase().endsWith(`/${base}`)) ||
    files.find((f) => f.path.toLowerCase().includes(base));
  if (!hit) return null;
  const code = hit.content.replace(/\r\n/g, "\n").trim().slice(0, maxChars);
  if (!code) return null;
  return { path: hit.path, code };
}
