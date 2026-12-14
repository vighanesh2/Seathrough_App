import { handleGet } from "@/lib/jobs/http";
import { jobsHttpDeps } from "@/lib/jobs/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/** Status, stage, progress and (when succeeded) the result. Owner only. */
export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return handleGet(id, request, jobsHttpDeps());
}
