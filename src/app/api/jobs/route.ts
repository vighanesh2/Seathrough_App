import { handleList } from "@/lib/jobs/http";
import { jobsHttpDeps } from "@/lib/jobs/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The caller's recent jobs (?kind=lesson|repository&active=1) — used to resume after a refresh. */
export async function GET(request: Request) {
  return handleList(request, jobsHttpDeps());
}
