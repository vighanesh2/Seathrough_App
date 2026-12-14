import {
  voicePlanCachePolicy,
  whiteboardCachePolicy,
  withLessonCache,
  type CacheOutcome,
} from "@/lib/lesson-cache";
import { peekLessonCache } from "@/lib/lesson-cache/withLessonCache";
import { isDegradedPlan, runVoiceTurn } from "@/lib/voice-tutor/brain";
import {
  voicePlanGenerationIdentity,
  whiteboardGenerationIdentity,
} from "@/lib/voice-tutor/cacheIdentity";
import type { VoiceTutorStyle } from "@/lib/voice-tutor/lessonStyle";
import {
  TurnResponseSchema,
  type ChatMessage,
  type TurnResponse,
  type VoiceLessonPlan,
} from "@/lib/voice-tutor/sessionTypes";
import {
  generateWhiteboard,
  isDegradedWhiteboard,
} from "@/lib/voice-tutor/whiteboard/generate";
import {
  WhiteboardSessionSchema,
  type WhiteboardSession,
} from "@/lib/voice-tutor/whiteboard/schema";

/**
 * Smart Tutor lesson generation behind the shared Redis lesson cache.
 * Used by the synchronous routes and by the background lesson worker, so both
 * paths share one cache, one stampede guard and one set of privacy rules.
 */

export type PlanRequest = {
  question: string;
  messages: ChatMessage[];
  diagrams: boolean;
  style: VoiceTutorStyle;
  attachmentId?: string;
  priorLesson?: { topic: string; summary: string };
};

function planPolicy(req: PlanRequest) {
  return voicePlanCachePolicy({
    question: req.question,
    messages: req.messages,
    diagrams: req.diagrams,
    style: req.style,
    attachmentId: req.attachmentId,
    priorLesson: req.priorLesson,
    generation: voicePlanGenerationIdentity(),
  });
}

function validatePlanTurn(payload: unknown): TurnResponse | null {
  const parsed = TurnResponseSchema.safeParse(payload);
  return parsed.success && parsed.data.action === "propose_topic" && parsed.data.plan
    ? (payload as TurnResponse)
    : null;
}

function validateWhiteboard(payload: unknown): WhiteboardSession | null {
  return WhiteboardSessionSchema.safeParse(payload).success ? (payload as WhiteboardSession) : null;
}

export async function cachedPlanTurn(req: PlanRequest): Promise<{ value: TurnResponse; cache: CacheOutcome }> {
  return withLessonCache<TurnResponse>({
    kind: "voice-plan",
    policy: planPolicy(req),
    validate: validatePlanTurn,
    cacheable: (t) =>
      t.action === "propose_topic" &&
      Boolean(t.plan) &&
      !isDegradedPlan(t.plan) &&
      TurnResponseSchema.safeParse(t).success,
    generate: () =>
      runVoiceTurn({
        mode: "plan",
        userText: req.question,
        messages: req.messages,
        diagrams: req.diagrams,
        priorLesson: req.priorLesson,
        style: req.style,
        attachmentId: req.attachmentId,
      }),
  });
}

export async function cachedWhiteboard(
  plan: VoiceLessonPlan,
  style: VoiceTutorStyle,
): Promise<{ value: WhiteboardSession; cache: CacheOutcome }> {
  return withLessonCache<WhiteboardSession>({
    kind: "voice-whiteboard",
    policy: whiteboardCachePolicy({ plan, style, generation: whiteboardGenerationIdentity(style) }),
    validate: validateWhiteboard,
    cacheable: (session) =>
      !isDegradedWhiteboard(session) &&
      session.items.length > 0 &&
      WhiteboardSessionSchema.safeParse(session).success,
    generate: () => generateWhiteboard(plan, style),
  });
}

/**
 * Read-only cache check for a whole lesson (plan + whiteboard). A full hit
 * needs no worker; anything else returns null.
 */
export async function peekCachedLesson(
  req: PlanRequest,
): Promise<{ turn: TurnResponse; whiteboard: WhiteboardSession } | null> {
  const turn = await peekLessonCache({ kind: "voice-plan", policy: planPolicy(req), validate: validatePlanTurn });
  if (!turn?.plan) return null;
  const whiteboard = await peekLessonCache({
    kind: "voice-whiteboard",
    policy: whiteboardCachePolicy({
      plan: turn.plan,
      style: req.style,
      generation: whiteboardGenerationIdentity(req.style),
    }),
    validate: validateWhiteboard,
  });
  return whiteboard ? { turn, whiteboard } : null;
}
