/**
 * Seed physics curriculum into Supabase kg_chunks + kg_nodes (GraphRAG).
 *
 * Usage:
 *   npm run seed:graph-rag
 *
 * Requires:
 *   - docs/supabase/012_knowledge_graph.sql applied
 *   - NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *   - Local embeddings via @xenova/transformers (no OpenAI key)
 *
 * Optional:
 *   GRAPH_RAG_SEED_LIMIT=50  (limit chunks for a cheaper smoke seed)
 */
import { seedPhysicsGraphRag } from "../src/lib/graph-rag/seed-physics";

async function main() {
  const limitRaw = process.env.GRAPH_RAG_SEED_LIMIT?.trim();
  const limit = limitRaw ? Number(limitRaw) : undefined;
  console.log(
    "[seed:graph-rag] starting",
    Number.isFinite(limit) ? `(limit ${limit})` : "(full corpus)",
  );
  const result = await seedPhysicsGraphRag({
    limit: Number.isFinite(limit) ? limit : undefined,
  });
  console.log("[seed:graph-rag] done", result);
  if (result.error) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("[seed:graph-rag] failed", error);
  process.exitCode = 1;
});
