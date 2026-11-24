import {
  hasSupabaseService,
  isGraphRagEnabled,
} from "@/lib/graph-rag/config";
import { embedText } from "@/lib/graph-rag/embed";
import {
  expandEdgesForNodes,
  matchKgChunks,
  matchKgNodes,
} from "@/lib/graph-rag/store";
import { getServiceSupabase } from "@/lib/supabase/server";
import type {
  GraphRagContext,
  KgEdge,
  KgNode,
  KgNodeKind,
} from "@/lib/graph-rag/types";

function rowToNode(row: Record<string, unknown>): KgNode {
  return {
    id: String(row.id),
    userId: typeof row.user_id === "string" ? row.user_id : null,
    sessionId: typeof row.session_id === "string" ? row.session_id : null,
    kind: (row.kind as KgNodeKind) || "concept",
    label: String(row.label ?? ""),
    summary: String(row.summary ?? ""),
    source: row.source === "curriculum" ? "curriculum" : "session",
  };
}

async function loadNodesByIds(ids: string[]): Promise<KgNode[]> {
  if (ids.length === 0 || !hasSupabaseService()) return [];
  const unique = [...new Set(ids)];
  const { data, error } = await getServiceSupabase()
    .from("kg_nodes")
    .select("id, user_id, session_id, kind, label, summary, source")
    .in("id", unique);
  if (error) {
    console.warn("[graph-rag] loadNodesByIds", error.message);
    return [];
  }
  return (data as Record<string, unknown>[] | null)?.map(rowToNode) ?? [];
}

/**
 * Hybrid GraphRAG retrieval: vector match → 1-hop edge expand → curriculum chunks.
 */
export async function retrieveGraphContext(input: {
  query: string;
  userId?: string | null;
  sessionId?: string | null;
}): Promise<GraphRagContext> {
  if (!isGraphRagEnabled()) {
    return {
      nodes: [],
      edges: [],
      chunks: [],
      enabled: false,
      reason: "GraphRAG disabled",
    };
  }
  if (!hasSupabaseService()) {
    return {
      nodes: [],
      edges: [],
      chunks: [],
      enabled: false,
      reason: "Supabase not configured",
    };
  }

  const query = input.query.trim().slice(0, 2000);
  if (!query) {
    return {
      nodes: [],
      edges: [],
      chunks: [],
      enabled: true,
      reason: "Empty query",
    };
  }

  const embedding = await embedText(query);
  if (!embedding) {
    return {
      nodes: [],
      edges: [],
      chunks: [],
      enabled: false,
      reason: "Embeddings unavailable",
    };
  }

  try {
    const [nodeHits, chunkHits] = await Promise.all([
      matchKgNodes({
        embedding,
        userId: input.userId,
        sessionId: input.sessionId,
        matchCount: 8,
      }),
      matchKgChunks({ embedding, matchCount: 5 }),
    ]);

    const seedIds = nodeHits.map((n) => n.id);
    let edges: KgEdge[] = [];
    if (seedIds.length > 0) {
      edges = await expandEdgesForNodes({
        nodeIds: seedIds,
        userId: input.userId,
        sessionId: input.sessionId,
        hops: 1,
      });
    }

    const neighborIds = new Set<string>(seedIds);
    for (const e of edges) {
      neighborIds.add(e.fromNodeId);
      neighborIds.add(e.toNodeId);
    }
    const missing = [...neighborIds].filter(
      (id) => !nodeHits.some((n) => n.id === id),
    );
    const extras = await loadNodesByIds(missing);
    const nodes = [...nodeHits, ...extras];

    // Prefer higher similarity / session nodes first.
    nodes.sort((a, b) => {
      const sa = a.similarity ?? (a.source === "session" ? 0.5 : 0.4);
      const sb = b.similarity ?? (b.source === "session" ? 0.5 : 0.4);
      return sb - sa;
    });

    return {
      nodes: nodes.slice(0, 16),
      edges: edges.slice(0, 24),
      chunks: chunkHits.slice(0, 5).map((c) => ({
        id: c.id,
        sourceRef: c.sourceRef,
        title: c.title,
        topic: c.topic,
        text: c.text,
        similarity: c.similarity,
      })),
      enabled: true,
    };
  } catch (error) {
    console.warn("[graph-rag] retrieveGraphContext failed", error);
    return {
      nodes: [],
      edges: [],
      chunks: [],
      enabled: false,
      reason: "Retrieval failed",
    };
  }
}
