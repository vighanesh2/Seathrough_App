import { envPresence } from "@/lib/env";
import { toUserFacingError } from "@/lib/errors/userFacing";
import { generateQuizSet } from "@/lib/generate-quizzes/generate";
import {
  DEFAULT_QUIZ_COUNT,
  MAX_QUIZ_COUNT,
  MIN_QUIZ_COUNT,
} from "@/lib/generate-quizzes/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function POST(request: Request) {
  try {
    const presence = envPresence();
    if (!presence.GROQ_API_KEY && !presence.OPENAI_API_KEY) {
      return Response.json(
        { error: "Add GROQ_API_KEY or OPENAI_API_KEY to generate quizzes." },
        { status: 503 },
      );
    }

    const body = (await request.json()) as {
      prompt?: unknown;
      attachmentId?: unknown;
      count?: unknown;
    };
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const attachmentId =
      typeof body.attachmentId === "string" ? body.attachmentId.trim() : "";
    let count = DEFAULT_QUIZ_COUNT;
    if (typeof body.count === "number" && Number.isFinite(body.count)) {
      count = Math.max(MIN_QUIZ_COUNT, Math.min(MAX_QUIZ_COUNT, Math.round(body.count)));
    }

    if (!prompt && !attachmentId) {
      return Response.json(
        { error: "Type a topic, speak one, or attach notes to quiz from." },
        { status: 400 },
      );
    }

    const quiz = await generateQuizSet({
      prompt: prompt || undefined,
      attachmentId: attachmentId || undefined,
      count,
    });
    return Response.json(quiz, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[generate-quizzes]", error);
    return Response.json(
      {
        error: toUserFacingError(
          error,
          "Couldn't generate that quiz. Try a clearer topic or another file.",
        ),
      },
      { status: 502 },
    );
  }
}
