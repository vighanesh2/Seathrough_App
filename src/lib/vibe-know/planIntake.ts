import { z } from "zod";
import { parseGithubRepoInput } from "@/lib/data-flow/parseRepoUrl";
import type { RepoSourceFile } from "@/lib/data-flow/repoFiles";
import { completeJson } from "@/lib/voice-tutor/brain";
import type {
  VibeKnowAppKind,
  VibeKnowIntakeDraft,
} from "@/lib/vibe-know/intakeTypes";
import { getCachedRepoSourceFiles } from "@/lib/vibe-know/repoDigestCache";

const DraftSchema = z.object({
  title: z.string().min(2).max(80),
  appKind: z.enum(["web", "mobile", "desktop", "api", "other"]),
  summary: z.string().min(20).max(600),
  features: z.array(z.string().min(2).max(120)).min(3).max(16),
});

const PRIORITY_FILE =
  /(^|\/)(readme(\.[a-z]+)?|package\.json|app\.json|pubspec\.yaml|composer\.json|pyproject\.toml|go\.mod|cargo\.toml|androidmanifest\.xml|info\.plist)$/i;

const SYSTEM = `You are product analyst for vibe-coded apps.
Read the REPO DIGEST and describe what the product is for — not the tech stack.

Return JSON only:
{
  "title": "short product name or category (e.g. Mobile banking app)",
  "appKind": "web|mobile|desktop|api|other",
  "summary": "2-4 plain sentences: who it's for and what users can do. No jargon. No file paths.",
  "features": ["user-facing capability", "..."]
}

Rules:
- Infer from README + routes/screens/tables when present.
- Features are product features (Sign in, Transfer money), not libraries (React, Stripe SDK).
- 5 to 10 features when the digest supports it; never invent payments/auth/chat if nothing suggests them.
- title should sound like a product label, not a GitHub repo slug.
- summary is what the app is intended for.`;

function pickDigestFiles(files: RepoSourceFile[]): RepoSourceFile[] {
  const priority = files.filter((f) => PRIORITY_FILE.test(f.path));
  const rest = files
    .filter((f) => !PRIORITY_FILE.test(f.path))
    .sort((a, b) => a.path.localeCompare(b.path));
  const picked: RepoSourceFile[] = [];
  const seen = new Set<string>();
  for (const f of [...priority, ...rest]) {
    if (seen.has(f.path)) continue;
    seen.add(f.path);
    picked.push(f);
    if (picked.length >= 28) break;
  }
  return picked;
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1)}…`;
}

/** Compact repo text for the intake model (token-bounded). */
export function formatIntakeDigest(input: {
  fullName: string;
  ref: string;
  files: RepoSourceFile[];
}): string {
  const paths = input.files
    .map((f) => f.path)
    .sort()
    .slice(0, 80);
  const bodies = pickDigestFiles(input.files).map((f) => {
    const max =
      /readme/i.test(f.path) || /package\.json$/i.test(f.path) ? 2_800 : 900;
    return `--- ${f.path} ---\n${clip(f.content, max)}`;
  });
  return [
    `Repository: ${input.fullName}`,
    `Default ref: ${input.ref}`,
    "",
    "Paths (sample):",
    paths.map((p) => `- ${p}`).join("\n"),
    "",
    "Key file excerpts:",
    ...bodies,
  ].join("\n");
}

function coerceDraft(
  raw: z.infer<typeof DraftSchema>,
  fullName: string,
  ref: string,
): VibeKnowIntakeDraft {
  const features = raw.features
    .map((f) => f.replace(/^[-*•\d.)\s]+/, "").trim())
    .filter(Boolean)
    .slice(0, 12);
  const appKind = raw.appKind as VibeKnowAppKind;
  return {
    fullName,
    ref,
    title: raw.title.trim().replace(/\s+/g, " ").slice(0, 80),
    appKind,
    summary: raw.summary.trim().replace(/\s+/g, " ").slice(0, 600),
    features: features.length
      ? features
      : ["Browse the main experience", "Sign in", "Save user data"],
  };
}

/** Fetch a public repo and draft product intake fields with the LLM. */
export async function planVibeKnowIntake(input: {
  repoUrl: string;
}): Promise<VibeKnowIntakeDraft> {
  const parsed = parseGithubRepoInput(input.repoUrl);
  if (!parsed) {
    throw new Error("Paste a public GitHub URL or owner/repo.");
  }

  const fetched = await getCachedRepoSourceFiles({
    fullName: parsed.fullName,
    ref: parsed.ref,
    maxFiles: 90,
  });

  if (fetched.private) {
    throw new Error(
      "That repository looks private. This tool works on public repos.",
    );
  }
  if (!fetched.files.length) {
    throw new Error("Couldn't download source files from that repo.");
  }

  const digest = formatIntakeDigest({
    fullName: fetched.fullName,
    ref: fetched.ref,
    files: fetched.files,
  });

  const raw = await completeJson({
    system: SYSTEM,
    user: `REPO DIGEST:\n${digest}`,
    temperature: 0.25,
  });
  const draft = DraftSchema.parse(raw);
  return coerceDraft(draft, fetched.fullName, fetched.ref);
}
