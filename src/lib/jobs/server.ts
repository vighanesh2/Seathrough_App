import { getUserFromRequest } from "@/lib/auth/requestUser";
import { getJobsConfig } from "@/lib/jobs/config";
import { supabaseJobsDb } from "@/lib/jobs/db";
import type { JobsHttpDeps } from "@/lib/jobs/http";
import { toChatMessages, type LessonJobInput } from "@/lib/jobs/inputs";

/** Production wiring for the job routes. */
export function jobsHttpDeps(): JobsHttpDeps {
  return {
    getUser: getUserFromRequest,
    db: supabaseJobsDb(),
    cfg: getJobsConfig(),
    async peekLesson(input: LessonJobInput) {
      const { peekCachedLesson } = await import("@/lib/voice-tutor/cachedLesson");
      const hit = await peekCachedLesson({
        question: input.question,
        messages: toChatMessages(input.messages),
        diagrams: input.diagrams,
        style: input.style,
      });
      return hit ? { turn: hit.turn, whiteboard: hit.whiteboard, cache: { plan: "exact_hit", whiteboard: "exact_hit" } } : null;
    },
  };
}
