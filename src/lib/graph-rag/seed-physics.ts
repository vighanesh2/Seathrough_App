import seedChunks from "@/lib/physics-tutor/chunks/electrostatics.seed.json";
import bundledIngested from "@/lib/physics-tutor/chunks/ingested.json";
import { embedTexts } from "@/lib/graph-rag/embed";
import {
  upsertCurriculumChunk,
  upsertCurriculumNode,
} from "@/lib/graph-rag/store";
import { hasSupabaseService } from "@/lib/graph-rag/config";
import type { PhysicsChunk } from "@/lib/physics-tutor/types";

const BATCH = 16;

function allChunks(): PhysicsChunk[] {
  const seed = seedChunks as PhysicsChunk[];
  const ingested = bundledIngested as PhysicsChunk[];
  const byId = new Map<string, PhysicsChunk>();
  for (const c of [...seed, ...ingested]) {
    if (c?.id && c?.text) byId.set(c.id, c);
  }
  return [...byId.values()];
}

export type SeedGraphRagResult = {
  chunksUpserted: number;
  nodesUpserted: number;
  skipped: number;
  error?: string;
};

/**
 * Embed physics corpus into kg_chunks + curriculum kg_nodes.
 * Safe to re-run (upserts by source_ref / label).
 */
export async function seedPhysicsGraphRag(options?: {
  limit?: number;
}): Promise<SeedGraphRagResult> {
  if (!hasSupabaseService()) {
    return {
      chunksUpserted: 0,
      nodesUpserted: 0,
      skipped: 0,
      error: "Supabase service config missing",
    };
  }

  const chunks = allChunks().slice(
    0,
    Math.max(1, options?.limit ?? allChunks().length),
  );
  let chunksUpserted = 0;
  let nodesUpserted = 0;
  let skipped = 0;

  for (let i = 0; i < chunks.length; i += BATCH) {
    const batch = chunks.slice(i, i + BATCH);
    const embeddings = await embedTexts(
      batch.map((c) => `${c.title}. ${c.topic}. ${c.text}`),
    );
    if (!embeddings) {
      skipped += batch.length;
      continue;
    }

    for (let j = 0; j < batch.length; j++) {
      const chunk = batch[j]!;
      const embedding = embeddings[j]!;
      const chunkId = await upsertCurriculumChunk({
        sourceRef: chunk.id,
        title: chunk.title,
        topic: chunk.topic,
        text: chunk.text,
        embedding,
      });
      if (chunkId) chunksUpserted += 1;
      else skipped += 1;

      const nodeId = await upsertCurriculumNode({
        label: chunk.title || chunk.topic || chunk.id,
        summary: chunk.text.slice(0, 800),
        kind: "concept",
        embedding,
      });
      if (nodeId) nodesUpserted += 1;
    }
  }

  return { chunksUpserted, nodesUpserted, skipped };
}
