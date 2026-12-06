import type {
  VibeKnowLayer,
  VibeKnowLayerId,
  VibeKnowPoint,
} from "@/lib/vibe-know/types";

/** Short product-facing names for map nodes. */
export const FRIENDLY_TITLE: Record<VibeKnowLayerId, string> = {
  frontend: "UI",
  backend: "Server logic",
  api: "Server API",
  database: "Saved data",
  authentication: "Login",
  authorization: "Permissions",
  external: "Payments & AI",
  storage: "Uploads",
  infrastructure: "Hosting",
  background: "Background jobs",
  caching: "Cache",
  configuration: "Settings",
  security: "Safety",
  communication: "How pieces talk",
};

/** One plain sentence: what this piece is. */
export const FRIENDLY_WHAT: Record<VibeKnowLayerId, string> = {
  frontend: "The screens and buttons people click — pages and components.",
  backend: "The code that decides what should happen after a request arrives.",
  api: "The doorways the UI calls — routes that take a request and send a reply.",
  database: "Where lasting info is kept (users, projects, history).",
  authentication: "How the app knows who someone is (login, sessions, tokens).",
  authorization: "Rules for what a signed-in person is allowed to do.",
  external: "Outside services this app leans on — payments, AI, email, etc.",
  storage: "Where uploaded files and media live.",
  infrastructure: "How the app gets built and put online.",
  background: "Work that runs later so the user doesn’t wait.",
  caching: "A shortcut that remembers recent answers to stay fast.",
  configuration: "Knobs and secrets (env vars) that change how the app runs.",
  security: "The sensitive spots — where a bug or leak would hurt most.",
  communication: "Who calls whom between the pieces above.",
};

/** What breaks if you mess this up — consequence first. */
export const FRIENDLY_BREAKS: Record<VibeKnowLayerId, string> = {
  frontend: "People see a blank or broken screen — the product feels dead.",
  backend: "Features stop working even if the pages still load.",
  api: "Buttons that “call the server” fail with errors or hang forever.",
  database: "Saved stuff disappears, won’t load, or can’t be written.",
  authentication: "Nobody can sign in — or everyone gets locked out.",
  authorization: "The wrong people see private stuff, or the right people get blocked.",
  external: "Checkout, AI chat, or email may fail while the rest of the app limps on.",
  storage: "Uploads and downloads stop; images/docs go missing.",
  infrastructure: "You can’t deploy, or the live site won’t start.",
  background: "Emails, jobs, and “do this later” tasks pile up unfinished.",
  caching: "Things get slower, or users see stale info.",
  configuration: "The app won’t boot or behaves oddly in production.",
  security: "The easy places to get hacked or leak data stay hidden.",
  communication: "It’s harder to see what depends on what when you change code.",
};

/** Prefer opening these nodes first for vibe coders. */
const START_HERE_ORDER: VibeKnowLayerId[] = [
  "authentication",
  "external",
  "frontend",
  "database",
  "api",
  "backend",
  "storage",
];

export function pickStartHere(layers: VibeKnowLayer[]): VibeKnowLayerId | null {
  const detected = new Set(layers.filter((l) => l.detected).map((l) => l.id));
  for (const id of START_HERE_ORDER) {
    if (detected.has(id)) return id;
  }
  return layers.find((l) => l.detected)?.id ?? null;
}

export function friendlyOverview(fullName: string, framework: string, pieceCount: number): string {
  const repo = fullName.split("/")[1] || fullName;
  return `${repo} looks like a ${framework} app with ${pieceCount} main pieces we could spot. Click one to see what it does — and what breaks if you change it.`;
}

/** One friendly “we noticed” line from evidence. */
export function noticedLine(layer: VibeKnowLayer): string | null {
  if (!layer.detected) return null;
  const withPath = layer.points.find((p) => p.path);
  if (withPath?.path) {
    return `We noticed files like ${shortPath(withPath.path)}.`;
  }
  const label = layer.points[0]?.label;
  if (label) return `We noticed: ${label}.`;
  if (layer.summary && !/^not detected/i.test(layer.summary)) {
    return `We noticed: ${layer.summary}.`;
  }
  return null;
}

function shortPath(path: string): string {
  const parts = path.split("/");
  if (parts.length <= 3) return path;
  return parts.slice(-3).join("/");
}

export function topFiles(points: VibeKnowPoint[], limit = 3): string[] {
  const paths = points.map((p) => p.path).filter((p): p is string => Boolean(p));
  return [...new Set(paths)].slice(0, limit);
}
