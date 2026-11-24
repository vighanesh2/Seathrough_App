/**
 * GraphRAG feature gates. Never throw for missing optional config —
 * callers degrade to empty context / no-op extract.
 *
 * Embeddings run locally via @xenova/transformers (MiniLM, 384-d) —
 * no OpenAI/Groq embedding API required. GROQ_API_KEY is still used
 * for entity extraction (chat) when ingesting turns.
 */

function optional(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}

let warnedMissingSupabase = false;

/** Xenova/all-MiniLM-L6-v2 output size. */
export const GRAPH_RAG_EMBEDDING_DIM = 384;

export function isGraphRagEnabled(): boolean {
  const raw = optional("GRAPH_RAG_ENABLED")?.toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") {
    return false;
  }
  if (raw === "1" || raw === "true" || raw === "on" || raw === "yes") {
    return true;
  }
  // Unset: enable when Supabase is configured (local embeddings need no API key).
  return Boolean(
    optional("NEXT_PUBLIC_SUPABASE_URL") &&
      optional("SUPABASE_SERVICE_ROLE_KEY"),
  );
}

export function getEmbeddingModel(): string {
  return (
    optional("GRAPH_RAG_EMBEDDING_MODEL") ?? "Xenova/all-MiniLM-L6-v2"
  );
}

export function hasSupabaseService(): boolean {
  const ok = Boolean(
    optional("NEXT_PUBLIC_SUPABASE_URL") &&
      optional("SUPABASE_SERVICE_ROLE_KEY"),
  );
  if (!ok && !warnedMissingSupabase) {
    warnedMissingSupabase = true;
    console.warn(
      "[graph-rag] Supabase service config missing — knowledge graph store skipped",
    );
  }
  return ok;
}

/** Cosine similarity threshold to merge session concepts into existing nodes. */
export const MERGE_SIMILARITY_THRESHOLD = 0.88;

/** Human-readable gate reason for UI / API empty states. */
export function graphRagUnavailableReason(): string | null {
  const raw = optional("GRAPH_RAG_ENABLED")?.toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") {
    return "GraphRAG is turned off (GRAPH_RAG_ENABLED).";
  }
  if (
    !optional("NEXT_PUBLIC_SUPABASE_URL") ||
    !optional("SUPABASE_SERVICE_ROLE_KEY")
  ) {
    return "Supabase is not configured for the knowledge graph.";
  }
  if (!isGraphRagEnabled()) {
    return "GraphRAG is disabled.";
  }
  return null;
}
