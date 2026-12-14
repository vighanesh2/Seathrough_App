import { LessonJobInputSchema, RepositoryJobInputSchema, toChatMessages } from "@/lib/jobs/inputs";
import { PermanentJobError } from "@/lib/jobs/retry";
import type { JobKind } from "@/lib/jobs/types";

/** What a handler gets from the worker runtime. */
export type JobContext = {
  jobId: string;
  userId: string;
  attempt: number;
  input: Record<string, unknown>;
  /**
   * Enter a stage: renews the lease, records progress, and is the safe
   * cancellation point (throws JobCancelledError / LeaseLostError).
   */
  stage(name: string): Promise<void>;
};

export type JobHandler = {
  kind: JobKind;
  /** Soft limit; the lease + reconciliation cover a hard hang. */
  softTimeoutMs: number;
  run(ctx: JobContext): Promise<unknown>;
};

export type HandlerRegistry = Partial<Record<JobKind, JobHandler>>;

/**
 * Long-form Smart Tutor lesson: plan + whiteboard, through the same cached
 * functions the synchronous routes use (exact cache, stampede guard, privacy).
 */
export const lessonHandler: JobHandler = {
  kind: "lesson",
  softTimeoutMs: 270_000,
  async run(ctx) {
    await ctx.stage("validating_context");
    const parsed = LessonJobInputSchema.safeParse(ctx.input);
    if (!parsed.success) throw new PermanentJobError("invalid_input");
    const input = parsed.data;
    const { cachedPlanTurn, cachedWhiteboard } = await import("@/lib/voice-tutor/cachedLesson");

    // Rechecks the cache first: another request may have finished this lesson meanwhile.
    await ctx.stage("generating_lesson");
    const { value: turn, cache: planCache } = await cachedPlanTurn({
      question: input.question,
      messages: toChatMessages(input.messages),
      diagrams: input.diagrams,
      style: input.style,
    });

    let whiteboard: unknown = null;
    let whiteboardCache: string | null = null;
    if (turn.plan) {
      await ctx.stage("generating_whiteboard");
      const wb = await cachedWhiteboard(turn.plan, input.style);
      whiteboard = wb.value;
      whiteboardCache = wb.cache.result;
    }

    await ctx.stage("saving_result");
    return { turn, whiteboard, cache: { plan: planCache.result, whiteboard: whiteboardCache } };
  },
};

/** "Check your code" repository intake: fetch the repo, then draft the summary. */
export const repositoryHandler: JobHandler = {
  kind: "repository",
  softTimeoutMs: 1_500_000,
  async run(ctx) {
    await ctx.stage("validating_input");
    const parsed = RepositoryJobInputSchema.safeParse(ctx.input);
    if (!parsed.success) throw new PermanentJobError("invalid_input");
    const { fullName, ref } = parsed.data;
    const [{ getCachedRepoSourceFiles }, { planVibeKnowIntake }] = await Promise.all([
      import("@/lib/vibe-know/repoDigestCache"),
      import("@/lib/vibe-know/planIntake"),
    ]);

    await ctx.stage("fetching_repository");
    // Same call (and in-process cache) planVibeKnowIntake makes, so it isn't fetched twice.
    const fetched = await getCachedRepoSourceFiles({ fullName, ref, maxFiles: 90 });
    if (fetched.private) throw new PermanentJobError("repository_private");
    if (!fetched.files.length) throw new PermanentJobError("repository_unavailable");

    await ctx.stage("analyzing_repository");
    const draft = await planVibeKnowIntake({ repoUrl: ref ? `${fullName}/tree/${ref}` : fullName });

    await ctx.stage("saving_result");
    return { draft };
  },
};

export const DEFAULT_HANDLERS: HandlerRegistry = {
  lesson: lessonHandler,
  repository: repositoryHandler,
};
