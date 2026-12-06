import type { AttachmentMeta } from "@/lib/voice-tutor/attach";
import type { QuizSet } from "@/lib/generate-quizzes/types";
import {
  clearVoiceTutorAttach,
  requestVoiceTutorAttach,
} from "@/lib/voice-tutor/client";

export async function requestGenerateQuiz(input: {
  prompt?: string;
  attachmentId?: string;
  count?: number;
  signal?: AbortSignal;
}): Promise<QuizSet> {
  const res = await fetch("/api/generate-quizzes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt: input.prompt,
      attachmentId: input.attachmentId,
      count: input.count,
    }),
    signal: input.signal,
  });
  const json = (await res.json().catch(() => ({}))) as QuizSet & {
    error?: string;
  };
  if (!res.ok || !Array.isArray(json.items) || json.items.length < 2) {
    throw new Error(json.error || "Couldn't generate that quiz.");
  }
  return json;
}

export async function requestQuizAttach(
  file: File,
  signal?: AbortSignal,
): Promise<AttachmentMeta> {
  return requestVoiceTutorAttach(file, signal);
}

export async function clearQuizAttach(
  attachmentId: string,
  signal?: AbortSignal,
): Promise<void> {
  return clearVoiceTutorAttach(attachmentId, signal);
}
