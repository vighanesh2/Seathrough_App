import type { KnowledgeGraphPayload } from "@/lib/graph-rag/types";

export async function fetchSmartTutorKnowledgeGraph(input: {
  sessionId?: string | null;
  accessToken?: string | null;
  includeCurriculum?: boolean;
  signal?: AbortSignal;
}): Promise<KnowledgeGraphPayload> {
  const params = new URLSearchParams();
  if (input.sessionId) params.set("sessionId", input.sessionId);
  if (input.includeCurriculum === false) params.set("includeCurriculum", "0");

  const headers: Record<string, string> = {};
  if (input.accessToken) {
    headers.Authorization = `Bearer ${input.accessToken}`;
  }

  const res = await fetch(
    `/api/smart-tutor/knowledge-graph?${params.toString()}`,
    {
      headers,
      signal: input.signal,
      cache: "no-store",
    },
  );

  const body = (await res.json()) as KnowledgeGraphPayload & {
    error?: string;
  };
  if (!res.ok) {
    return {
      sessionId: input.sessionId ?? null,
      nodes: [],
      edges: [],
      emptyReason:
        body.emptyReason ||
        body.error ||
        "Couldn't load the knowledge graph.",
    };
  }
  return {
    sessionId: body.sessionId ?? input.sessionId ?? null,
    nodes: Array.isArray(body.nodes) ? body.nodes : [],
    edges: Array.isArray(body.edges) ? body.edges : [],
    ...(body.emptyReason ? { emptyReason: body.emptyReason } : {}),
  };
}
