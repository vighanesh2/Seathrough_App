import { z } from "zod";
import { parseGithubRepoInput } from "@/lib/data-flow/parseRepoUrl";
import { completeJson } from "@/lib/voice-tutor/brain";
import type {
  VibeKnowCheckDetail,
  VibeKnowCheckPicture,
  VibeKnowCheckSnippet,
  VibeKnowCheckStatus,
} from "@/lib/vibe-know/checkTypes";
import type { VibeKnowIntakeAnswers } from "@/lib/vibe-know/intakeTypes";
import {
  formatCheckDigest,
  getCachedRepoSourceFiles,
  snippetFromFiles,
} from "@/lib/vibe-know/repoDigestCache";

const PictureRowSchema = z.object({
  left: z.string().min(1).max(80),
  right: z.string().min(1).max(60),
  tone: z.enum(["neutral", "good", "bad"]),
});

/** No embedded code blocks — those break JSON when the model forgets to escape. */
const DetailLiteSchema = z.object({
  explanation: z.string().min(20).max(1400),
  whatsNeeded: z.string().max(900).optional().or(z.literal("")),
  picture: z.object({
    caption: z.string().min(8).max(220),
    rows: z.array(PictureRowSchema).min(1).max(3),
  }),
  agentPrompt: z.string().min(40).max(2500),
  currentPaths: z.array(z.string().max(240)).max(3).optional(),
  /** Safe for JSON: one short line per entry, joined server-side. */
  proposedPath: z.string().max(240).optional(),
  proposedLines: z.array(z.string().max(200)).max(24).optional(),
  proposedWhy: z.string().max(280).optional(),
});

const SYSTEM = `You explain ONE security/quality check to a beginner vibe coder.
Use simple words. Avoid jargon — if you must use a tech word, say what it means.

Return ONE JSON object only (no markdown, no code fences):
{
  "explanation": "3-5 short sentences: what this check means and why pass/partial/fail",
  "whatsNeeded": "if fail/partial: plain steps to fix. empty string if pass",
  "picture": {
    "caption": "one plain sentence for THIS check",
    "rows": [
      { "left": "short example", "right": "short outcome", "tone": "bad|good|neutral" }
    ]
  },
  "agentPrompt": "ready-to-paste Cursor/Codex prompt with files/symbols when known",
  "currentPaths": ["path/from/digest that already exists"],
  "proposedPath": "path/to/edit-or-create",
  "proposedLines": ["line of code to add", "another line"],
  "proposedWhy": "one beginner line about the change"
}

Rules:
- picture rows MUST match THIS check (not a generic password/age example).
- currentPaths: 0–2 real paths from the digest. Empty array if none.
- proposedLines: short lines only. Never put full multi-line code in one string with real newlines — use separate array items.
- Max 12 proposedLines. Keep agentPrompt actionable.
- No markdown.`;

function normalizePicture(
  picture: z.infer<typeof DetailLiteSchema>["picture"] | undefined,
  label: string,
): VibeKnowCheckPicture {
  const rows = (picture?.rows || [])
    .map((r) => ({
      left: r.left.trim(),
      right: r.right.trim(),
      tone: r.tone,
    }))
    .filter((r) => r.left && r.right)
    .slice(0, 3);
  if (rows.length && picture?.caption?.trim()) {
    return { caption: picture.caption.trim().slice(0, 220), rows };
  }
  return {
    caption: `This check looks for: ${label}`,
    rows: [
      { left: "missing behavior", right: "check fails", tone: "bad" },
      { left: "behavior present", right: "check passes", tone: "good" },
    ],
  };
}

function buildProposedSnippet(
  draft: z.infer<typeof DetailLiteSchema>,
): VibeKnowCheckSnippet[] {
  const lines = (draft.proposedLines || [])
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 24);
  if (!lines.length) return [];
  return [
    {
      path: (draft.proposedPath || "suggested-fix.ts").trim().slice(0, 240),
      code: lines.join("\n").slice(0, 4000),
      why: draft.proposedWhy?.trim().slice(0, 280) || undefined,
    },
  ];
}

function fallbackDetail(input: {
  checkId: string;
  label: string;
  status: VibeKnowCheckStatus;
  feature: string;
  note: string;
}): VibeKnowCheckDetail {
  const needsWork = input.status === "fail" || input.status === "partial";
  return {
    checkId: input.checkId,
    label: input.label,
    status: input.status,
    explanation: `This check asks: ${input.label}. ${
      input.note ||
      "We couldn't load a full explanation right now — use the prompt on the right to fix it in Cursor."
    }`,
    whatsNeeded: needsWork
      ? "Open the related files in your repo and make this check true end-to-end, then re-run."
      : undefined,
    picture: normalizePicture(undefined, input.label),
    agentPrompt: `For feature "${input.feature}", implement: ${input.label}. Match the existing stack. Acceptance: this check would pass on review.`,
    currentSnippets: [
      {
        path: "—",
        code: "// Couldn't pull a stable code excerpt for this check.",
        why: "Try again, or open the files named in the prompt.",
      },
    ],
    proposedSnippets: [],
  };
}

export async function explainFeatureCheck(input: {
  feature: string;
  check: {
    id: string;
    label: string;
    status: VibeKnowCheckStatus;
    note: string;
  };
  answers: Pick<
    VibeKnowIntakeAnswers,
    "repoUrl" | "title" | "appKind" | "summary"
  >;
}): Promise<VibeKnowCheckDetail> {
  const feature = input.feature.trim();
  const label = input.check.label.trim();
  if (!feature || !label) throw new Error("Need a feature and check.");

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

  const digest = formatCheckDigest({
    fullName: fetched.fullName,
    ref: fetched.ref,
    files: fetched.files,
    feature,
    checkLabel: label,
  });

  let raw: unknown;
  try {
    raw = await completeJson({
      temperature: 0.2,
      system: SYSTEM,
      user: [
        `App: ${input.answers.title} (${input.answers.appKind})`,
        `Summary: ${input.answers.summary}`,
        `Feature: ${feature}`,
        `Check: ${label}`,
        `Status: ${input.check.status}`,
        `Prior note: ${input.check.note}`,
        "",
        "REPO EXCERPTS:",
        digest,
      ].join("\n"),
    });
  } catch {
    return fallbackDetail({
      checkId: input.check.id,
      label,
      status: input.check.status,
      feature,
      note: input.check.note,
    });
  }

  const lite = DetailLiteSchema.safeParse(raw);
  if (!lite.success) {
    // Soft coerce common shape drift without failing the page.
    const base =
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};
    const explanation =
      typeof base.explanation === "string" && base.explanation.trim().length >= 20
        ? base.explanation.trim().slice(0, 1400)
        : null;
    if (!explanation) {
      return fallbackDetail({
        checkId: input.check.id,
        label,
        status: input.check.status,
        feature,
        note: input.check.note,
      });
    }
    const agentPrompt =
      typeof base.agentPrompt === "string" &&
      base.agentPrompt.trim().length >= 40
        ? base.agentPrompt.trim().slice(0, 2500)
        : `For feature "${feature}", implement: ${label}. Match the existing stack and make the check pass.`;
    const needsWork =
      input.check.status === "fail" || input.check.status === "partial";
    const paths = Array.isArray(base.currentPaths)
      ? base.currentPaths.filter((p): p is string => typeof p === "string")
      : [];
    const currentSnippets: VibeKnowCheckSnippet[] = [];
    for (const path of paths.slice(0, 2)) {
      const snip = snippetFromFiles(fetched.files, path);
      if (snip) {
        currentSnippets.push({
          path: snip.path,
          code: snip.code,
          why: "What's in the repo for this check today.",
        });
      }
    }
    if (!currentSnippets.length) {
      currentSnippets.push({
        path: "—",
        code: "// No matching current code showed up for this check.",
        why: "The related files may be missing or named differently.",
      });
    }
    return {
      checkId: input.check.id,
      label,
      status: input.check.status,
      explanation,
      whatsNeeded: needsWork
        ? typeof base.whatsNeeded === "string" && base.whatsNeeded.trim()
          ? base.whatsNeeded.trim().slice(0, 900)
          : "Something important is still missing for this check — see the explanation."
        : undefined,
      picture: normalizePicture(undefined, label),
      agentPrompt,
      currentSnippets,
      proposedSnippets: [],
    };
  }

  const draft = lite.data;
  const needsWork =
    input.check.status === "fail" || input.check.status === "partial";

  const currentSnippets: VibeKnowCheckSnippet[] = [];
  for (const path of draft.currentPaths || []) {
    const snip = snippetFromFiles(fetched.files, path);
    if (snip) {
      currentSnippets.push({
        path: snip.path,
        code: snip.code,
        why: "What's in the repo for this check today.",
      });
    }
    if (currentSnippets.length >= 2) break;
  }
  if (!currentSnippets.length) {
    currentSnippets.push({
      path: "—",
      code: "// Nothing like this showed up in the relevant files yet.",
      why: "This check may be missing, or lives under a different path.",
    });
  }

  return {
    checkId: input.check.id,
    label,
    status: input.check.status,
    explanation: draft.explanation.trim(),
    whatsNeeded: needsWork
      ? draft.whatsNeeded?.trim() ||
        "Something important is still missing for this check — see the explanation."
      : draft.whatsNeeded?.trim() || undefined,
    picture: normalizePicture(draft.picture, label),
    agentPrompt: draft.agentPrompt.trim(),
    currentSnippets,
    proposedSnippets: buildProposedSnippet(draft),
  };
}
