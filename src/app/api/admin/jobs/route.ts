import { isAdminAuthenticated, unauthorizedAdminResponse } from "@/lib/admin/auth";
import { supabaseJobsDb } from "@/lib/jobs/db";
import { getJobsConfig } from "@/lib/jobs/config";
import { jobStats } from "@/lib/jobs/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Queue depth / oldest age per kind+status, plus flags. Worker counters are in worker logs. */
export async function GET(request: Request) {
  if (!isAdminAuthenticated(request)) return unauthorizedAdminResponse();
  const cfg = getJobsConfig();
  try {
    return Response.json({
      flags: { repository: cfg.repositoryJobsEnabled, lesson: cfg.lessonJobsEnabled },
      stats: await jobStats(supabaseJobsDb()),
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message.slice(0, 200) : "failed" },
      { status: 500 },
    );
  }
}
