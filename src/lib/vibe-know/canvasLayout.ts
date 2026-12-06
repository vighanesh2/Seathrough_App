import { FRIENDLY_TITLE } from "@/lib/vibe-know/friendly";
import type {
  VibeKnowEdge,
  VibeKnowLayer,
  VibeKnowLayerId,
  VibeKnowViewId,
} from "@/lib/vibe-know/types";

/** Default order when a view list isn’t available. */
export const CANVAS_NODE_ORDER: VibeKnowLayerId[] = [
  "frontend",
  "authentication",
  "authorization",
  "api",
  "backend",
  "external",
  "database",
  "storage",
  "infrastructure",
  "background",
  "caching",
  "configuration",
  "security",
  "communication",
];

/** Spatial stations: left = people, middle = app, right = outside, bottom = durable. */
const POSITIONS: Partial<Record<VibeKnowLayerId, { x: number; y: number }>> = {
  frontend: { x: 280, y: 40 },
  authentication: { x: 40, y: 200 },
  authorization: { x: 40, y: 340 },
  api: { x: 280, y: 220 },
  backend: { x: 520, y: 220 },
  external: { x: 760, y: 120 },
  storage: { x: 760, y: 300 },
  database: { x: 400, y: 420 },
  caching: { x: 200, y: 420 },
  background: { x: 620, y: 420 },
  infrastructure: { x: 400, y: 560 },
  configuration: { x: 160, y: 560 },
  security: { x: 640, y: 560 },
  communication: { x: 520, y: 100 },
};

export type BrandMark = "stripe" | "openai" | "supabase" | "email" | "browser";

export type CanvasNodeData = {
  id: VibeKnowLayerId;
  title: string;
  summary: string;
  tone: VibeKnowLayer["tone"];
  shape: "screen" | "door" | "engine" | "vault" | "cloud" | "platform";
  brands: BrandMark[];
  selected: boolean;
  dimmed: boolean;
  hot: boolean;
  stepIndex: number | null;
};

export function shapeFor(id: VibeKnowLayerId): CanvasNodeData["shape"] {
  if (id === "frontend") return "screen";
  if (id === "authentication" || id === "authorization" || id === "api") return "door";
  if (id === "backend" || id === "background") return "engine";
  if (id === "database" || id === "caching" || id === "storage") return "vault";
  if (id === "external") return "cloud";
  return "platform";
}

export function brandsFor(layer: VibeKnowLayer): BrandMark[] {
  if (layer.id !== "external") return [];
  const text = layer.points.map((p) => `${p.label} ${p.detail ?? ""}`).join(" ");
  const marks: BrandMark[] = [];
  if (/stripe/i.test(text)) marks.push("stripe");
  if (/openai|ai sdk|groq/i.test(text)) marks.push("openai");
  if (/supabase/i.test(text)) marks.push("supabase");
  if (/email|resend|sendgrid|nodemailer/i.test(text)) marks.push("email");
  if (/browser|browserbase/i.test(text)) marks.push("browser");
  return marks.slice(0, 4);
}

export function canvasLayers(
  layers: VibeKnowLayer[],
  order: VibeKnowLayerId[] = CANVAS_NODE_ORDER,
): VibeKnowLayer[] {
  const byId = new Map(layers.map((l) => [l.id, l]));
  return order.map((id) => byId.get(id)).filter(
    (l): l is VibeKnowLayer => Boolean(l?.detected),
  );
}

export function canvasEdges(
  edges: VibeKnowEdge[],
  nodeIds: Set<VibeKnowLayerId>,
): VibeKnowEdge[] {
  return edges.filter((e) => nodeIds.has(e.from) && nodeIds.has(e.to));
}

export function positionFor(
  id: VibeKnowLayerId,
  index: number,
): { x: number; y: number } {
  return POSITIONS[id] ?? { x: 80 + (index % 4) * 200, y: 80 + Math.floor(index / 4) * 140 };
}

/** Node order for the active map view (subset — not one giant graph). */
export function nodeOrderForView(
  viewId: VibeKnowViewId,
  views: Array<{ id: VibeKnowViewId; nodeIds: VibeKnowLayerId[] }>,
): VibeKnowLayerId[] {
  const view = views.find((v) => v.id === viewId);
  if (view?.nodeIds.length) return view.nodeIds;
  return CANVAS_NODE_ORDER;
}

export function storyCaptions(
  steps: VibeKnowLayerId[],
): string[] {
  return steps.map((id, i) => {
    const title = FRIENDLY_TITLE[id];
    if (i === 0) return `You hit ${title}`;
    if (id === "authentication") return `${title} checks who you are`;
    if (id === "authorization") return `${title} decides what you’re allowed to do`;
    if (id === "api") return `${title} takes the request`;
    if (id === "backend") return `${title} runs the rules`;
    if (id === "database") return `${title} reads or writes a record`;
    if (id === "external") return `${title} talks to Stripe / AI / etc.`;
    if (id === "storage") return `${title} handles the file`;
    return `Then ${title}`;
  });
}
