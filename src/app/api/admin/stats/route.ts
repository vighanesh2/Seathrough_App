import { isAdminAuthenticated, unauthorizedAdminResponse } from "@/lib/admin/auth";
import { JobBroker } from "@/lib/jobs/broker";
import { getJobsConfig } from "@/lib/jobs/config";
import { JobsStoreMissing, supabaseJobsDb } from "@/lib/jobs/db";
import { jobOverview } from "@/lib/jobs/store";
import type { QueueName } from "@/lib/jobs/types";
import { lessonCacheStatus } from "@/lib/lesson-cache/admin";
import { getLessonCacheConfig } from "@/lib/lesson-cache/config";
import { lessonCacheMetricsSnapshot } from "@/lib/lesson-cache/metrics";
import { readSharedMetrics } from "@/lib/lesson-cache/sharedMetrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const g = globalThis as unknown as { __seethroughStatsBroker?: JobBroker };

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<never>((_, r) => setTimeout(() => r(new Error("timeout")), ms))]);
}

async function section<T>(fn: () => Promise<T>): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof JobsStoreMissing) return { ok: false, error: "not_set_up" };
    const m = e instanceof Error ? e.message : "";
    return { ok: false, error: /timeout/.test(m) ? "timeout" : /not configured|Missing required/i.test(m) ? "not_configured" : "unavailable" };
  }
}

/** Everything /stats shows, in one admin-only call. */
export async function GET(request: Request) {
  if (!isAdminAuthenticated(request)) return unauthorizedAdminResponse();
  const cfg = getJobsConfig();

  const [cache, jobs, broker] = await Promise.all([
    section(async () => {
      const status = await lessonCacheStatus();
      // Shared counters (all instances, today UTC); fall back to this instance's memory.
      const shared = status.enabled ? await readSharedMetrics(getLessonCacheConfig()).catch(() => null) : null;
      return { status, metrics: shared ?? { ...lessonCacheMetricsSnapshot(), scope: "this_instance" as const } };
    }),
    section(() => withTimeout(jobOverview(supabaseJobsDb()), 4_000)),
    section(async () => {
      if (!cfg.brokerUrl) throw new Error("not configured");
      g.__seethroughStatsBroker ??= new JobBroker(cfg.brokerUrl, cfg.brokerNamespace);
      const b = g.__seethroughStatsBroker;
      const queues: QueueName[] = ["ai_generation", "repository_analysis"];
      const depths = await withTimeout(Promise.all(queues.map((q) => b.depth(q))), 1_000);
      return Object.fromEntries(queues.map((q, i) => [q, depths[i]]));
    }),
  ]);

  return Response.json(
    {
      at: new Date().toISOString(),
      flags: { repositoryJobs: cfg.repositoryJobsEnabled, lessonJobs: cfg.lessonJobsEnabled },
      cache,
      jobs,
      broker,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
