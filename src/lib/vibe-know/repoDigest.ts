import type { VibeKnowMap } from "@/lib/vibe-know/types";

/** Compact repo context for whiteboard lesson planning (keeps tokens bounded). */
export function formatRepoDigest(map: VibeKnowMap): string {
  const lines: string[] = [
    `Repository: ${map.fullName}`,
    `Framework: ${map.framework}`,
    map.overview,
    "",
    "Architecture layers:",
  ];

  for (const layer of map.layers.filter((l) => l.detected)) {
    const bits = layer.points
      .slice(0, 4)
      .map((p) => (p.path ? `${p.label} (${p.path})` : p.label))
      .join("; ");
    lines.push(`- ${layer.title}: ${layer.summary}${bits ? ` — ${bits}` : ""}`);
  }

  if (map.stories.length) {
    lines.push("", "Product stories:");
    for (const s of map.stories) {
      lines.push(`- ${s.label}: ${s.hint} [${s.steps.join(" → ")}]`);
    }
  }

  if (map.databaseSchema.tables.length) {
    lines.push("", `Database tables (${map.databaseSchema.tables.length}):`);
    for (const t of map.databaseSchema.tables.slice(0, 24)) {
      const cols = t.fields
        .slice(0, 8)
        .map((f) => f.name)
        .join(", ");
      lines.push(`- ${t.name}: ${cols}${t.fields.length > 8 ? ", …" : ""}`);
    }
  }

  if (map.edges.length) {
    lines.push("", "Key links:");
    for (const e of map.edges.slice(0, 16)) {
      lines.push(`- ${e.from} → ${e.to}${e.label ? ` (${e.label})` : ""}`);
    }
  }

  return lines.join("\n").slice(0, 12_000);
}
