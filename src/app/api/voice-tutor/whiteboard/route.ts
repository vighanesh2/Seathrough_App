import { toUserFacingError } from "@/lib/errors/userFacing";
import {
  cacheHeaders,
  whiteboardCachePolicy,
  withLessonCache,
} from "@/lib/lesson-cache";
import { whiteboardGenerationIdentity } from "@/lib/voice-tutor/cacheIdentity";
import { parseVoiceTutorStyle } from "@/lib/voice-tutor/lessonStyle";
import { VoiceLessonPlanSchema } from "@/lib/voice-tutor/sessionTypes";
import {
  generateWhiteboard,
  isDegradedWhiteboard,
} from "@/lib/voice-tutor/whiteboard/generate";
import {
  WhiteboardSessionSchema,
  type WhiteboardSession,
} from "@/lib/voice-tutor/whiteboard/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Lesson plan in → whiteboard session JSON (items with exact coordinates) out. */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { plan?: unknown; style?: unknown };
    const parsed = VoiceLessonPlanSchema.safeParse(body.plan);
    if (!parsed.success) {
      return Response.json({ error: "A lesson plan is required." }, { status: 400 });
    }
    const style = parseVoiceTutorStyle(body.style);
    const { value: whiteboard, cache } = await withLessonCache<WhiteboardSession>({
      kind: "voice-whiteboard",
      policy: whiteboardCachePolicy({
        plan: parsed.data,
        style,
        generation: whiteboardGenerationIdentity(style),
      }),
      validate: (payload) =>
        WhiteboardSessionSchema.safeParse(payload).success
          ? (payload as WhiteboardSession)
          : null,
      cacheable: (session) =>
        !isDegradedWhiteboard(session) &&
        session.items.length > 0 &&
        WhiteboardSessionSchema.safeParse(session).success,
      generate: () => generateWhiteboard(parsed.data, style),
    });
    return Response.json({ whiteboard }, { headers: cacheHeaders(cache) });
  } catch (error) {
    return Response.json(
      { error: toUserFacingError(error, "Couldn't set up the whiteboard.") },
      { status: 500 },
    );
  }
}
