import { toUserFacingError } from "@/lib/errors/userFacing";
import { withLlmApi } from "@/lib/llm/withLlmApi";
import { planRepoWhiteboardLesson } from "@/lib/vibe-know/planRepoLesson";
import type { VibeKnowMap } from "@/lib/vibe-know/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request) {
  return withLlmApi(request, "vibe-know-lesson", async () => {
    try {
      const body = (await request.json()) as {
        question?: unknown;
        map?: unknown;
      };
      const question =
        typeof body.question === "string" ? body.question.trim() : "";
      if (!question) {
        return Response.json(
          { error: "Ask a question about this repo." },
          { status: 400 },
        );
      }
      const map = body.map as VibeKnowMap | undefined;
      if (!map?.fullName || !Array.isArray(map.layers) || !map.databaseSchema) {
        return Response.json(
          { error: "Map the repository first, then ask." },
          { status: 400 },
        );
      }

      const lesson = await planRepoWhiteboardLesson({ question, map });
      return Response.json(lesson, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      console.error("[vibe-know/lesson]", error);
      return Response.json(
        {
          error: toUserFacingError(
            error,
            "Couldn't build that whiteboard lesson.",
          ),
        },
        { status: 502 },
      );
    }
  });
}
