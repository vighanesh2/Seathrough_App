/**
 * Deterministic stand-ins for the AI / GitHub handlers (no provider calls, no cost).
 * Behaviour comes from the job input so a test can script each job.
 */
import type { HandlerRegistry, JobContext, JobHandler } from "@/lib/jobs/handlers";
import { PermanentJobError, RetryableJobError } from "@/lib/jobs/retry";
import type { JobKind } from "@/lib/jobs/types";

export type FakeInput = {
  mode: "ok" | "sleep" | "fail_n_then_ok" | "rate_limit_then_ok" | "permanent" | "always_retry" | "hang" | "throw_unknown";
  ms?: number;
  n?: number;
  tag?: string;
};

/** Executions per job id in this process (duplicate-delivery checks). */
export const calls = new Map<string, number>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fake(kind: JobKind, stages: string[], softTimeoutMs: number): JobHandler {
  return {
    kind,
    softTimeoutMs,
    async run(ctx: JobContext) {
      const input = ctx.input as unknown as FakeInput;
      calls.set(ctx.jobId, (calls.get(ctx.jobId) ?? 0) + 1);
      await ctx.stage(stages[0]!);
      const ms = input.ms ?? 50;
      switch (input.mode) {
        case "permanent":
          throw new PermanentJobError("invalid_input");
        case "always_retry":
          throw new RetryableJobError("provider_unavailable");
        case "throw_unknown":
          throw new Error("boom");
        case "fail_n_then_ok":
          if (ctx.attempt <= (input.n ?? 1)) throw new RetryableJobError("provider_unavailable");
          break;
        case "rate_limit_then_ok":
          if (ctx.attempt === 1) throw Object.assign(new Error("429 Too Many Requests"), { status: 429, headers: { "retry-after": "0.3" } });
          break;
        case "hang":
          await new Promise(() => {});
      }
      // Work split across stages so cancellation / progress can be observed.
      for (const s of stages.slice(1)) {
        await sleep(ms / (stages.length - 1));
        await ctx.stage(s);
      }
      return { ok: true, tag: input.tag ?? null, attempt: ctx.attempt, kind };
    },
  };
}

export function fakeHandlers(opts: { softTimeoutMs?: number } = {}): HandlerRegistry {
  const t = opts.softTimeoutMs ?? 10_000;
  return {
    lesson: fake("lesson", ["validating_context", "generating_lesson", "generating_whiteboard", "saving_result"], t),
    repository: fake("repository", ["validating_input", "fetching_repository", "analyzing_repository", "saving_result"], t),
  };
}
