import type { VibeKnowLayer, VibeKnowLayerId, VibeKnowStory } from "@/lib/vibe-know/types";

type StoryDef = {
  id: string;
  label: string;
  hint: string;
  /** Need at least these detected to show the story. */
  requires: VibeKnowLayerId[];
  steps: VibeKnowLayerId[];
  /** Optional: only show if evidence labels match. */
  evidenceTest?: (layers: VibeKnowLayer[]) => boolean;
};

const DEFS: StoryDef[] = [
  {
    id: "sign-in",
    label: "Sign in",
    hint: "When someone signs in…",
    requires: ["frontend", "authentication"],
    steps: ["frontend", "authentication", "api", "authorization"],
  },
  {
    id: "pay",
    label: "Pay",
    hint: "When someone pays…",
    requires: ["external"],
    steps: ["frontend", "api", "external", "database"],
    evidenceTest: (layers) =>
      layers.some(
        (l) =>
          l.id === "external" &&
          l.detected &&
          l.points.some((p) => /stripe/i.test(`${p.label} ${p.detail ?? ""}`)),
      ),
  },
  {
    id: "ask-ai",
    label: "Ask AI",
    hint: "When someone talks to AI…",
    requires: ["external"],
    steps: ["frontend", "api", "backend", "external"],
    evidenceTest: (layers) =>
      layers.some(
        (l) =>
          l.id === "external" &&
          l.detected &&
          l.points.some((p) => /openai|ai sdk|groq/i.test(`${p.label} ${p.detail ?? ""}`)),
      ),
  },
  {
    id: "upload",
    label: "Upload",
    hint: "When someone uploads a file…",
    requires: ["storage"],
    steps: ["frontend", "api", "storage"],
  },
  {
    id: "save",
    label: "Save data",
    hint: "When something gets saved…",
    requires: ["database"],
    steps: ["frontend", "api", "backend", "database"],
  },
];

/** Feature stories vibe coders can follow — only ones the repo supports. */
export function buildStories(layers: VibeKnowLayer[]): VibeKnowStory[] {
  const detected = new Set(layers.filter((l) => l.detected).map((l) => l.id));

  return DEFS.flatMap((def) => {
    if (!def.requires.every((id) => detected.has(id))) return [];
    if (def.evidenceTest && !def.evidenceTest(layers)) return [];
    const steps = def.steps.filter((id) => detected.has(id));
    if (steps.length < 2) return [];
    return [
      {
        id: def.id,
        label: def.label,
        hint: def.hint,
        steps,
      },
    ];
  }).slice(0, 4);
}
