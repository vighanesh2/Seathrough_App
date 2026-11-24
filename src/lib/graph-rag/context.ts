import type { GraphRagContext } from "@/lib/graph-rag/types";

/**
 * Format retrieved graph + curriculum chunks for the voice tutor system prompt.
 * Mirrors the physics voice context block style.
 */
export function formatGraphRagContextBlock(ctx: GraphRagContext): string {
  if (!ctx.enabled) return "";

  const nodeBlock =
    ctx.nodes.length === 0
      ? "(No matching knowledge-graph nodes yet — teach carefully; do not invent precise facts.)"
      : ctx.nodes
          .map((n, i) => {
            const sim =
              typeof n.similarity === "number"
                ? ` sim=${n.similarity.toFixed(2)}`
                : "";
            const summary = n.summary ? `\n${n.summary}` : "";
            return `[N${i + 1}] (${n.source}/${n.kind}${sim}) ${n.label}${summary}`;
          })
          .join("\n\n");

  const edgeBlock =
    ctx.edges.length === 0
      ? "(No graph edges in range.)"
      : ctx.edges
          .map((e) => {
            const from =
              ctx.nodes.find((n) => n.id === e.fromNodeId)?.label ?? e.fromNodeId;
            const to =
              ctx.nodes.find((n) => n.id === e.toNodeId)?.label ?? e.toNodeId;
            const ev = e.evidence ? ` — ${e.evidence}` : "";
            return `- ${from} -[${e.relation}]-> ${to}${ev}`;
          })
          .join("\n");

  const chunkBlock =
    ctx.chunks.length === 0
      ? "(No curriculum chunks matched.)"
      : ctx.chunks
          .map((c, i) => {
            const sim =
              typeof c.similarity === "number"
                ? ` sim=${c.similarity.toFixed(2)}`
                : "";
            return `[C${i + 1}] (${c.topic || "curriculum"}${sim}) ${c.title}\n${c.text}`;
          })
          .join("\n\n");

  return [
    "KNOWLEDGE GRAPH RAG (ground answers in this evidence; reduce hallucination)",
    "Prefer nodes/chunks/edges below over unsupported memory.",
    "If evidence is missing or thin, say you are unsure instead of inventing details.",
    "Do not invent citations, numbers, or relations that are not present here.",
    "",
    "GRAPH NODES:",
    nodeBlock,
    "",
    "GRAPH EDGES:",
    edgeBlock,
    "",
    "CURRICULUM CHUNKS:",
    chunkBlock,
  ].join("\n");
}

/** Async helper used by brain: retrieve + format in one call. */
export async function buildGraphRagPromptBlock(input: {
  query: string;
  userId?: string | null;
  sessionId?: string | null;
}): Promise<string> {
  const { retrieveGraphContext } = await import("@/lib/graph-rag/retrieve");
  const ctx = await retrieveGraphContext(input);
  const block = formatGraphRagContextBlock(ctx);
  return block ? `\n${block}\n` : "";
}
