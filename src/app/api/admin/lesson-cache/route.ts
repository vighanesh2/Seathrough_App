import { isAdminAuthenticated, unauthorizedAdminResponse } from "@/lib/admin/auth";
import {
  invalidateLessonCacheRef,
  lessonCacheStatus,
  purgeLessonCacheNamespace,
} from "@/lib/lesson-cache/admin";
import { lessonCacheMetricsSnapshot } from "@/lib/lesson-cache/metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Cache health + this instance's counters (per process; not cluster-wide). */
export async function GET(request: Request) {
  if (!isAdminAuthenticated(request)) return unauthorizedAdminResponse();
  return Response.json({
    status: await lessonCacheStatus(),
    metrics: lessonCacheMetricsSnapshot(),
  });
}

/**
 * Invalidate a faulty lesson: DELETE ?ref=voice-plan/<sha256> (from the
 * X-Lesson-Cache-Ref response header), or DELETE ?all=1 for this namespace.
 */
export async function DELETE(request: Request) {
  if (!isAdminAuthenticated(request)) return unauthorizedAdminResponse();
  const url = new URL(request.url);
  const result =
    url.searchParams.get("all") === "1"
      ? await purgeLessonCacheNamespace()
      : await invalidateLessonCacheRef(url.searchParams.get("ref") ?? "");
  return Response.json(result, { status: "error" in result ? 400 : 200 });
}
