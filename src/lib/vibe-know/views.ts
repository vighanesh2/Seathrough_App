import type { VibeKnowLayer, VibeKnowView, VibeKnowViewId } from "@/lib/vibe-know/types";

const VIEW_DEFS: Array<{
  id: VibeKnowViewId;
  title: string;
  description: string;
  prefer: VibeKnowView["nodeIds"];
  rows?: VibeKnowView["rows"];
}> = [
  {
    id: "system",
    title: "System view",
    description: "High-level architecture showing the major building blocks.",
    prefer: [
      "frontend",
      "authentication",
      "api",
      "backend",
      "external",
      "database",
      "storage",
      "infrastructure",
    ],
    rows: [
      ["frontend"],
      ["authentication", "api", "external"],
      ["backend"],
      ["database", "storage"],
      ["infrastructure"],
    ],
  },
  {
    id: "dataflow",
    title: "Data flow view",
    description:
      "Follow how information travels from user input to processing, storage and output.",
    prefer: [
      "frontend",
      "api",
      "backend",
      "database",
      "storage",
      "external",
      "caching",
      "background",
    ],
    rows: [
      ["frontend"],
      ["api", "backend"],
      ["database", "storage", "caching"],
      ["external", "background"],
    ],
  },
  {
    id: "database",
    title: "Database view",
    description:
      "Tables, relationships, fields and the features that read or write data.",
    prefer: [
      "database",
      "api",
      "backend",
      "frontend",
      "storage",
      "caching",
    ],
    rows: [
      ["frontend", "api"],
      ["backend"],
      ["database", "storage", "caching"],
    ],
  },
  {
    id: "dependency",
    title: "Dependency view",
    description: "File dependencies, function calls and potential change impact.",
    prefer: [
      "frontend",
      "api",
      "backend",
      "external",
      "communication",
      "configuration",
      "infrastructure",
    ],
    rows: [
      ["frontend"],
      ["api", "backend"],
      ["external", "communication"],
      ["configuration", "infrastructure"],
    ],
  },
  {
    id: "security",
    title: "Security view",
    description:
      "Authentication boundaries, permissions, sensitive data and detected vulnerabilities.",
    prefer: [
      "authentication",
      "authorization",
      "security",
      "api",
      "configuration",
      "frontend",
    ],
    rows: [
      ["frontend"],
      ["authentication", "authorization"],
      ["api", "security"],
      ["configuration"],
    ],
  },
];

/** Five focused maps — only include detected layers so empty boxes stay out. */
export function buildViews(layers: VibeKnowLayer[]): VibeKnowView[] {
  const detected = new Set(layers.filter((l) => l.detected).map((l) => l.id));

  return VIEW_DEFS.map((def) => {
    const nodeIds = def.prefer.filter((id) => detected.has(id));
    const rows = def.rows
      ?.map((row) => row.filter((id) => detected.has(id)))
      .filter((row) => row.length > 0);
    return {
      id: def.id,
      title: def.title,
      description: def.description,
      nodeIds,
      rows: rows?.length ? rows : undefined,
    };
  });
}
