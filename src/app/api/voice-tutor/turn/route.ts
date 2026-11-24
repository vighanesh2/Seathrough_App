import { getUserFromRequest } from "@/lib/auth/requestUser";
import { envPresence } from "@/lib/env";
import { toUserFacingError } from "@/lib/errors/userFacing";
import { ingestTurnIntoKnowledgeGraph } from "@/lib/graph-rag/ingestTurn";
import { withLlmApi } from "@/lib/llm/withLlmApi";
import {
  planVoiceLesson,
  runVoiceTurn,
} from "@/lib/voice-tutor/brain";
import { parseVoiceTutorStyle } from "@/lib/voice-tutor/lessonStyle";
import type { ChatMessage } from "@/lib/voice-tutor/sessionTypes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function scheduleGraphIngest(input: {
  userId: string | null;
  sessionId: string;
  userText: string;
  turn: Awaited<ReturnType<typeof runVoiceTurn>>;
}) {
  if (!input.userId || !input.sessionId) return;
  if (!input.userText.trim() && !input.turn.say?.trim()) return;
  void ingestTurnIntoKnowledgeGraph({
    userId: input.userId,
    sessionId: input.sessionId,
    userText: input.userText,
    turn: input.turn,
  }).catch((error) => {
    console.warn("[graph-rag] async ingest failed", error);
  });
}

export async function POST(request: Request) {
  return withLlmApi(request, "voice-tutor", async () => {
  try {
    const body = (await request.json()) as {
      mode?: unknown;
      userText?: unknown;
      messages?: unknown;
      topic?: unknown;
      activeTopic?: unknown;
      teaching?: unknown;
      awaitingFocus?: unknown;
      parentTopic?: unknown;
      focusOptions?: unknown;
      preferClarify?: unknown;
      clarifyAside?: unknown;
      partialAside?: unknown;
      deferredClose?: unknown;
      avoidedFocusOptions?: unknown;
      lessonContext?: unknown;
      diagrams?: unknown;
      priorLesson?: unknown;
      style?: unknown;
      sessionId?: unknown;
    };

    const mode =
      body.mode === "greet" || body.mode === "plan" || body.mode === "chat"
        ? body.mode
        : "chat";
    const userText = typeof body.userText === "string" ? body.userText.trim() : "";
    const topic = typeof body.topic === "string" ? body.topic.trim() : "";
    const activeTopic =
      typeof body.activeTopic === "string" ? body.activeTopic.trim() : undefined;
    const teaching = body.teaching === true;
    const awaitingFocus = body.awaitingFocus === true;
    const preferClarify = body.preferClarify === true;
    const diagrams = body.diagrams !== false;
    const style = parseVoiceTutorStyle(body.style);
    const clarifyAside = body.clarifyAside === true;
    const partialAside = body.partialAside === true;
    const deferredClose = body.deferredClose === true;
    const sessionId =
      typeof body.sessionId === "string" && body.sessionId.trim().length > 0
        ? body.sessionId.trim().slice(0, 100)
        : "";
    const avoidedFocusOptions = Array.isArray(body.avoidedFocusOptions)
      ? body.avoidedFocusOptions.filter(
          (o): o is string => typeof o === "string" && o.trim().length > 0,
        )
      : undefined;
    const rawCtx =
      body.lessonContext && typeof body.lessonContext === "object"
        ? (body.lessonContext as Record<string, unknown>)
        : null;
    const lessonContext = rawCtx
      ? {
          beatSay:
            typeof rawCtx.beatSay === "string" ? rawCtx.beatSay : undefined,
          highlight:
            typeof rawCtx.highlight === "string" ? rawCtx.highlight : undefined,
          rememberTip:
            typeof rawCtx.rememberTip === "string"
              ? rawCtx.rememberTip
              : undefined,
        }
      : undefined;
    const rawPrior =
      body.priorLesson && typeof body.priorLesson === "object"
        ? (body.priorLesson as Record<string, unknown>)
        : null;
    const priorLesson =
      rawPrior && typeof rawPrior.topic === "string" && typeof rawPrior.summary === "string"
        ? {
            topic: rawPrior.topic.slice(0, 200),
            summary: rawPrior.summary.slice(0, 4000),
          }
        : undefined;
    const parentTopic =
      typeof body.parentTopic === "string" ? body.parentTopic.trim() : undefined;
    const focusOptions = Array.isArray(body.focusOptions)
      ? body.focusOptions.filter((o): o is string => typeof o === "string" && o.trim().length > 0)
      : undefined;
    const messages = Array.isArray(body.messages)
      ? (body.messages as ChatMessage[]).filter(
          (m) =>
            m &&
            typeof m.id === "string" &&
            (m.role === "user" || m.role === "tutor") &&
            typeof m.text === "string",
        )
      : [];

    if (mode !== "greet" && !userText && !topic) {
      return Response.json({ error: "Say something to continue." }, { status: 400 });
    }

    const user = await getUserFromRequest(request);
    const userId = user?.id ?? null;

    if (mode === "plan") {
      const presence = envPresence();
      if (!presence.GROQ_API_KEY && !presence.OPENAI_API_KEY) {
        // Seed path still works for functions.
        const plan = await planVoiceLesson(topic || userText || "functions");
        return Response.json({
          say: `Alright — ${plan.topic}. Let's start.`,
          action: "propose_topic",
          topic: plan.topic,
          label: plan.label,
          plan,
          showOnBoard: false,
        });
      }
      const turn = await runVoiceTurn({
        mode: "plan",
        userText: topic || userText,
        messages,
        diagrams,
        priorLesson,
        style,
        sessionId: sessionId || undefined,
        userId,
      });
      scheduleGraphIngest({
        userId,
        sessionId,
        userText: topic || userText,
        turn,
      });
      return Response.json(turn);
    }

    const turn = await runVoiceTurn({
      mode,
      userText,
      messages,
      activeTopic,
      teaching,
      awaitingFocus,
      parentTopic,
      focusOptions,
      preferClarify,
      clarifyAside,
      partialAside,
      deferredClose,
      avoidedFocusOptions,
      lessonContext,
      diagrams,
      style,
      sessionId: sessionId || undefined,
      userId,
    });
    scheduleGraphIngest({
      userId,
      sessionId,
      userText,
      turn,
    });
    return Response.json(turn);
  } catch (error) {
    return Response.json(
      {
        error: toUserFacingError(error, "Couldn't continue the voice lesson."),
      },
      { status: 500 },
    );
  }
  });
}
