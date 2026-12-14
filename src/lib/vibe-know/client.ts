import { runBackgroundJob, type JobUpdate } from "@/lib/jobs/client";
import type { VoiceLessonPlan } from "@/lib/voice-tutor/sessionTypes";
import type { WhiteboardSession } from "@/lib/voice-tutor/whiteboard/schema";
import type {
  VibeKnowCheckDetail,
  VibeKnowCheckResult,
  VibeKnowSuggestedCheck,
} from "@/lib/vibe-know/checkTypes";
import type {
  VibeKnowIntakeAnswers,
  VibeKnowIntakeDraft,
} from "@/lib/vibe-know/intakeTypes";
import type { VibeKnowMap } from "@/lib/vibe-know/types";

export async function requestVibeKnowIntake(
  repoUrl: string,
  signal?: AbortSignal,
  onUpdate?: (u: JobUpdate) => void,
): Promise<VibeKnowIntakeDraft> {
  // Background job when enabled + signed in; otherwise the original sync call.
  const job = await runBackgroundJob<{ draft: VibeKnowIntakeDraft }>(
    "repository",
    { repoUrl },
    { signal, onUpdate, resumeKey: repoUrl.trim().toLowerCase() },
  );
  if (job.kind === "done" && job.result?.draft?.fullName) return job.result.draft;

  const res = await fetch("/api/vibe-know/intake", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repoUrl }),
    signal,
  });
  const json = (await res.json().catch(() => ({}))) as VibeKnowIntakeDraft & {
    error?: string;
  };
  if (
    !res.ok ||
    !json.fullName ||
    !json.title ||
    !json.summary ||
    !Array.isArray(json.features)
  ) {
    throw new Error(json.error || "Couldn't analyze that repository.");
  }
  return json;
}

export async function requestVibeKnowFeatureChecksSuggest(
  feature: string,
  answers: VibeKnowIntakeAnswers,
  signal?: AbortSignal,
): Promise<VibeKnowSuggestedCheck[]> {
  const res = await fetch("/api/vibe-know/feature-checks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "suggest", feature, answers }),
    signal,
  });
  const json = (await res.json().catch(() => ({}))) as {
    checks?: VibeKnowSuggestedCheck[];
    error?: string;
  };
  if (!res.ok || !Array.isArray(json.checks) || !json.checks.length) {
    throw new Error(json.error || "Couldn't suggest checks for that feature.");
  }
  return json.checks;
}

export async function requestVibeKnowFeatureChecksRun(
  feature: string,
  checks: VibeKnowSuggestedCheck[],
  answers: VibeKnowIntakeAnswers,
  signal?: AbortSignal,
): Promise<VibeKnowCheckResult[]> {
  const res = await fetch("/api/vibe-know/feature-checks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "run", feature, checks, answers }),
    signal,
  });
  const json = (await res.json().catch(() => ({}))) as {
    results?: VibeKnowCheckResult[];
    error?: string;
  };
  if (!res.ok || !Array.isArray(json.results) || !json.results.length) {
    throw new Error(json.error || "Couldn't run those feature checks.");
  }
  return json.results;
}

export async function requestVibeKnowFeatureCheckDetail(
  feature: string,
  check: VibeKnowCheckResult,
  answers: VibeKnowIntakeAnswers,
  signal?: AbortSignal,
): Promise<VibeKnowCheckDetail> {
  const res = await fetch("/api/vibe-know/feature-checks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "detail", feature, check, answers }),
    signal,
  });
  const json = (await res.json().catch(() => ({}))) as {
    detail?: VibeKnowCheckDetail;
    error?: string;
  };
  if (
    !res.ok ||
    !json.detail?.explanation ||
    !json.detail.agentPrompt ||
    !json.detail.picture?.rows?.length
  ) {
    throw new Error(json.error || "Couldn't explain that check.");
  }
  return json.detail;
}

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
