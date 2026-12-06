import {
  FRIENDLY_BREAKS,
  FRIENDLY_TITLE,
  FRIENDLY_WHAT,
  noticedLine,
  topFiles,
} from "@/lib/vibe-know/friendly";
import {
  LAYER_META,
  type VibeKnowEdge,
  type VibeKnowInspector,
  type VibeKnowLayer,
  type VibeKnowLayerId,
} from "@/lib/vibe-know/types";

const WHY: Record<VibeKnowLayerId, string> = {
  frontend: "Everything else exists to make these screens work for a real person.",
  backend: "Business rules stay on the server so they can’t be skipped in the browser.",
  api: "A clear doorway lets the UI (and other clients) ask the server for things.",
  database: "Info has to survive refreshes, logouts, and new deploys.",
  authentication: "Without knowing who’s who, private features aren’t safe.",
  authorization: "Login alone isn’t enough — some actions need extra permission.",
  external: "Payments, AI, and email are usually better bought than rebuilt.",
  storage: "Big files don’t belong in the main database.",
  infrastructure: "Something has to build, host, and ship the app.",
  background: "Slow work shouldn’t make the user wait on a spinner.",
  caching: "Repeating expensive work every time gets slow and pricey.",
  configuration: "Secrets and environment knobs shouldn’t be hard-coded.",
  security: "Calling out sensitive spots makes “don’t break this” concrete.",
  communication: "Seeing who talks to whom stops you from editing in the dark.",
};

const RESPONSIBILITY: Record<VibeKnowLayerId, string> = {
  frontend: "Show the product and take user input",
  backend: "Run the rules after a request arrives",
  api: "Accept requests and return responses",
  database: "Keep lasting data and answer queries",
  authentication: "Prove who someone is",
  authorization: "Decide what they’re allowed to do",
  external: "Talk to third-party services",
  storage: "Keep uploaded files",
  infrastructure: "Build and host the app",
  background: "Do work later in the background",
  caching: "Reuse recent answers quickly",
  configuration: "Hold env vars and config",
  security: "Mark sensitive / risky surfaces",
  communication: "Show cross-piece links",
};

const DATA: Record<VibeKnowLayerId, string> = {
  frontend: "What people type, click, and see on screen",
  backend: "Validated inputs and the results of business rules",
  api: "HTTP requests and JSON (or similar) responses",
  database: "Rows / records that stick around",
  authentication: "Logins, sessions, and identity tokens",
  authorization: "Roles and allow / deny decisions",
  external: "Charges, model replies, emails, webhooks",
  storage: "Files, images, and download links",
  infrastructure: "Deploy configs and host settings",
  background: "Job payloads that run later",
  caching: "Cached keys and short-lived answers",
  configuration: "Env keys and config file values",
  security: "Privileged routes and exposure notes",
  communication: "Who calls whom, and how",
};

const FAILURE: Record<VibeKnowLayerId, string> = {
  frontend: "Users cannot use the product even if the server is fine.",
  backend: "Core flows fail; data can end up half-updated.",
  api: "Client calls error out or time out.",
  database: "Reads/writes fail; records get stuck or lost.",
  authentication: "Sign-in stops working.",
  authorization: "People get blocked — or see too much.",
  external: "Vendor features degrade while the rest may limp on.",
  storage: "Uploads and media break.",
  infrastructure: "Deploys stall or the app won’t start.",
  background: "Deferred tasks stop completing.",
  caching: "Things slow down or look stale.",
  configuration: "Boot fails or production behaves oddly.",
  security: "The weakest trust edge gets hit first.",
  communication: "Dependencies stay invisible when editing.",
};

function connectedTitles(
  id: VibeKnowLayerId,
  edges: VibeKnowEdge[],
  layers: VibeKnowLayer[],
): string[] {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const titles = new Set<string>();
  for (const e of edges) {
    if (e.from === id) {
      const t = byId.get(e.to);
      if (t?.detected) titles.add(FRIENDLY_TITLE[e.to]);
    }
    if (e.to === id) {
      const t = byId.get(e.from);
      if (t?.detected) titles.add(FRIENDLY_TITLE[e.from]);
    }
  }
  return [...titles];
}

function allFiles(layer: VibeKnowLayer): string[] {
  const paths = layer.points
    .map((p) => p.path)
    .filter((p): p is string => Boolean(p));
  return [...new Set(paths)].slice(0, 12);
}

function techLine(layer: VibeKnowLayer, framework: string): string {
  if (!layer.detected) return "Not found in this repo snapshot";
  if (layer.id === "frontend") return framework || layer.summary;
  if (layer.id === "backend") {
    if (/next/i.test(framework)) return "Next.js / Node";
    return layer.summary.split("·")[0]?.trim() || "Server modules";
  }
  return layer.summary.split("·")[0]?.trim() || FRIENDLY_TITLE[layer.id];
}

/** Build clickable-node inspector cards from classified layers + edges. */
export function buildInspectors(input: {
  layers: VibeKnowLayer[];
  edges: VibeKnowEdge[];
  framework: string;
}): Record<VibeKnowLayerId, VibeKnowInspector> {
  const out = {} as Record<VibeKnowLayerId, VibeKnowInspector>;
  for (const layer of input.layers) {
    const files = allFiles(layer);
    out[layer.id] = {
      id: layer.id,
      title: FRIENDLY_TITLE[layer.id],
      formalTitle: LAYER_META[layer.id].title,
      tech: techLine(layer, input.framework),
      what: FRIENDLY_WHAT[layer.id],
      breaks: FRIENDLY_BREAKS[layer.id],
      noticed: noticedLine(layer),
      why: WHY[layer.id],
      responsibility: RESPONSIBILITY[layer.id],
      connectedTo: connectedTitles(layer.id, input.edges, input.layers),
      sourceFiles: topFiles(layer.points, 3),
      allSourceFiles: files,
      dataHandled: DATA[layer.id],
      failureImpact: FAILURE[layer.id],
      evidence: layer.detected ? layer.points.slice(0, 16) : [],
      detected: layer.detected,
    };
  }
  return out;
}
