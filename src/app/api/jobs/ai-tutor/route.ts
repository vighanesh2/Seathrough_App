import { handleSubmit } from "@/lib/jobs/http";
import { jobsHttpDeps } from "@/lib/jobs/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Queue a long-form Smart Tutor lesson (plan + whiteboard). 200 on cache hit, 202 queued. */
export async function POST(request: Request) {
  return handleSubmit("lesson", request, jobsHttpDeps());
}
