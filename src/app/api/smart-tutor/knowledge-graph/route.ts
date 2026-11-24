import { getUserFromRequest } from "@/lib/auth/requestUser";
import { toUserFacingError } from "@/lib/errors/userFacing";
import {
  graphRagUnavailableReason,
  hasSupabaseService,
  isGraphRagEnabled,
} from "@/lib/graph-rag/config";
import { loadSessionGraph } from "@/lib/graph-rag/store";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { KgNode } from "@/lib/graph-rag/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function rowToNode(row: Record<string, unknown>): KgNode {
  return {
    id: String(row.id),
    userId: typeof row.user_id === "string" ? row.user_id : null,
    sessionId: typeof row.session_id === "string" ? row.session_id : null,
    kind: (row.kind as KgNode["kind"]) || "concept",
    label: String(row.label ?? ""),
    summary: String(row.summary ?? ""),
    source: row.source === "curriculum" ? "curriculum" : "session",
  };
}

async function loadCurriculumPreview(limit = 40): Promise<KgNode[]> {
  if (!hasSupabaseService()) return [];
  const { data, error } = await getServiceSupabase()
    .from("kg_nodes")
    .select("id, user_id, session_id, kind, label, summary, source")
    .eq("source", "curriculum")
    .limit(limit);
  if (error) {
    console.warn("[graph-rag] curriculum preview", error.message);
    return [];
  }
  return (data as Record<string, unknown>[] | null)?.map(rowToNode) ?? [];
}

export async function GET(request: Request) {
  try {
    const unavailable = graphRagUnavailableReason();
    if (unavailable || !isGraphRagEnabled()) {
      return Response.json(
        {
          sessionId: null,
          nodes: [],
          edges: [],
          emptyReason: unavailable || "GraphRAG is disabled.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (!hasSupabaseService()) {
      return Response.json(
        {
          sessionId: null,
          nodes: [],
          edges: [],
          emptyReason: "Supabase is not configured.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const url = new URL(request.url);
    const sessionId = (url.searchParams.get("sessionId") ?? "").trim().slice(0, 100);
    const includeCurriculum =
      url.searchParams.get("includeCurriculum") !== "0";
    const user = await getUserFromRequest(request);

    if (user && sessionId) {
      const graph = await loadSessionGraph({
        userId: user.id,
        sessionId,
        includeCurriculum,
      });
      return Response.json(graph, {
        headers: { "Cache-Control": "no-store" },
      });
    }

    // Signed out or no session: show curriculum map when seeded.
    const nodes = await loadCurriculumPreview(includeCurriculum ? 60 : 0);
    return Response.json(
      {
        sessionId: sessionId || null,
        nodes,
        edges: [],
        emptyReason:
          nodes.length === 0
            ? user
              ? "No graph yet — keep talking with Smart Tutor, or run npm run seed:graph-rag after applying 012_knowledge_graph.sql."
              : "Sign in and start a Smart Tutor lesson to grow a session graph. Curriculum seed may also be empty."
            : undefined,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      {
        sessionId: null,
        nodes: [],
        edges: [],
        emptyReason: toUserFacingError(
          error,
          "Couldn't load the knowledge graph.",
        ),
      },
      { status: 500 },
    );
  }
}
