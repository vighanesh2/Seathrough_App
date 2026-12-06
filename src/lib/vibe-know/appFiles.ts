import type { RepoSourceFile } from "@/lib/data-flow/repoFiles";

/** Paths that pollute architecture maps (fixtures, datasets, demos). */
const NOISE_PATH =
  /(^|\/)(fixtures|__fixtures__|__tests__|__mocks__|testdata|tests?\/|e2e\/|cypress|playwright|stories|\.storybook|metaphor-dataset|Analytics-Dashboard|Physics-tutor-data|browser-engine|tabler-icons|coverage|\.cache)(\/|$)/i;

const KEEP_ROOT_FILE =
  /^(package\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb|package-lock\.json|tsconfig.*\.json|next\.config\.\w+|vite\.config\.\w+|vercel\.json|Dockerfile|docker-compose\.ya?ml|\.env.*|fly\.toml|render\.yaml|railway\.json)$/i;

/**
 * Keep the real app surface for architecture mapping.
 * Prefers src/, backend/, app/, pages/ and root manifests; drops fixtures/datasets.
 */
export function filterArchitectureFiles(files: RepoSourceFile[]): RepoSourceFile[] {
  const kept = files.filter((f) => {
    const path = f.path.replace(/\\/g, "/");
    if (NOISE_PATH.test(path)) return false;
    const base = path.split("/").pop() || path;
    if (path === base && KEEP_ROOT_FILE.test(base)) return true;
    if (path.startsWith("src/")) return true;
    if (path.startsWith("backend/")) return true;
    if (path.startsWith("app/") || path.startsWith("pages/")) return true;
    if (path.startsWith(".github/workflows/")) return true;
    if (isSchemaPath(path)) return true;
    if (/^packages\/(?!debug\b)/.test(path)) return true;
    return false;
  });

  // Prefer real app code when both exist.
  const hasSrc = kept.some((f) => f.path.startsWith("src/"));
  if (!hasSrc) return kept;
  return kept.filter((f) => {
    const path = f.path.replace(/\\/g, "/");
    const base = path.split("/").pop() || path;
    if (path === base && KEEP_ROOT_FILE.test(base)) return true;
    if (path.startsWith("src/") || path.startsWith("backend/")) return true;
    if (path.startsWith(".github/workflows/")) return true;
    if (path.startsWith("app/") || path.startsWith("pages/")) return true;
    if (isSchemaPath(path)) return true;
    // Drop nested package demos unless under src.
    if (path.startsWith("packages/")) return false;
    return true;
  });
}

/** SQL / Prisma / migration trees used for the Database view. */
export function isSchemaPath(path: string): boolean {
  const p = path.replace(/\\/g, "/");
  if (/\.(sql|prisma)$/i.test(p)) return true;
  if (/(^|\/)(docs\/supabase|supabase\/migrations|prisma|migrations?)\//i.test(p)) {
    return true;
  }
  return false;
}

/** Prefer schema files from the downloaded tree (even if outside src/). */
export function collectSchemaFiles(files: RepoSourceFile[]): RepoSourceFile[] {
  return files.filter((f) => isSchemaPath(f.path) && !NOISE_PATH.test(f.path));
}

export function preferSrcPath(a: string, b: string): number {
  const as = a.startsWith("src/") ? 0 : 1;
  const bs = b.startsWith("src/") ? 0 : 1;
  return as - bs || a.localeCompare(b);
}
