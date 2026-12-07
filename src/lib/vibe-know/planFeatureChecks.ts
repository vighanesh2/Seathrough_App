import { z } from "zod";
import { parseGithubRepoInput } from "@/lib/data-flow/parseRepoUrl";
import { completeJson } from "@/lib/voice-tutor/brain";
import { formatIntakeDigest } from "@/lib/vibe-know/planIntake";
import { getCachedRepoSourceFiles } from "@/lib/vibe-know/repoDigestCache";
import type { VibeKnowSuggestedCheck } from "@/lib/vibe-know/checkTypes";
import type { VibeKnowIntakeAnswers } from "@/lib/vibe-know/intakeTypes";

const SuggestSchema = z.object({
  checks: z
    .array(
      z.object({
        id: z.string().optional(),
        label: z.string().min(4).max(160),
      }),
    )
    .min(4)
    .max(12),
});

const SYSTEM = `You are a product + security reviewer for vibe-coded apps.
Given ONE feature and a repo digest, propose concrete checks to verify in the codebase.

Return JSON only:
{
  "checks": [
    { "id": "c1", "label": "short check the engineer should verify" }
  ]
}

Rules:
- 5 to 8 checks.
- Each label is one clear, testable statement (security, correctness, UX edge, data safety).
- Tailor to THIS feature. Login → password hashing, session cookies, rate limits, etc. Payments → idempotency, webhook verify, etc.
- Do not invent checks for systems clearly absent from the digest.
- Plain English. No markdown. No file paths in the label.`;

export async function suggestFeatureChecks(input: {
  feature: string;
  answers: Pick<
    VibeKnowIntakeAnswers,
    "repoUrl" | "title" | "appKind" | "summary" | "features"
  >;
}): Promise<VibeKnowSuggestedCheck[]> {
  const feature = input.feature.trim();
  if (!feature) throw new Error("Pick a feature to check.");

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
    temperature: 0.3,
    system: SYSTEM,
    user: [
      `App: ${input.answers.title} (${input.answers.appKind})`,
      `Summary: ${input.answers.summary}`,
      `All features: ${input.answers.features.join("; ")}`,
      `Feature to check: ${feature}`,
      "",
      "REPO DIGEST:",
      digest,
    ].join("\n"),
  });

  const parsedJson = SuggestSchema.parse(raw);
  return parsedJson.checks.map((c, i) => ({
    id: c.id?.trim() || `c${i + 1}`,
    label: c.label.trim(),
  }));
}
