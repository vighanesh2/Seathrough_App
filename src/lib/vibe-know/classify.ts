import type { RepoSourceFile } from "@/lib/data-flow/repoFiles";
import type { IndexedSymbol, RepoIndex } from "@/lib/data-flow/types";
import { preferSrcPath } from "@/lib/vibe-know/appFiles";
import {
  LAYER_META,
  type VibeKnowEdge,
  type VibeKnowLayer,
  type VibeKnowLayerId,
  type VibeKnowPoint,
} from "@/lib/vibe-know/types";

type Bucket = {
  points: VibeKnowPoint[];
  captions: string[];
};

function emptyBuckets(): Record<VibeKnowLayerId, Bucket> {
  return {
    frontend: { points: [], captions: [] },
    backend: { points: [], captions: [] },
    api: { points: [], captions: [] },
    database: { points: [], captions: [] },
    authentication: { points: [], captions: [] },
    authorization: { points: [], captions: [] },
    external: { points: [], captions: [] },
    storage: { points: [], captions: [] },
    infrastructure: { points: [], captions: [] },
    background: { points: [], captions: [] },
    caching: { points: [], captions: [] },
    configuration: { points: [], captions: [] },
    security: { points: [], captions: [] },
    communication: { points: [], captions: [] },
  };
}

function add(
  bucket: Bucket,
  label: string,
  detail?: string,
  path?: string,
  caption?: string,
) {
  const key = `${label}::${detail ?? ""}`;
  if (bucket.points.some((p) => `${p.label}::${p.detail ?? ""}` === key)) return;
  bucket.points.push({ label, detail, path });
  if (caption && !bucket.captions.includes(caption)) bucket.captions.push(caption);
}

function readRootJson(
  files: RepoSourceFile[],
  name: string,
): Record<string, unknown> | null {
  const hit =
    files.find((f) => f.path === name) ||
    files.find((f) => f.path.endsWith(`/${name}`) && !f.path.includes("/"));
  if (!hit) {
    const any = files.find((f) => f.path === name || f.path.endsWith(`/${name}`));
    if (!any) return null;
    try {
      return JSON.parse(any.content) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  try {
    return JSON.parse(hit.content) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function depsFromPackage(pkg: Record<string, unknown> | null): string[] {
  if (!pkg) return [];
  const deps = {
    ...(typeof pkg.dependencies === "object" && pkg.dependencies
      ? (pkg.dependencies as Record<string, string>)
      : {}),
    ...(typeof pkg.devDependencies === "object" && pkg.devDependencies
      ? (pkg.devDependencies as Record<string, string>)
      : {}),
  };
  return Object.keys(deps);
}

/** Scan source for import/require package names. */
function depsFromImports(files: RepoSourceFile[]): string[] {
  const found = new Set<string>();
  const re =
    /(?:from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\))/g;
  for (const f of files) {
    if (!/\.(tsx?|jsx?|mjs|cjs)$/.test(f.path)) continue;
    // Cheap scan — first 80kb is enough for imports.
    const chunk = f.content.slice(0, 80_000);
    let m: RegExpExecArray | null;
    re.lastIndex = 0;
    while ((m = re.exec(chunk))) {
      const spec = (m[1] || m[2] || m[3] || "").trim();
      if (!spec || spec.startsWith(".") || spec.startsWith("@/")) continue;
      const pkg = spec.startsWith("@")
        ? spec.split("/").slice(0, 2).join("/")
        : spec.split("/")[0]!;
      found.add(pkg);
    }
  }
  return [...found];
}

const EXTERNAL_HINTS: Array<{ re: RegExp; label: string }> = [
  { re: /^stripe$|@stripe\//i, label: "Stripe" },
  { re: /^openai$|@openai\/|@ai-sdk\//i, label: "OpenAI / AI SDK" },
  { re: /groq|@groq/i, label: "Groq" },
  { re: /firebase/i, label: "Firebase" },
  { re: /resend|sendgrid|nodemailer|postmark/i, label: "Email" },
  { re: /twilio/i, label: "Twilio" },
  { re: /sentry/i, label: "Sentry" },
  { re: /posthog|mixpanel|segment/i, label: "Analytics" },
  { re: /cloudinary|uploadthing/i, label: "Media / uploads" },
  // Runtime browser automation only — not Playwright test runners.
  { re: /^@browserbasehq\/|^browserbase$|^browserless$/i, label: "Browser automation" },
  { re: /@aws-sdk\//i, label: "AWS" },
  { re: /@supabase\/supabase-js/i, label: "Supabase" },
];

function summarizeFramework(deps: string[], index: RepoIndex): string {
  if (deps.includes("next") || (index.frameworks ?? []).some((f) => f.includes("next"))) {
    return "Next.js";
  }
  if (deps.includes("react")) return "React";
  if (deps.some((d) => d.includes("express"))) return "Express";
  if ((index.frameworks ?? []).includes("fastapi")) return "FastAPI";
  if ((index.frameworks ?? []).includes("go")) return "Go";
  return "Application";
}

function dedupeSymbols(symbols: IndexedSymbol[]): IndexedSymbol[] {
  const byRoute = new Map<string, IndexedSymbol>();
  const sorted = [...symbols].sort((a, b) => preferSrcPath(a.path, b.path));
  for (const s of sorted) {
    const key = (s.route || s.title).toLowerCase();
    const prev = byRoute.get(key);
    if (!prev) {
      byRoute.set(key, s);
      continue;
    }
    // Prefer src/ over fixtures/packages.
    if (preferSrcPath(s.path, prev.path) < 0) byRoute.set(key, s);
  }
  return [...byRoute.values()];
}

function listBackendModules(files: RepoSourceFile[]): VibeKnowPoint[] {
  const points: VibeKnowPoint[] = [];
  const libDirs = new Set<string>();
  for (const f of files) {
    const m = f.path.match(/^src\/lib\/([^/]+)\//);
    if (m?.[1] && !["utils", "hooks", "types", "ui"].includes(m[1])) {
      libDirs.add(m[1]);
    }
    if (/^backend\/.+\.(py|ts|js)$/i.test(f.path) && !/requirements|__pycache__|\.pyc$/i.test(f.path)) {
      points.push({
        label: f.path.replace(/^backend\//, ""),
        detail: "Python / backend module",
        path: f.path,
      });
    }
  }
  for (const dir of [...libDirs].sort()) {
    points.push({
      label: `src/lib/${dir}`,
      detail: "Business / domain module",
      path: `src/lib/${dir}`,
    });
  }
  return points.slice(0, 30);
}

/** Heuristic layer extraction from app source (fixtures already filtered). */
export function classifyArchitecture(input: {
  files: RepoSourceFile[];
  index: RepoIndex;
  fullName: string;
}): { layers: VibeKnowLayer[]; edges: VibeKnowEdge[]; overview: string; framework: string } {
  const buckets = emptyBuckets();
  const pkg = readRootJson(input.files, "package.json");
  const deps = [
    ...new Set([...depsFromPackage(pkg), ...depsFromImports(input.files)]),
  ];
  const framework = summarizeFramework(deps, input.index);

  const pages = dedupeSymbols(input.index.symbols.filter((s) => s.kind === "page"));
  const apis = dedupeSymbols(input.index.symbols.filter((s) => s.kind === "api"));
  const components = dedupeSymbols(
    input.index.symbols.filter((s) => s.kind === "component"),
  );

  // —— Frontend ——
  for (const s of pages.slice(0, 40)) {
    add(buckets.frontend, s.route || s.title, s.names[0] || "page", s.path);
  }
  const routes = pages.map((p) => p.route).filter(Boolean) as string[];
  if (routes.length) {
    add(buckets.frontend, "App routes", `${routes.length} routes mapped`);
  }
  if (components.length) {
    add(buckets.frontend, "UI components", `${components.length} components indexed`);
  }
  const state = deps.find((d) => /^(zustand|jotai|redux|@reduxjs\/toolkit|recoil|xstate|@xstate\/react)$/.test(d));
  if (state) add(buckets.frontend, "State management", state);
  if (deps.includes("react") || framework === "Next.js") {
    add(buckets.frontend, "UI framework", framework === "Next.js" ? "React via Next.js" : "React");
  }
  buckets.frontend.captions.push(
    `${framework}${pages.length ? ` · ${pages.length} pages` : ""}${
      components.length ? ` · ${components.length} components` : ""
    }`,
  );

  // —— API ——
  for (const s of apis.slice(0, 40)) {
    add(buckets.api, s.route || s.title, "Route handler", s.path);
  }
  if (apis.length) {
    buckets.api.captions.push(
      `${apis.length} endpoint${apis.length === 1 ? "" : "s"}`,
    );
  }

  // —— Backend ——
  for (const p of listBackendModules(input.files)) {
    add(buckets.backend, p.label, p.detail, p.path);
  }
  if (buckets.backend.points.length) {
    buckets.backend.captions.push(
      `${buckets.backend.points.length} modules · services & business logic`,
    );
  }

  // —— Database / auth / external from deps ——
  if (deps.some((d) => /@supabase\/supabase-js|prisma|drizzle-orm|mongoose|typeorm|sequelize|pg$|postgres/.test(d))) {
    if (deps.some((d) => /supabase/.test(d))) {
      add(buckets.database, "Supabase / PostgreSQL", "@supabase/supabase-js", undefined, "PostgreSQL");
    }
    if (deps.some((d) => /prisma/.test(d))) {
      add(buckets.database, "Prisma ORM", "prisma", undefined, "Prisma");
    }
    if (deps.some((d) => /drizzle/.test(d))) {
      add(buckets.database, "Drizzle ORM", "drizzle-orm", undefined, "Drizzle");
    }
  }
  for (const f of input.files) {
    if (/\.prisma$|schema\.sql$|migrations?\//i.test(f.path)) {
      add(buckets.database, f.path.split("/").pop() || f.path, "Schema / migration", f.path);
    }
  }

  if (deps.some((d) => /@supabase\/supabase-js|@clerk|next-auth|@auth\/|better-auth|firebase/.test(d))) {
    const authDep = deps.find((d) =>
      /@supabase\/supabase-js|@clerk|next-auth|@auth\/|better-auth|firebase/.test(d),
    );
    add(
      buckets.authentication,
      authDep?.includes("supabase") ? "Supabase Auth" : authDep || "Auth library",
      authDep,
      undefined,
      authDep?.includes("supabase") ? "Supabase" : "Auth",
    );
  }
  for (const s of [...pages, ...apis]) {
    const r = `${s.route || ""} ${s.path}`.toLowerCase();
    if (/(^|\/)(login|signup|sign-up|sign-in|auth)(\/|$)/.test(r) || /authprovider|\/api\/auth\b/.test(r)) {
      add(buckets.authentication, s.route || s.title, "Auth entry", s.path);
    }
  }
  for (const f of input.files) {
    if (/AuthProvider|auth\/(login|signup|callback)/i.test(f.path) || /\/api\/auth\//i.test(f.path)) {
      add(buckets.authentication, f.path.split("/").pop() || f.path, "Auth module", f.path);
    }
  }

  // Authorization — middleware / role checks, not every "role" filename fragment in APIs
  for (const f of input.files) {
    if (/middleware\.(ts|js)$/i.test(f.path)) {
      add(buckets.authorization, "Next.js middleware", "Request / route protection", f.path);
      buckets.authorization.captions.push("Protected routes");
    }
  }
  if (deps.some((d) => /casl|accesscontrol|rbac/.test(d))) {
    add(buckets.authorization, "Access-control library", deps.find((d) => /casl|accesscontrol|rbac/.test(d)));
  }
  if (
    input.files.some((f) => /requireAuth|assertRole|checkPermission|isAdmin/i.test(f.content.slice(0, 40_000)))
  ) {
    add(buckets.authorization, "In-code permission checks", "Guards / role helpers in source");
  }

  for (const dep of deps) {
    for (const hint of EXTERNAL_HINTS) {
      if (hint.re.test(dep)) {
        add(buckets.external, hint.label, dep, undefined);
      }
    }
    if (/ioredis|^redis$|@upstash\/redis/.test(dep)) {
      add(buckets.caching, "Redis", dep, undefined, "Redis");
    }
    if (/@aws-sdk\/client-s3|uploadthing|cloudinary|@supabase\/storage-js/.test(dep)) {
      add(buckets.storage, "Object / file storage", dep, undefined, "Storage");
    }
    if (/bullmq|^bull$|inngest|graphile-worker|agenda|bee-queue/.test(dep)) {
      add(buckets.background, "Job queue", dep, undefined, "Queue");
    }
  }

  // Storage / uploads from routes
  for (const s of apis) {
    if (/upload|storage|blob|files?\b/i.test(s.route || s.path)) {
      add(buckets.storage, s.route || s.title, "Upload / file route", s.path);
    }
  }

  // Background — workers / cron packages or dedicated worker dirs (not /jobs/ API REST paths)
  for (const f of input.files) {
    if (/(^|\/)(workers?|cron|queues?)(\/|$)/i.test(f.path) || /inngest|bullmq/i.test(f.path)) {
      add(buckets.background, f.path.split("/").pop() || f.path, "Worker / scheduler", f.path);
    }
  }

  // Infrastructure
  for (const f of input.files) {
    const base = f.path.split("/").pop() || f.path;
    if (/^(Dockerfile|docker-compose\.ya?ml|vercel\.json|fly\.toml|render\.yaml)$/i.test(base)) {
      add(buckets.infrastructure, base, "Deploy / host config", f.path, base);
    }
    if (f.path.startsWith(".github/workflows/")) {
      add(buckets.infrastructure, base, "CI workflow", f.path, "GitHub Actions");
    }
  }
  if (deps.includes("next")) {
    add(buckets.infrastructure, "Vercel-ready Next.js app", "Typical Next hosting target");
  }

  // Configuration — env names + app configs (skip noise tsconfigs in packages)
  for (const f of input.files) {
    const base = f.path.split("/").pop() || f.path;
    if (/^\.env/i.test(base)) {
      const keys = f.content
        .split(/\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#") && l.includes("="))
        .map((l) => l.split("=")[0]!.trim())
        .filter((k) => /^[A-Z][A-Z0-9_]*$/.test(k))
        .slice(0, 30);
      for (const key of keys) add(buckets.configuration, key, `from ${base}`, f.path);
      if (keys.length) buckets.configuration.captions.push(`${keys.length} env names`);
    }
    if (
      f.path === "next.config.ts" ||
      f.path === "next.config.js" ||
      f.path === "next.config.mjs" ||
      f.path === "tsconfig.json" ||
      f.path === "vercel.json"
    ) {
      add(buckets.configuration, base, "App config", f.path);
    }
  }

  // Security — focused, not every endpoint
  if (pages.length || apis.length) {
    add(
      buckets.security,
      "Browser ↔ server trust boundary",
      "Client is untrusted; enforce auth and validation on the server",
    );
  }
  for (const s of apis) {
    if (/admin|secret|webhook|billing|payment/i.test(s.route || s.path)) {
      add(buckets.security, s.route || s.title, "Sensitive / privileged endpoint", s.path);
    }
  }
  if (apis.length) {
    add(
      buckets.security,
      "Public HTTP API surface",
      `${apis.length} route handlers reachable from the network`,
    );
    buckets.security.captions.push("Trust boundaries · sensitive routes");
  }

  // Communication edges
  const edges: VibeKnowEdge[] = [];
  const present = (id: VibeKnowLayerId) => buckets[id].points.length > 0;
  const link = (from: VibeKnowLayerId, to: VibeKnowLayerId, label: string) => {
    if (present(from) && present(to)) edges.push({ from, to, label });
  };
  link("frontend", "api", "HTTP");
  link("frontend", "authentication", "sign-in");
  link("api", "backend", "calls");
  link("api", "database", "queries");
  link("backend", "database", "queries");
  link("backend", "external", "SDK");
  link("api", "external", "SDK / webhooks");
  link("backend", "storage", "uploads");
  link("backend", "caching", "cache");
  link("backend", "background", "enqueue");
  link("authentication", "authorization", "identity → access");
  link("api", "authorization", "guards");

  for (const e of edges) {
    add(
      buckets.communication,
      `${LAYER_META[e.from].title} → ${LAYER_META[e.to].title}`,
      e.label,
    );
  }
  if (edges.length) {
    buckets.communication.captions.push(`${edges.length} cross-layer links`);
  }
  if (buckets.external.points.length) {
    const labels = [...new Set(buckets.external.points.map((p) => p.label))];
    // Prefer product names users recognize in the map caption.
    const preferred = ["Stripe", "OpenAI / AI SDK", "Supabase", "Groq", "Email", "Sentry"];
    labels.sort((a, b) => {
      const ai = preferred.indexOf(a);
      const bi = preferred.indexOf(b);
      const ar = ai === -1 ? 99 : ai;
      const br = bi === -1 ? 99 : bi;
      return ar - br || a.localeCompare(b);
    });
    buckets.external.captions = [labels.slice(0, 4).join(" · ")];
  }

  const layers: VibeKnowLayer[] = (Object.keys(LAYER_META) as VibeKnowLayerId[]).map(
    (id) => {
      const bucket = buckets[id];
      const detected = bucket.points.length > 0;
      const summary = detected
        ? bucket.captions[0] ||
          `${bucket.points.length} item${bucket.points.length === 1 ? "" : "s"}`
        : "Not detected in app source";
      return {
        id,
        title: LAYER_META[id].title,
        summary,
        tone: LAYER_META[id].tone,
        points: detected
          ? bucket.points.slice(0, 40)
          : [
              {
                label: LAYER_META[id].blurb,
                detail: "No matching app source or dependencies found",
              },
            ],
        detected,
      };
    },
  );

  const detectedCount = layers.filter((l) => l.detected).length;
  const repoName = input.fullName.split("/")[1] || input.fullName;
  const overview = `${repoName} looks like a ${framework} app — ${detectedCount} architecture layers found in app source (fixtures and test trees excluded).`;

  return { layers, edges, overview, framework };
}
