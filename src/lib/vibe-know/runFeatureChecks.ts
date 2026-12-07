import { z } from "zod";
import { parseGithubRepoInput } from "@/lib/data-flow/parseRepoUrl";
import { completeJson } from "@/lib/voice-tutor/brain";
import { formatIntakeDigest } from "@/lib/vibe-know/planIntake";
import { getCachedRepoSourceFiles } from "@/lib/vibe-know/repoDigestCache";
import type { VibeKnowCheckResult } from "@/lib/vibe-know/checkTypes";
import type { VibeKnowIntakeAnswers } from "@/lib/vibe-know/intakeTypes";

const ResultRowSchema = z.object({
  id: z.string(),
  status: z.enum(["pass", "partial", "fail"]),
  note: z.string().min(1).max(280),
});

const SYSTEM = `You are reviewing a vibe-coded repository against a checklist for ONE feature.
Use ONLY the REPO DIGEST. Do not invent files that are not there.

Return JSON only:
{
  "results": [
    { "id": "c1", "status": "pass|partial|fail", "note": "one short evidence sentence" }
  ]
}

Status meaning:
- pass: clear evidence the check is satisfied
- partial: some related code, but incomplete / uncertain
- fail: missing, wrong, or contradicted by the digest

Rules:
- Always include a top-level "results" array (never omit it).
- One result object per check id, same order as given.
- note: plain English, mention a path or symbol when possible.
- Prefer fail over pass when evidence is weak.`;

/** Model sometimes returns a bare array or renames the key. */
function coerceResultRows(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== "object") return [];
  const o = raw as Record<string, unknown>;
  if (Array.isArray(o.results)) return o.results;
  if (Array.isArray(o.checks)) return o.checks;
  if (Array.isArray(o.items)) return o.items;
  if (Array.isArray(o.data)) return o.data;
  return [];
}

export async function runFeatureChecks(input: {
  feature: string;
  checks: { id: string; label: string }[];
  answers: Pick<
    VibeKnowIntakeAnswers,
    "repoUrl" | "title" | "appKind" | "summary"
  >;
}): Promise<VibeKnowCheckResult[]> {
  const feature = input.feature.trim();
  const checks = input.checks
    .map((c) => ({ id: c.id.trim(), label: c.label.trim() }))
    .filter((c) => c.id && c.label);
  if (!feature) throw new Error("Pick a feature to check.");
  if (!checks.length) throw new Error("Add at least one check.");

  const parsed = parseGithubRepoInput(input.answers.repoUrl);
  if (!parsed) throw new Error("Paste a public GitHub URL or owner/repo.");

  const fetched = await getCachedRepoSourceFiles({
    fullName: parsed.fullName,
    ref: parsed.ref,
    maxFiles: 90,
  });
  if (!fetched.files.length) {
    throw new Error("Couldn't download source files from that repo.");
  }

  const digest = formatIntakeDigest({
    fullName: fetched.fullName,
    ref: fetched.ref,
    files: fetched.files,
  });

  const raw = await completeJson({
    temperature: 0.15,
    system: SYSTEM,
    user: [
      `App: ${input.answers.title} (${input.answers.appKind})`,
      `Summary: ${input.answers.summary}`,
      `Feature: ${feature}`,
      "",
      "CHECKS:",
      ...checks.map((c) => `- ${c.id}: ${c.label}`),
      "",
      "REPO DIGEST:",
      digest,
    ].join("\n"),
  });

  const byId = new Map<string, z.infer<typeof ResultRowSchema>>();
  for (const item of coerceResultRows(raw)) {
    const row = ResultRowSchema.safeParse(item);
    if (!row.success) continue;
    const id = row.data.id.trim();
    if (!id) continue;
    byId.set(id, {
      ...row.data,
      id,
      note: row.data.note.trim().slice(0, 280),
    });
  }

  return checks.map((c) => {
    const hit = byId.get(c.id);
    return {
      id: c.id,
      label: c.label,
      status: hit?.status ?? "partial",
      note:
        hit?.note ||
        "Couldn't find clear evidence for this check in the repo digest.",
    };
  });
}
