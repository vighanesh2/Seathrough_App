import { handleSubmit } from "@/lib/jobs/http";
import { jobsHttpDeps } from "@/lib/jobs/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Queue a "Check your code" repository intake. 202 queued. */
export async function POST(request: Request) {
  return handleSubmit("repository", request, jobsHttpDeps());
}
