import { getServiceSupabase } from "@/lib/supabase/server";
import {
  MERGE_SIMILARITY_THRESHOLD,
  hasSupabaseService,
  isGraphRagEnabled,
} from "@/lib/graph-rag/config";
import { embedText, embedTexts, embeddingToPgvector } from "@/lib/graph-rag/embed";
import type {
  GraphExtractResult,
  KgEdge,
  KgEdgeRelation,
  KgNode,
  KgNodeKind,
  KnowledgeGraphPayload,
} from "@/lib/graph-rag/types";

const NODES = "kg_nodes";
const EDGES = "kg_edges";
const CHUNKS = "kg_chunks";

function isMissingRelation(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /kg_nodes|kg_edges|kg_chunks|match_kg_/i.test(message) ||
    /schema cache/i.test(message) ||
    /could not find the function/i.test(message)
  );
}

function rowToNode(row: Record<string, unknown>): KgNode {
  return {
    id: String(row.id),
    userId: typeof row.user_id === "string" ? row.user_id : null,
    sessionId: typeof row.session_id === "string" ? row.session_id : null,
    kind: (row.kind as KgNodeKind) || "concept",
    label: String(row.label ?? ""),
    summary: String(row.summary ?? ""),
    source: row.source === "curriculum" ? "curriculum" : "session",
    ...(typeof row.similarity === "number" ? { similarity: row.similarity } : {}),
  };
}

function rowToEdge(row: Record<string, unknown>): KgEdge {
  return {
    id: String(row.id),
    userId: typeof row.user_id === "string" ? row.user_id : null,
    sessionId: typeof row.session_id === "string" ? row.session_id : null,
    fromNodeId: String(row.from_node_id),
    toNodeId: String(row.to_node_id),
    relation: (row.relation as KgEdgeRelation) || "mentions",
    evidence: String(row.evidence ?? ""),
    confidence:
      typeof row.confidence === "number" && Number.isFinite(row.confidence)
        ? row.confidence
        : 0.7,
  };
}

export async function matchKgNodes(input: {
  embedding: number[];
  userId?: string | null;
  sessionId?: string | null;
  matchCount?: number;
}): Promise<KgNode[]> {
  if (!hasSupabaseService()) return [];
  try {
    const { data, error } = await getServiceSupabase().rpc("match_kg_nodes", {
      query_embedding: embeddingToPgvector(input.embedding),
      match_user_id: input.userId ?? null,
      match_session_id: input.sessionId ?? null,
      match_count: input.matchCount ?? 8,
    });
    if (error) {
      if (!isMissingRelation(error)) {
        console.warn("[graph-rag] match_kg_nodes", error.message);
      }
      return [];
    }
    return (data as Record<string, unknown>[] | null)?.map(rowToNode) ?? [];
  } catch (error) {
    console.warn("[graph-rag] match_kg_nodes failed", error);
    return [];
  }
}

export async function matchKgChunks(input: {
  embedding: number[];
  matchCount?: number;
}): Promise<
  Array<{
    id: string;
    sourceRef: string;
    title: string;
    topic: string;
    text: string;
    similarity?: number;
  }>
> {
  if (!hasSupabaseService()) return [];
  try {
    const { data, error } = await getServiceSupabase().rpc("match_kg_chunks", {
      query_embedding: embeddingToPgvector(input.embedding),
      match_count: input.matchCount ?? 6,
    });
    if (error) {
      if (!isMissingRelation(error)) {
        console.warn("[graph-rag] match_kg_chunks", error.message);
      }
      return [];
    }
    return (
      (data as Record<string, unknown>[] | null)?.map((row) => ({
        id: String(row.id),
        sourceRef: String(row.source_ref ?? ""),
        title: String(row.title ?? ""),
        topic: String(row.topic ?? ""),
        text: String(row.text ?? ""),
        ...(typeof row.similarity === "number"
          ? { similarity: row.similarity }
          : {}),
      })) ?? []
    );
  } catch (error) {
    console.warn("[graph-rag] match_kg_chunks failed", error);
    return [];
  }
}

async function findMergeTarget(input: {
  label: string;
  embedding: number[];
  userId: string;
  sessionId: string;
}): Promise<KgNode | null> {
  const hits = await matchKgNodes({
    embedding: input.embedding,
    userId: input.userId,
    sessionId: input.sessionId,
    matchCount: 5,
  });
  const labelLower = input.label.toLowerCase();
  for (const hit of hits) {
    if (hit.label.toLowerCase() === labelLower) return hit;
    if (
      typeof hit.similarity === "number" &&
      hit.similarity >= MERGE_SIMILARITY_THRESHOLD
    ) {
      return hit;
    }
  }

  // Also check curriculum-only by label for linking edges later.
  const curriculumExact = hits.find(
    (h) =>
      h.source === "curriculum" && h.label.toLowerCase() === labelLower,
  );
  return curriculumExact ?? null;
}

async function insertSessionNode(input: {
  userId: string;
  sessionId: string;
  kind: KgNodeKind;
  label: string;
  summary: string;
  embedding: number[];
}): Promise<KgNode | null> {
  const { data, error } = await getServiceSupabase()
    .from(NODES)
    .insert({
      user_id: input.userId,
      session_id: input.sessionId,
      kind: input.kind,
      label: input.label.slice(0, 200),
      summary: input.summary.slice(0, 4000),
      source: "session",
      embedding: embeddingToPgvector(input.embedding),
    })
    .select("id, user_id, session_id, kind, label, summary, source")
    .single();
  if (error) {
    if (!isMissingRelation(error)) {
      console.warn("[graph-rag] insert node", error.message);
    }
    return null;
  }
  return rowToNode(data as Record<string, unknown>);
}

async function updateNodeSummary(
  id: string,
  summary: string,
): Promise<void> {
  const clipped = summary.trim().slice(0, 4000);
  if (!clipped) return;
  const { error } = await getServiceSupabase()
    .from(NODES)
    .update({ summary: clipped })
    .eq("id", id);
  if (error && !isMissingRelation(error)) {
    console.warn("[graph-rag] update node summary", error.message);
  }
}

async function ensureEdge(input: {
  userId: string;
  sessionId: string;
  fromNodeId: string;
  toNodeId: string;
  relation: KgEdgeRelation;
  evidence: string;
  confidence: number;
}): Promise<void> {
  if (input.fromNodeId === input.toNodeId) return;
  const { data: existing, error: findError } = await getServiceSupabase()
    .from(EDGES)
    .select("id")
    .eq("user_id", input.userId)
    .eq("session_id", input.sessionId)
    .eq("from_node_id", input.fromNodeId)
    .eq("to_node_id", input.toNodeId)
    .eq("relation", input.relation)
    .limit(1)
    .maybeSingle();
  if (findError && !isMissingRelation(findError)) {
    console.warn("[graph-rag] find edge", findError.message);
    return;
  }
  if (existing) return;

  const { error } = await getServiceSupabase().from(EDGES).insert({
    user_id: input.userId,
    session_id: input.sessionId,
    from_node_id: input.fromNodeId,
    to_node_id: input.toNodeId,
    relation: input.relation,
    evidence: input.evidence.slice(0, 1000),
    confidence: input.confidence,
  });
  if (error && !isMissingRelation(error)) {
    console.warn("[graph-rag] insert edge", error.message);
  }
}

/**
 * Upsert extracted graph into the session store.
 * Merges near-duplicate concepts via embedding similarity.
 */
export async function upsertExtractedGraph(input: {
  userId: string;
  sessionId: string;
  extract: GraphExtractResult;
}): Promise<void> {
  if (!isGraphRagEnabled() || !hasSupabaseService()) return;
  const concepts = input.extract.concepts;
  if (concepts.length === 0 && input.extract.notes.length === 0) return;

  const noteConcepts = input.extract.notes.map((note) => ({
    label: note.slice(0, 80),
    kind: "note" as const,
    summary: note,
  }));
  const allConcepts = [...concepts, ...noteConcepts].slice(0, 16);
  if (allConcepts.length === 0) return;

  const embeddings = await embedTexts(
    allConcepts.map((c) => `${c.label}. ${c.summary}`),
  );
  if (!embeddings) return;

  const labelToId = new Map<string, string>();

  for (let i = 0; i < allConcepts.length; i++) {
    const concept = allConcepts[i]!;
    const embedding = embeddings[i]!;
    const merge = await findMergeTarget({
      label: concept.label,
      embedding,
      userId: input.userId,
      sessionId: input.sessionId,
    });

    if (merge) {
      labelToId.set(concept.label.toLowerCase(), merge.id);
      if (
        concept.summary &&
        concept.summary.length > (merge.summary?.length ?? 0) + 20
      ) {
        await updateNodeSummary(merge.id, concept.summary);
      }
      continue;
    }

    const created = await insertSessionNode({
      userId: input.userId,
      sessionId: input.sessionId,
      kind: concept.kind,
      label: concept.label,
      summary: concept.summary,
      embedding,
    });
    if (created) {
      labelToId.set(concept.label.toLowerCase(), created.id);
    }
  }

  for (const rel of input.extract.relations) {
    const fromId = labelToId.get(rel.fromLabel.toLowerCase());
    const toId = labelToId.get(rel.toLabel.toLowerCase());
    if (!fromId || !toId) continue;
    await ensureEdge({
      userId: input.userId,
      sessionId: input.sessionId,
      fromNodeId: fromId,
      toNodeId: toId,
      relation: rel.relation,
      evidence: rel.evidence,
      confidence: rel.confidence,
    });
  }
}

export async function upsertCurriculumChunk(input: {
  sourceRef: string;
  title: string;
  topic: string;
  text: string;
  embedding: number[];
}): Promise<string | null> {
  if (!hasSupabaseService()) return null;
  const { data, error } = await getServiceSupabase()
    .from(CHUNKS)
    .upsert(
      {
        source_ref: input.sourceRef.slice(0, 200),
        title: input.title.slice(0, 300),
        topic: input.topic.slice(0, 200),
        text: input.text.slice(0, 12000),
        embedding: embeddingToPgvector(input.embedding),
      },
      { onConflict: "source_ref" },
    )
    .select("id")
    .single();
  if (error) {
    if (!isMissingRelation(error)) {
      console.warn("[graph-rag] upsert chunk", error.message);
    }
    return null;
  }
  return typeof data?.id === "string" ? data.id : null;
}

export async function upsertCurriculumNode(input: {
  label: string;
  summary: string;
  kind?: KgNodeKind;
  embedding: number[];
}): Promise<string | null> {
  if (!hasSupabaseService()) return null;
  const label = input.label.slice(0, 200);
  const { data: existing } = await getServiceSupabase()
    .from(NODES)
    .select("id")
    .eq("source", "curriculum")
    .ilike("label", label)
    .limit(1)
    .maybeSingle();

  if (existing?.id) {
    await getServiceSupabase()
      .from(NODES)
      .update({
        summary: input.summary.slice(0, 4000),
        embedding: embeddingToPgvector(input.embedding),
        kind: input.kind ?? "concept",
      })
      .eq("id", existing.id);
    return String(existing.id);
  }

  const { data, error } = await getServiceSupabase()
    .from(NODES)
    .insert({
      user_id: null,
      session_id: null,
      kind: input.kind ?? "concept",
      label,
      summary: input.summary.slice(0, 4000),
      source: "curriculum",
      embedding: embeddingToPgvector(input.embedding),
    })
    .select("id")
    .single();
  if (error) {
    if (!isMissingRelation(error)) {
      console.warn("[graph-rag] upsert curriculum node", error.message);
    }
    return null;
  }
  return typeof data?.id === "string" ? data.id : null;
}

export async function loadSessionGraph(input: {
  userId: string;
  sessionId: string;
  includeCurriculum?: boolean;
}): Promise<KnowledgeGraphPayload> {
  if (!hasSupabaseService()) {
    return {
      sessionId: input.sessionId,
      nodes: [],
      edges: [],
      emptyReason: "Supabase is not configured.",
    };
  }

  try {
    const sessionRes = await getServiceSupabase()
      .from(NODES)
      .select("id, user_id, session_id, kind, label, summary, source")
      .eq("user_id", input.userId)
      .eq("session_id", input.sessionId)
      .limit(200);

    if (sessionRes.error) {
      if (isMissingRelation(sessionRes.error)) {
        return {
          sessionId: input.sessionId,
          nodes: [],
          edges: [],
          emptyReason:
            "Knowledge graph tables are not set up yet. Run docs/supabase/012_knowledge_graph.sql.",
        };
      }
      throw sessionRes.error;
    }

    const nodes =
      (sessionRes.data as Record<string, unknown>[] | null)?.map(rowToNode) ??
      [];

    if (input.includeCurriculum) {
      const { data: curriculumRows, error: curriculumError } =
        await getServiceSupabase()
          .from(NODES)
          .select("id, user_id, session_id, kind, label, summary, source")
          .eq("source", "curriculum")
          .limit(80);
      if (curriculumError && !isMissingRelation(curriculumError)) {
        console.warn(
          "[graph-rag] load curriculum nodes",
          curriculumError.message,
        );
      }
      for (const row of (curriculumRows as Record<string, unknown>[] | null) ??
        []) {
        nodes.push(rowToNode(row));
      }
    }

    const sessionNodeIds = new Set(
      nodes.filter((n) => n.source === "session").map((n) => n.id),
    );

    const { data: edgeRows, error: edgeError } = await getServiceSupabase()
      .from(EDGES)
      .select(
        "id, user_id, session_id, from_node_id, to_node_id, relation, evidence, confidence",
      )
      .eq("user_id", input.userId)
      .eq("session_id", input.sessionId)
      .limit(400);

    if (edgeError) {
      if (isMissingRelation(edgeError)) {
        return {
          sessionId: input.sessionId,
          nodes,
          edges: [],
          emptyReason:
            "Knowledge graph tables are not set up yet. Run docs/supabase/012_knowledge_graph.sql.",
        };
      }
      throw edgeError;
    }

    const edges =
      (edgeRows as Record<string, unknown>[] | null)
        ?.map(rowToEdge)
        .filter(
          (e) =>
            sessionNodeIds.has(e.fromNodeId) || sessionNodeIds.has(e.toNodeId),
        ) ?? [];

    // Pull in curriculum nodes referenced by session edges.
    const neededIds = new Set<string>();
    for (const e of edges) {
      if (!nodes.some((n) => n.id === e.fromNodeId)) neededIds.add(e.fromNodeId);
      if (!nodes.some((n) => n.id === e.toNodeId)) neededIds.add(e.toNodeId);
    }
    if (neededIds.size > 0) {
      const { data: extra } = await getServiceSupabase()
        .from(NODES)
        .select("id, user_id, session_id, kind, label, summary, source")
        .in("id", [...neededIds]);
      for (const row of (extra as Record<string, unknown>[] | null) ?? []) {
        nodes.push(rowToNode(row));
      }
    }

    return {
      sessionId: input.sessionId,
      nodes,
      edges,
      ...(nodes.length === 0
        ? {
            emptyReason:
              "No graph yet — keep talking with Smart Tutor and concepts will appear here.",
          }
        : {}),
    };
  } catch (error) {
    console.warn("[graph-rag] loadSessionGraph failed", error);
    return {
      sessionId: input.sessionId,
      nodes: [],
      edges: [],
      emptyReason: "Couldn't load the knowledge graph.",
    };
  }
}

export async function expandEdgesForNodes(input: {
  nodeIds: string[];
  userId?: string | null;
  sessionId?: string | null;
  hops?: number;
}): Promise<KgEdge[]> {
  if (!hasSupabaseService() || input.nodeIds.length === 0) return [];
  const hops = Math.max(1, Math.min(2, input.hops ?? 1));
  const seen = new Set<string>();
  let frontier = [...new Set(input.nodeIds)];
  const allKnown = new Set(frontier);
  const edges: KgEdge[] = [];
  const sb = getServiceSupabase();

  for (let hop = 0; hop < hops; hop++) {
    if (frontier.length === 0) break;

    const [fromRes, toRes] = await Promise.all([
      sb
        .from(EDGES)
        .select(
          "id, user_id, session_id, from_node_id, to_node_id, relation, evidence, confidence",
        )
        .in("from_node_id", frontier)
        .limit(80),
      sb
        .from(EDGES)
        .select(
          "id, user_id, session_id, from_node_id, to_node_id, relation, evidence, confidence",
        )
        .in("to_node_id", frontier)
        .limit(80),
    ]);

    if (fromRes.error && !isMissingRelation(fromRes.error)) {
      console.warn("[graph-rag] expand edges from", fromRes.error.message);
    }
    if (toRes.error && !isMissingRelation(toRes.error)) {
      console.warn("[graph-rag] expand edges to", toRes.error.message);
    }

    const rows = [
      ...((fromRes.data as Record<string, unknown>[] | null) ?? []),
      ...((toRes.data as Record<string, unknown>[] | null) ?? []),
    ];

    const nextFrontier: string[] = [];
    for (const row of rows) {
      const edge = rowToEdge(row);
      // Session edges must match session; curriculum/null-owner edges are ok.
      if (
        edge.userId &&
        input.userId &&
        edge.userId !== input.userId
      ) {
        continue;
      }
      if (
        edge.sessionId &&
        input.sessionId &&
        edge.sessionId !== input.sessionId
      ) {
        continue;
      }
      if (seen.has(edge.id)) continue;
      seen.add(edge.id);
      edges.push(edge);
      if (!allKnown.has(edge.fromNodeId)) nextFrontier.push(edge.fromNodeId);
      if (!allKnown.has(edge.toNodeId)) nextFrontier.push(edge.toNodeId);
    }
    for (const id of nextFrontier) allKnown.add(id);
    frontier = nextFrontier;
  }

  return edges;
}

/** Fire-and-forget friendly: embed a probe label (unused export helper). */
export async function probeEmbed(label: string): Promise<number[] | null> {
  return embedText(label);
}
