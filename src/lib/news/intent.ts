import { findCountry, getCountry } from "@/lib/news/countries";
import { sectionFor } from "@/lib/news/sections";
import { tokenize } from "@/lib/news/text";
import type { NewsIntent } from "@/lib/news/types";

/**
 * Step 2 — detect what the student is asking: topic, place and timeframe.
 *
 * Rules always run (instant, offline). A small model call can then refine the
 * result; if it is slow, down or returns nonsense the rules' answer is used.
 */

const MODEL_TIMEOUT_MS = 3_000;
const DEFAULT_HOURS = 72;
const MAX_HOURS = 168;

/** Words that carry the *kind* of ask rather than the topic itself. */
const FILLER = new Set([
  "what", "whats", "what's", "happened", "happening", "happen", "happens", "going", "goes",
  "on", "tell", "me", "about", "today", "todays", "today's", "now", "right", "latest",
  "news", "update", "updates", "breaking", "please", "the", "a", "an", "is", "are", "was",
  "did", "do", "does", "to", "of", "in", "for", "yesterday", "week", "this", "past", "last",
  "hour", "hours", "tonight", "morning", "evening", "so", "far", "how", "why", "can", "you",
  "explain", "give", "show", "i", "want", "know", "need", "learn", "teach", "understand",
  "with", "just", "recent", "recently", "current", "currently", "any", "there", "happenings",
  "headlines", "report", "reports", "story", "stories", "cover", "coverage", "lately",
]);

type TimeframeRule = { re: RegExp; hours: number; latest?: boolean };

const TIMEFRAME_RULES: TimeframeRule[] = [
  { re: /\b(?:right now|just now|breaking|live|this minute|as we speak)\b/i, hours: 3, latest: true },
  { re: /\bthis (?:morning|afternoon|evening)\b|\btonight\b/i, hours: 12 },
  { re: /\byesterday\b/i, hours: 48 },
  { re: /\btoday(?:'s)?\b|\bso far today\b|\bthis (?:session|day)\b/i, hours: 24 },
  { re: /\b(?:this|past|last) week\b|\bweek\b/i, hours: 168 },
  { re: /\b(?:this|past|last) month\b/i, hours: 168 },
];

function explicitHours(text: string): { hours: number; latest: boolean } | null {
  const n = text.match(/\b(?:last|past|previous)\s+(\d{1,3})\s*(hours?|hrs?|h|days?|d)\b/i);
  if (n) {
    const value = Number(n[1]);
    const unit = n[2]!.toLowerCase();
    const hours = unit.startsWith("d") ? value * 24 : value;
    return { hours: Math.min(MAX_HOURS, Math.max(1, hours)), latest: hours <= 6 };
  }
  for (const rule of TIMEFRAME_RULES) {
    if (rule.re.test(text)) return { hours: rule.hours, latest: rule.latest ?? false };
  }
  return null;
}

/** Strip the "what happened today with …" scaffolding, keeping topic words and their casing. */
export function extractQuery(question: string): string {
  const kept = question
    // "tell us what happened": a pronoun, not the country (a bare "US inflation" keeps its "US").
    .replace(/\b(tell|show|give|let)\s+us\b/gi, "$1")
    .replace(/[?!"“”]/g, " ")
    .split(/\s+/)
    .map((word) => word.replace(/^[,.;:]+|[,.;:]+$/g, ""))
    .filter((word) => word && !FILLER.has(word.toLowerCase()));
  return kept.join(" ").slice(0, 120).trim();
}

/** Rules-only intent. Always succeeds. */
export function detectNewsIntentByRules(question: string): NewsIntent {
  const text = question.trim().slice(0, 400);
  const time = explicitHours(text);
  const query = extractQuery(text);
  return {
    question: text,
    query,
    keywords: tokenize(query),
    section: sectionFor(query),
    country: findCountry(text)?.code ?? null,
    timeframeHours: time?.hours ?? DEFAULT_HOURS,
    wantsLatest: time?.latest ?? false,
    via: "rules",
  };
}

type ModelPlan = {
  query?: unknown;
  country?: unknown;
  timeframeHours?: unknown;
  wantsLatest?: unknown;
};

/** Merge a model plan into the rules' intent, accepting only values that validate. */
export function mergeModelPlan(base: NewsIntent, plan: ModelPlan): NewsIntent {
  const next: NewsIntent = { ...base };
  let used = false;

  if (typeof plan.query === "string") {
    // Models often keep "today" / "news" despite being told not to; those words
    // would then count as keywords every headline must match.
    const q = extractQuery(plan.query.replace(/[\r\n]+/g, " "));
    // An empty model query on a topical question is a miss, not "general news".
    if (q && tokenize(q).length > 0) {
      next.query = q;
      next.keywords = tokenize(q);
      next.section = sectionFor(q);
      used = true;
    }
  }

  if (typeof plan.country === "string" && /^[A-Za-z]{2}$/.test(plan.country.trim())) {
    const info = getCountry(plan.country.trim());
    if (info) {
      next.country = info.code;
      used = true;
    }
  }

  // A time phrase in the question is deterministic; only fill the gap when there is none.
  const stated = explicitHours(base.question);
  if (!stated && typeof plan.timeframeHours === "number" && Number.isFinite(plan.timeframeHours)) {
    next.timeframeHours = Math.min(MAX_HOURS, Math.max(1, Math.round(plan.timeframeHours)));
    used = true;
  }
  if (!stated && typeof plan.wantsLatest === "boolean") next.wantsLatest = plan.wantsLatest;

  next.via = used ? "model" : "rules";
  return next;
}

const MODEL_SYSTEM = `You turn a student's news question into a search plan.
Return JSON only:
{
  "query": string — the 1-6 words a news search engine needs. Keep names, tickers, places and events. Drop filler like "what happened", "today", "latest", "news".
  "country": string|null — ISO 3166-1 alpha-2 code of the country the story is about or the reader wants local coverage from; null for global topics.
  "timeframeHours": integer 1-168 — "right now"/"breaking" 3, "today" 24, "yesterday" 48, "this week" 168, nothing stated 72.
  "wantsLatest": boolean — true only for "right now", "breaking", "just happened"
}
If the question names no topic at all (for example "what happened today"), use "" for query.`;

export type PlanRefiner = (system: string, user: string) => Promise<unknown>;

/**
 * Rules first, then a bounded model refinement. `refine` is injected so this
 * module stays free of the tutor's LLM client (and testable offline).
 */
export async function detectNewsIntent(
  question: string,
  refine?: PlanRefiner,
): Promise<NewsIntent> {
  const base = detectNewsIntentByRules(question);
  if (!refine || !base.question) return base;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const plan = await Promise.race([
      refine(MODEL_SYSTEM, base.question),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("intent timeout")), MODEL_TIMEOUT_MS);
      }),
    ]);
    if (plan && typeof plan === "object") return mergeModelPlan(base, plan as ModelPlan);
  } catch (error) {
    console.warn(
      "[news] intent model unavailable; using rules",
      error instanceof Error ? error.message : "failed",
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
  return base;
}
