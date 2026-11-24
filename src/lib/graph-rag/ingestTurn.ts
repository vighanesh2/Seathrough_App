import { isGraphRagEnabled, hasSupabaseService } from "@/lib/graph-rag/config";
import { extractGraphFromTurn } from "@/lib/graph-rag/extract";
import { upsertExtractedGraph } from "@/lib/graph-rag/store";
import type { TurnResponse } from "@/lib/voice-tutor/sessionTypes";

/**
 * Async post-turn GraphRAG ingest. Never throws to callers —
 * designed for fire-and-forget after the tutor reply is returned.
 */
export async function ingestTurnIntoKnowledgeGraph(input: {
  userId: string;
  sessionId: string;
  userText: string;
  turn: TurnResponse;
}): Promise<void> {
  if (!isGraphRagEnabled() || !hasSupabaseService()) return;
  if (!input.userId || !input.sessionId) return;

  const plan = input.turn.plan;
  const planSummary = plan
    ? [
        plan.objective,
        ...plan.beats.slice(0, 6).map((b) => b.say),
      ]
        .filter(Boolean)
        .join("\n")
    : input.turn.boardNote?.trim() || undefined;

  try {
    const extract = await extractGraphFromTurn({
      userText: input.userText,
      tutorSay: input.turn.say ?? "",
      topic: input.turn.topic || plan?.topic,
      planSummary,
    });
    await upsertExtractedGraph({
      userId: input.userId,
      sessionId: input.sessionId,
      extract,
    });
  } catch (error) {
    console.warn("[graph-rag] ingestTurnIntoKnowledgeGraph failed", error);
  }
}
