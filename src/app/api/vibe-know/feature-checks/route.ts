import { toUserFacingError } from "@/lib/errors/userFacing";
import { withLlmApi } from "@/lib/llm/withLlmApi";
import { explainFeatureCheck } from "@/lib/vibe-know/explainFeatureCheck";
import { suggestFeatureChecks } from "@/lib/vibe-know/planFeatureChecks";
import { runFeatureChecks } from "@/lib/vibe-know/runFeatureChecks";
import type { VibeKnowCheckStatus } from "@/lib/vibe-know/checkTypes";
import type { VibeKnowIntakeAnswers } from "@/lib/vibe-know/intakeTypes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Body = {
  action?: unknown;
  feature?: unknown;
  checks?: unknown;
  check?: unknown;
  answers?: unknown;
};

function parseAnswers(raw: unknown): VibeKnowIntakeAnswers | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  if (
    typeof a.repoUrl !== "string" ||
    typeof a.title !== "string" ||
    typeof a.summary !== "string" ||
    typeof a.appKind !== "string"
  ) {
    return null;
  }
  return {
    repoUrl: a.repoUrl.trim(),
    fullName: typeof a.fullName === "string" ? a.fullName : "",
    ref: typeof a.ref === "string" ? a.ref : "",
    title: a.title.trim(),
    appKind: a.appKind as VibeKnowIntakeAnswers["appKind"],
    summary: a.summary.trim(),
    expectedUsers:
      typeof a.expectedUsers === "number" ? a.expectedUsers : 0,
    features: Array.isArray(a.features)
      ? a.features.filter((f): f is string => typeof f === "string")
      : [],
  };
}

function parseCheckList(raw: unknown): { id: string; label: string }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((c, i) => {
      if (!c || typeof c !== "object") return null;
      const row = c as { id?: unknown; label?: unknown };
      const label = typeof row.label === "string" ? row.label.trim() : "";
      if (!label) return null;
      return {
        id:
          typeof row.id === "string" && row.id.trim()
            ? row.id.trim()
            : `c${i + 1}`,
        label,
      };
    })
    .filter((c): c is { id: string; label: string } => Boolean(c));
}

export async function POST(request: Request) {
  return withLlmApi(request, "vibe-know-feature-checks", async () => {
    try {
      const body = (await request.json()) as Body;
      const actionRaw =
        typeof body.action === "string" ? body.action.trim() : "suggest";
      const action =
        actionRaw === "run" || actionRaw === "detail" ? actionRaw : "suggest";
      const feature =
        typeof body.feature === "string" ? body.feature.trim() : "";
      const answers = parseAnswers(body.answers);
      if (!feature || !answers?.repoUrl) {
        return Response.json(
          { error: "Need a feature and the saved questionnaire answers." },
          { status: 400 },
        );
      }

      if (action === "suggest") {
        const checks = await suggestFeatureChecks({ feature, answers });
        return Response.json(
          { checks },
          { headers: { "Cache-Control": "no-store" } },
        );
      }

      if (action === "detail") {
        const raw = body.check;
        if (!raw || typeof raw !== "object") {
          return Response.json(
            { error: "Open a finished check to see details." },
            { status: 400 },
          );
        }
        const row = raw as Record<string, unknown>;
        const label = typeof row.label === "string" ? row.label.trim() : "";
        const status = row.status;
        if (
          !label ||
          (status !== "pass" && status !== "partial" && status !== "fail")
        ) {
          return Response.json(
            { error: "Run the check first, then open it for details." },
            { status: 400 },
          );
        }
        const detail = await explainFeatureCheck({
          feature,
          answers,
          check: {
            id:
              typeof row.id === "string" && row.id.trim()
                ? row.id.trim()
                : "check",
            label,
            status: status as VibeKnowCheckStatus,
            note: typeof row.note === "string" ? row.note : "",
          },
        });
        return Response.json(
          { detail },
          { headers: { "Cache-Control": "no-store" } },
        );
      }

      const checks = parseCheckList(body.checks);
      if (!checks.length) {
        return Response.json(
          { error: "Add at least one check before running." },
          { status: 400 },
        );
      }

      const results = await runFeatureChecks({ feature, checks, answers });
      return Response.json(
        { results },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      console.error("[vibe-know/feature-checks]", error);
      return Response.json(
        {
          error: toUserFacingError(
            error,
            "Couldn't run those feature checks.",
          ),
        },
        { status: 502 },
      );
    }
  });
}
