import { handleCancel } from "@/lib/jobs/http";
import { jobsHttpDeps } from "@/lib/jobs/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/** Queued jobs stop now; running jobs stop at their next stage boundary. */
export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return handleCancel(id, request, jobsHttpDeps());
}
