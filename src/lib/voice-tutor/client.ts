import { ASYNC_JOBS_CLIENT_FLAGS, runBackgroundJob } from "@/lib/jobs/client";
import type { AttachmentMeta } from "@/lib/voice-tutor/attach";
import type { VoiceTutorStyle } from "@/lib/voice-tutor/lessonStyle";
import type { ChatMessage, TurnResponse, VoiceLessonPlan } from "@/lib/voice-tutor/sessionTypes";
import { keytermQuery } from "@/lib/voice-tutor/sttParams";
import type { BeatFigure } from "@/lib/voice-tutor/images/types";
import type { WhiteboardSession } from "@/lib/voice-tutor/whiteboard/schema";

export async function requestVoiceTurn(input: {
  mode: "greet" | "chat" | "plan";
  userText?: string;
  topic?: string;
  messages?: ChatMessage[];
  /** Active lesson topic — enables voice-only off-topic redirects. */
  activeTopic?: string;
  teaching?: boolean;
  /** Student is answering a subtopic prompt — never re-clarify. */
  awaitingFocus?: boolean;
  parentTopic?: string;
  focusOptions?: string[];
  /** After a topic switch — always offer subtopics. */
  preferClarify?: boolean;
  /** Mid-lesson confusion barge-in. */
  clarifyAside?: boolean;
  /** Partial voice-only doubt nudge. */
  partialAside?: boolean;
  /** End-of-lesson deferred follow-up. */
  deferredClose?: boolean;
  /** Focus options already offered for this parent. */
  avoidedFocusOptions?: string[];
  lessonContext?: {
    beatSay?: string;
    highlight?: string;
    rememberTip?: string;
  };
  /** False when the student turned diagrams off — skips the diagram draft. */
  diagrams?: boolean;
  /** Plan mode follow-up: what the finished lesson already taught. */
  priorLesson?: { topic: string; summary: string };
  /** News mode pulls live reporting onto the board. */
  style?: VoiceTutorStyle;
  /** Uploaded document to answer from. */
  attachmentId?: string;
  signal?: AbortSignal;
}): Promise<TurnResponse> {
  // Long-form lesson planning → background job (plan + whiteboard) when enabled.
  if (input.mode === "plan" && !input.attachmentId && !input.priorLesson && ASYNC_JOBS_CLIENT_FLAGS.lesson) {
    const job = await runBackgroundJob<{ turn: TurnResponse; whiteboard: WhiteboardSession | null }>(
      "lesson",
      {
        mode: "plan",
        userText: input.userText,
        topic: input.topic,
        messages: input.messages ?? [],
        diagrams: input.diagrams,
        style: input.style,
      },
      { signal: input.signal },
    );
    if (job.kind === "done" && job.result?.turn) {
      if (job.result.turn.plan && job.result.whiteboard) {
        primeWhiteboard(job.result.turn.plan, input.style ?? "default", job.result.whiteboard);
      }
      return job.result.turn;
    }
  }
  const res = await fetch("/api/voice-tutor/turn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: input.mode,
      userText: input.userText,
      topic: input.topic,
      messages: input.messages ?? [],
      activeTopic: input.activeTopic,
      teaching: input.teaching,
      awaitingFocus: input.awaitingFocus,
      parentTopic: input.parentTopic,
      focusOptions: input.focusOptions,
      preferClarify: input.preferClarify,
      diagrams: input.diagrams,
      clarifyAside: input.clarifyAside,
      partialAside: input.partialAside,
      deferredClose: input.deferredClose,
      avoidedFocusOptions: input.avoidedFocusOptions,
      lessonContext: input.lessonContext,
      priorLesson: input.priorLesson,
      style: input.style,
      attachmentId: input.attachmentId,
    }),
    signal: input.signal,
  });
  let body: TurnResponse & { error?: string } = {
    say: "",
    action: "speak",
  };
  try {
    body = (await res.json()) as TurnResponse & { error?: string };
  } catch {
    throw new Error("Couldn't continue the voice lesson.");
  }
  if (!res.ok) {
    throw new Error(body.error || "Couldn't continue the voice lesson.");
  }
  return body;
}

export async function requestVoiceTutorSpeak(
  text: string,
  signal?: AbortSignal,
): Promise<{ mimeType: string; base64: string } | null> {
  const clipped = text.trim().slice(0, 900);
  if (!clipped) return null;
  const res = await fetch("/api/voice-tutor/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: clipped }),
    signal,
  });
  if (res.status === 503) return null;
  if (!res.ok) return null;
  const body = (await res.json()) as { mimeType?: string; base64?: string };
  if (!body.base64) return null;
  return { mimeType: body.mimeType || "audio/mpeg", base64: body.base64 };
}

export async function requestVoiceTutorListen(
  audio: Blob,
  signal?: AbortSignal,
  keyterms?: readonly string[],
): Promise<string> {
  const query = keytermQuery(keyterms).replace(/^&/, "?");
  const res = await fetch(`/api/voice-tutor/listen${query}`, {
    method: "POST",
    headers: {
      "Content-Type": audio.type || "audio/webm",
    },
    body: audio,
    signal,
  });
  let body: { transcript?: string; error?: string } = {};
  try {
    body = (await res.json()) as { transcript?: string; error?: string };
  } catch {
    throw new Error("Couldn't hear that. Try again.");
  }
  if (!res.ok || !body.transcript?.trim()) {
    throw new Error(body.error || "Couldn't hear that. Try again.");
  }
  return body.transcript.trim();
}

export async function playVoiceTutorAudio(
  spoken: { mimeType: string; base64: string },
  signal?: AbortSignal,
): Promise<void> {
  const bytes = Uint8Array.from(atob(spoken.base64), (char) =>
    char.charCodeAt(0),
  );
  const blob = new Blob([bytes], { type: spoken.mimeType });
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.playbackRate = 1;
  try {
    await new Promise<void>((resolve, reject) => {
      const hardStop = () => {
        try {
          audio.pause();
          audio.currentTime = 0;
          audio.removeAttribute("src");
          audio.load();
        } catch {
          /* ignore */
        }
      };
      const onAbort = () => {
        hardStop();
        reject(new DOMException("Aborted", "AbortError"));
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error("Audio playback failed."));
      void audio.play().catch(reject);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export type { ChatMessage, TurnResponse, VoiceLessonPlan };

/**
 * Whiteboards a background lesson job already built, keyed by the exact plan.
 * If the workspace edits the plan first (e.g. drops quiz beats), the key won't
 * match and the normal request runs instead.
 */
const primedWhiteboards = new Map<string, WhiteboardSession>();

function primeKey(plan: VoiceLessonPlan, style: VoiceTutorStyle) {
  return `${style}|${JSON.stringify(plan)}`;
}

function primeWhiteboard(plan: VoiceLessonPlan, style: VoiceTutorStyle, session: WhiteboardSession) {
  primedWhiteboards.set(primeKey(plan, style), session);
  while (primedWhiteboards.size > 4) primedWhiteboards.delete(primedWhiteboards.keys().next().value!);
}

function takePrimedWhiteboard(plan: VoiceLessonPlan, style: VoiceTutorStyle): WhiteboardSession | null {
  const key = primeKey(plan, style);
  const hit = primedWhiteboards.get(key) ?? null;
  if (hit) primedWhiteboards.delete(key);
  return hit;
}

/** Lesson plan → whiteboard session JSON with laid-out, non-overlapping items. */
export async function requestWhiteboard(
  plan: VoiceLessonPlan,
  signal?: AbortSignal,
  style: VoiceTutorStyle = "default",
): Promise<WhiteboardSession> {
  const primed = takePrimedWhiteboard(plan, style);
  if (primed) return primed;
  const res = await fetch("/api/voice-tutor/whiteboard", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan, style }),
    signal,
  });
  const body = (await res.json().catch(() => ({}))) as {
    whiteboard?: WhiteboardSession;
    error?: string;
  };
  if (!res.ok || !body.whiteboard) {
    throw new Error(body.error || "Couldn't set up the whiteboard.");
  }
  return body.whiteboard;
}

/** Lesson plan → credible-source pictures for the beats that need one ([] is normal). */
export async function requestLessonImages(
  plan: VoiceLessonPlan,
  signal?: AbortSignal,
  style: VoiceTutorStyle = "default",
): Promise<BeatFigure[]> {
  const res = await fetch("/api/voice-tutor/images", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan, style }),
    signal,
  });
  const body = (await res.json().catch(() => ({}))) as { figures?: BeatFigure[] };
  return res.ok && Array.isArray(body.figures) ? body.figures : [];
}

/** Upload a PDF / DOCX / image; server extracts and chunks once. */
export async function requestVoiceTutorAttach(
  file: File,
  signal?: AbortSignal,
): Promise<AttachmentMeta> {
  const body = new FormData();
  body.set("file", file);
  const res = await fetch("/api/voice-tutor/attach", {
    method: "POST",
    body,
    signal,
  });
  let json: AttachmentMeta & { error?: string } = {
    attachmentId: "",
    name: file.name,
    kind: "pdf",
    outline: "",
    chunkCount: 0,
    pageCount: null,
    charCount: 0,
    small: true,
  };
  try {
    json = (await res.json()) as AttachmentMeta & { error?: string };
  } catch {
    throw new Error("Couldn't read that file.");
  }
  if (!res.ok || !json.attachmentId) {
    throw new Error(json.error || "Couldn't read that file.");
  }
  return json;
}

export async function clearVoiceTutorAttach(
  attachmentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const id = attachmentId.trim();
  if (!id) return;
  await fetch("/api/voice-tutor/attach", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attachmentId: id }),
    signal,
  }).catch(() => undefined);
}
