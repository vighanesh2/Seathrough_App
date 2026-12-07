import { z } from "zod";
import { parseGithubRepoInput } from "@/lib/data-flow/parseRepoUrl";
import { fetchRepoSourceFiles } from "@/lib/data-flow/repoFiles";
import { completeJson } from "@/lib/voice-tutor/brain";
import type {
  VibeKnowCheckDetail,
  VibeKnowCheckPicture,
  VibeKnowCheckSnippet,
  VibeKnowCheckStatus,
} from "@/lib/vibe-know/checkTypes";
import type { VibeKnowIntakeAnswers } from "@/lib/vibe-know/intakeTypes";
import { formatIntakeDigest } from "@/lib/vibe-know/planIntake";

const SnippetSchema = z.object({
  path: z.string().min(1).max(240),
  language: z.string().max(40).optional(),
  code: z.string().min(1).max(4000),
  why: z.string().max(280).optional(),
});

const PictureRowSchema = z.object({
  left: z.string().min(1).max(80),
  right: z.string().min(1).max(60),
  tone: z.enum(["neutral", "good", "bad"]),
});

const PictureSchema = z.object({
  caption: z.string().min(12).max(220),
  rows: z.array(PictureRowSchema).min(1).max(3),
});

const DetailSchema = z.object({
  explanation: z.string().min(20).max(1400),
  whatsNeeded: z.string().max(900).optional().or(z.literal("")),
  picture: PictureSchema,
  agentPrompt: z.string().min(40).max(2500),
  currentSnippets: z.array(SnippetSchema).max(3),
  proposedSnippets: z.array(SnippetSchema).max(3),
});

const SYSTEM = `You explain ONE security/quality check to a beginner vibe coder (built the app with AI help).
Use simple words. Avoid jargon — if you must use a tech word, immediately say what it means in everyday language.

Return JSON only:
{
  "explanation": "3-6 short sentences a beginner can follow: what this check means, and why it is pass / partial / fail, grounded in the digest",
  "whatsNeeded": "if fail or partial: plain steps of what is missing and what 'fixed' looks like. empty string if pass",
  "picture": {
    "caption": "one plain sentence describing THIS check's idea",
    "rows": [
      {
        "left": "short concrete input/example for THIS check",
        "right": "short result/outcome",
        "tone": "bad|good|neutral"
      }
    ]
  },
  "agentPrompt": "ready-to-paste prompt for Cursor / Codex / Claude Code with exact files/symbols when known and clear acceptance criteria",
  "currentSnippets": [
    {
      "path": "path/from/digest",
      "language": "ts|tsx|js|py|sql|...",
      "code": "verbatim CURRENT code from the digest (or a short comment if nothing exists)",
      "why": "one beginner line: what this current code is doing"
    }
  ],
  "proposedSnippets": [
    {
      "path": "path/to/edit-or-create",
      "language": "ts|tsx|js|py|sql|...",
      "code": "the code that SHOULD be added or the key change (short, focused)",
      "why": "one beginner line: what this new code adds"
    }
  ]
}

Rules:
- picture must be invented for THIS exact check — never reuse a generic password-hash / age / email template unless the check is literally about that.
- picture.rows: 2–3 tiny before→after examples a beginner can skim. Use real-feeling values for this check (e.g. wrong password → 401; not-an-email → rejected; default JWT secret → forgeable).
- left/right strings stay short (under ~40 chars). No markdown.
- currentSnippets = what is in the repo TODAY. Prefer real paths/code from REPO DIGEST. Do not invent current file contents.
- If no current code exists, use one stub: path "—", code "// Nothing like this showed up in the repo yet", why explaining the gap.
- proposedSnippets / currentSnippets: array of OBJECTS only (path + code). Never put raw code lines as separate array elements. Max 2 objects each.
- Keep proposed code short and realistic for this stack.
- agentPrompt must be actionable for an AI coding agent.
- No markdown fences inside code strings.`;

/** LLM often dumps code lines as bare strings — fold those into objects. */
function coerceSnippetList(raw: unknown): unknown[] {
  if (!Array.isArray(raw)) {
    if (raw && typeof raw === "object") return [raw];
    if (typeof raw === "string" && raw.trim()) {
      return [{ path: "suggested-fix.ts", code: raw.trim() }];
    }
    return [];
  }

  const out: Array<Record<string, unknown>> = [];
  for (const item of raw) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const row = item as Record<string, unknown>;
      const path =
        typeof row.path === "string" && row.path.trim()
          ? row.path.trim()
          : "suggested-fix.ts";
      let code =
        typeof row.code === "string"
          ? row.code
          : typeof row.snippet === "string"
            ? row.snippet
            : typeof row.content === "string"
              ? row.content
              : "";
      if (Array.isArray(row.code)) {
        code = row.code
          .map((line) => (typeof line === "string" ? line : ""))
          .filter(Boolean)
          .join("\n");
      }
      if (!code.trim()) continue;
      out.push({
        path,
        language:
          typeof row.language === "string" ? row.language : undefined,
        code: String(code).slice(0, 4000),
        why: typeof row.why === "string" ? row.why.slice(0, 280) : undefined,
      });
      continue;
    }
    if (typeof item === "string" && item.trim()) {
      const last = out[out.length - 1];
      if (last && typeof last.code === "string") {
        last.code = `${last.code}\n${item}`.slice(0, 4000);
      } else {
        out.push({ path: "suggested-fix.ts", code: item.trim().slice(0, 4000) });
      }
    }
  }
  return out.slice(0, 3);
}

function coercePicture(raw: unknown, label: string): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      caption: `This check looks for: ${label}`.slice(0, 220),
      rows: [
        { left: "missing behavior", right: "check fails", tone: "bad" },
        { left: "behavior present", right: "check passes", tone: "good" },
      ],
    };
  }
  const pic = raw as Record<string, unknown>;
  const rowsRaw = Array.isArray(pic.rows) ? pic.rows : [];
  const rows = rowsRaw
    .map((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) return null;
      const r = row as Record<string, unknown>;
      const left = typeof r.left === "string" ? r.left.trim().slice(0, 80) : "";
      const right =
        typeof r.right === "string" ? r.right.trim().slice(0, 60) : "";
      const tone =
        r.tone === "good" || r.tone === "bad" || r.tone === "neutral"
          ? r.tone
          : "neutral";
      if (!left || !right) return null;
      return { left, right, tone };
    })
    .filter(Boolean)
    .slice(0, 3);
  return {
    caption:
      typeof pic.caption === "string" && pic.caption.trim().length >= 12
        ? pic.caption.trim().slice(0, 220)
        : `This check looks for: ${label}`.slice(0, 220),
    rows:
      rows.length > 0
        ? rows
        : [
            { left: "missing behavior", right: "check fails", tone: "bad" },
            { left: "behavior present", right: "check passes", tone: "good" },
          ],
  };
}

function coerceDetailRaw(raw: unknown, label: string): unknown {
  const base =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    ...base,
    explanation:
      typeof base.explanation === "string" ? base.explanation : "",
    whatsNeeded:
      typeof base.whatsNeeded === "string" ? base.whatsNeeded : "",
    agentPrompt:
      typeof base.agentPrompt === "string" ? base.agentPrompt : "",
    picture: coercePicture(base.picture, label),
    currentSnippets: coerceSnippetList(base.currentSnippets),
    proposedSnippets: coerceSnippetList(base.proposedSnippets),
  };
}

function normalizePicture(
  picture: z.infer<typeof PictureSchema>,
  label: string,
): VibeKnowCheckPicture {
  const rows = picture.rows
    .map((r) => ({
      left: r.left.trim(),
      right: r.right.trim(),
      tone: r.tone,
    }))
    .filter((r) => r.left && r.right)
    .slice(0, 3);
  if (rows.length) {
    return {
      caption: picture.caption.trim(),
      rows,
    };
  }
  return {
    caption: `This check looks for: ${label}`,
    rows: [
      { left: "missing behavior", right: "check fails", tone: "bad" },
      { left: "behavior present", right: "check passes", tone: "good" },
    ],
  };
}

function normalizeSnippets(rows: unknown): VibeKnowCheckSnippet[] {
  return coerceSnippetList(rows)
    .map((item) => SnippetSchema.safeParse(item))
    .filter((r) => r.success)
    .map((r) => ({
      path: r.data.path.trim(),
      language: r.data.language?.trim() || undefined,
      code: r.data.code.replace(/\r\n/g, "\n").trim(),
      why: r.data.why?.trim() || undefined,
    }))
    .filter((s) => s.path && s.code)
    .slice(0, 3);
}

export async function explainFeatureCheck(input: {
  feature: string;
  check: { id: string; label: string; status: VibeKnowCheckStatus; note: string };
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

  const fetched = await fetchRepoSourceFiles({
    fullName: parsed.fullName,
    ref: parsed.ref,
    maxFiles: 120,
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
    temperature: 0.25,
    system: SYSTEM,
    user: [
      `App: ${input.answers.title} (${input.answers.appKind})`,
      `Summary: ${input.answers.summary}`,
      `Feature: ${feature}`,
      `Check: ${label}`,
      `Status: ${input.check.status}`,
      `Prior note: ${input.check.note}`,
      "",
      "REPO DIGEST:",
      digest,
    ].join("\n"),
  });

  const coerced = coerceDetailRaw(raw, label);
  const parsedDetail = DetailSchema.safeParse(coerced);
  if (!parsedDetail.success) {
    // Last resort: keep usable fields even if the model drifted hard.
    const loose = coerced as Record<string, unknown>;
    const explanation =
      typeof loose.explanation === "string" && loose.explanation.trim().length >= 20
        ? loose.explanation.trim().slice(0, 1400)
        : `This check asks: ${label}. ${input.check.note || "We couldn't fully explain it from the repo this time."}`;
    const agentPrompt =
      typeof loose.agentPrompt === "string" &&
      loose.agentPrompt.trim().length >= 40
        ? loose.agentPrompt.trim().slice(0, 2500)
        : `For feature "${feature}", implement: ${label}. Match the existing stack and make the check pass.`;
    const needsWork =
      input.check.status === "fail" || input.check.status === "partial";
    return {
      checkId: input.check.id,
      label,
      status: input.check.status,
      explanation,
      whatsNeeded: needsWork
        ? typeof loose.whatsNeeded === "string" && loose.whatsNeeded.trim()
          ? loose.whatsNeeded.trim().slice(0, 900)
          : "Something important is still missing for this check — see the explanation."
        : undefined,
      picture: normalizePicture(
        coercePicture(loose.picture, label) as z.infer<typeof PictureSchema>,
        label,
      ),
      agentPrompt,
      currentSnippets: normalizeSnippets(loose.currentSnippets),
      proposedSnippets: normalizeSnippets(loose.proposedSnippets),
    };
  }

  const detail = parsedDetail.data;
  const needsWork =
    input.check.status === "fail" || input.check.status === "partial";

  return {
    checkId: input.check.id,
    label,
    status: input.check.status,
    explanation: detail.explanation.trim(),
    whatsNeeded: needsWork
      ? detail.whatsNeeded?.trim() ||
        "Something important is still missing for this check — see the explanation."
      : detail.whatsNeeded?.trim() || undefined,
    picture: normalizePicture(detail.picture, label),
    agentPrompt: detail.agentPrompt.trim(),
    currentSnippets: normalizeSnippets(detail.currentSnippets),
    proposedSnippets: normalizeSnippets(detail.proposedSnippets),
  };
}
