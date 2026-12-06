import type { VoiceLessonPlan } from "@/lib/voice-tutor/sessionTypes";
import type { WhiteboardSession } from "@/lib/voice-tutor/whiteboard/schema";
import type { VibeKnowMap } from "@/lib/vibe-know/types";

export async function requestVibeKnowMap(
  repoUrl: string,
  signal?: AbortSignal,
): Promise<VibeKnowMap> {
  const res = await fetch("/api/vibe-know/map", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repoUrl }),
    signal,
  });
  const json = (await res.json().catch(() => ({}))) as VibeKnowMap & {
    error?: string;
  };
  if (
    !res.ok ||
    !json.fullName ||
    !Array.isArray(json.layers) ||
    !json.inspectors ||
    !Array.isArray(json.views) ||
    !Array.isArray(json.stories) ||
    !json.databaseSchema
  ) {
    throw new Error(json.error || "Couldn't map that repository.");
  }
  return json;
}

export type VibeKnowLessonResponse = {
  plan: VoiceLessonPlan;
  whiteboard: WhiteboardSession;
};

export async function requestVibeKnowLesson(
  question: string,
  map: VibeKnowMap,
  signal?: AbortSignal,
): Promise<VibeKnowLessonResponse> {
  const res = await fetch("/api/vibe-know/lesson", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, map }),
    signal,
  });
  const json = (await res.json().catch(() => ({}))) as VibeKnowLessonResponse & {
    error?: string;
  };
  if (!res.ok || !json.plan || !json.whiteboard) {
    throw new Error(json.error || "Couldn't build that whiteboard lesson.");
  }
  return json;
}
