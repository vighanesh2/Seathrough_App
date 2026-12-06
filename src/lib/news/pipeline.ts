import { DIGEST_MAX_CHARS, enrichArticles } from "@/lib/news/articleText";
import { detectNewsIntent, type PlanRefiner } from "@/lib/news/intent";
import { googleNewsProvider } from "@/lib/news/providers/googleNews";
import { rankArticles } from "@/lib/news/rank";
import { ageLabel } from "@/lib/news/text";
import {
  NewsProviderError,
  type NewsArticle,
  type NewsEvidence,
  type NewsProvider,
  type NewsStory,
  type ProviderReport,
} from "@/lib/news/types";
import { buildStories } from "@/lib/news/verify";

/**
 * The news workflow, end to end:
 *   1. question          (caller)
 *   2. detect intent     detectNewsIntent
 *   3. search live       Google News RSS: top stories, keyword search, or topic section
 *   4. filter and rank   rankArticles
 *   5. cross-verify      buildStories
 *      read the articles  enrichArticles: follow each kept link to the publisher's own text
 *   6. LLM answer (RAG)  the lesson prompt gets formatNewsNotes(...) (see voice-tutor/research.ts)
 *   7. return            summary + timestamps + sources (newsEvidenceSources)
 */

export const NEWS_PROVIDERS: NewsProvider[] = [googleNewsProvider];

const PROVIDER_TIMEOUT_MS = 6_000;
const MAX_STORIES = 5;
const MAX_ARTICLES = 8;
const PER_STORY = 2;
/** Candidates read per story and overall; blocked pages are dropped afterwards. */
const READ_PER_STORY = 3;
const READ_MAX_ARTICLES = 12;
/**
 * Article text sent to the lesson model, in characters. The model sits behind a
 * per-minute token limit, so the text is budgeted: the first article of each
 * story gets the most room, later ones less, and the total is capped.
 */
const NOTES_TEXT_BUDGET = 8_000;
const FIRST_ARTICLE_CHARS = 1_600;
const LATER_ARTICLE_CHARS = 500;
const SOURCE_LABEL = "Google News";

async function llmRefiner(system: string, user: string): Promise<unknown> {
  // Imported lazily: the tutor's LLM client imports the research module that imports this one.
  const { completeJson } = await import("@/lib/voice-tutor/brain");
  return completeJson({ system, user, temperature: 0 });
}

async function runProvider(
  provider: NewsProvider,
  intent: NewsEvidence["intent"],
  signal: AbortSignal | undefined,
): Promise<{ report: ProviderReport; articles: NewsArticle[] }> {
  const started = Date.now();
  const skipped = provider.unavailable(intent);
  if (skipped) {
    return { report: { id: provider.id, count: 0, ms: 0, note: `skipped: ${skipped}` }, articles: [] };
  }

  const timeout = AbortSignal.timeout(PROVIDER_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const articles = await provider.search(intent, combined);
    return { report: { id: provider.id, count: articles.length, ms: Date.now() - started }, articles };
  } catch (error) {
    let note = "failed";
    if (error instanceof NewsProviderError) {
      note = error.message;
    } else if (signal?.aborted) {
      note = "cancelled";
    } else if (timeout.aborted) {
      note = "timed out";
    } else if (error instanceof Error) {
      note = error.name === "TimeoutError" || error.name === "AbortError" ? "timed out" : "network error";
    }
    return { report: { id: provider.id, count: 0, ms: Date.now() - started, note }, articles: [] };
  }
}

/** Keep the strongest stories, at most `perStory` articles each, `maxArticles` overall. */
function selectStories(stories: NewsStory[], perStory: number, maxArticles: number): NewsStory[] {
  const out: NewsStory[] = [];
  let used = 0;
  for (const story of stories) {
    if (out.length >= MAX_STORIES || used >= maxArticles) break;
    const room = Math.min(perStory, maxArticles - used);
    const articles = story.articles.slice(0, room);
    used += articles.length;
    out.push({ ...story, articles });
  }
  return out;
}

/**
 * After reading: within each story, articles with the outlet's own text come
 * first (a blocked or paywalled page keeps only its headline), then trim to the
 * final size. Stable, so ranking order still decides among equals.
 */
function keepReadable(stories: NewsStory[]): NewsStory[] {
  const out: NewsStory[] = [];
  let used = 0;
  for (const story of stories) {
    const room = Math.min(PER_STORY, MAX_ARTICLES - used);
    if (room <= 0) break;
    const ordered = [...story.articles].sort((a, b) => Number(Boolean(b.excerpt)) - Number(Boolean(a.excerpt)));
    const articles = ordered.slice(0, room);
    used += articles.length;
    out.push({ ...story, articles });
  }
  return out;
}

export type GatherOptions = {
  signal?: AbortSignal;
  /** Intent refiner. undefined = the tutor's LLM; null = rules only (tests). */
  refine?: PlanRefiner | null;
  now?: number;
  /** Override the provider list (tests). */
  providers?: NewsProvider[];
  /** Read the publishers' own text for the kept articles. Default true. */
  readArticles?: boolean;
};

/** Read the kept articles' own text (best effort) and put it back in story order. */
async function withArticleText(
  stories: NewsStory[],
  signal: AbortSignal | undefined,
): Promise<{ stories: NewsStory[]; withText: number }> {
  const flat = stories.flatMap((s) => s.articles);
  const { articles, withText } = await enrichArticles(flat, { signal });
  let at = 0;
  return {
    stories: stories.map((story) => ({ ...story, articles: story.articles.map(() => articles[at++]!) })),
    withText,
  };
}

/** Run steps 2–5. Never throws: when nothing is found, `articles` is empty. */
export async function gatherNews(question: string, options: GatherOptions = {}): Promise<NewsEvidence> {
  const now = options.now ?? Date.now();
  const refine = options.refine === undefined ? llmRefiner : options.refine;
  const intent = await detectNewsIntent(question, refine ?? undefined);

  const runs = await Promise.all(
    (options.providers ?? NEWS_PROVIDERS).map((p) => runProvider(p, intent, options.signal)),
  );
  const providers = runs.map((r) => r.report);

  const ranked = rankArticles(runs.flatMap((r) => r.articles), intent, now);
  const all = buildStories(ranked.articles, intent.keywords);
  let stories: NewsStory[];
  let withText = 0;
  if (options.readArticles === false) {
    stories = selectStories(all, PER_STORY, MAX_ARTICLES);
  } else {
    const read = await withArticleText(selectStories(all, READ_PER_STORY, READ_MAX_ARTICLES), options.signal);
    stories = keepReadable(read.stories);
    withText = stories.reduce((n, story) => n + story.articles.filter((a) => a.excerpt).length, 0);
  }

  const evidence: NewsEvidence = {
    intent,
    fetchedAt: new Date(now).toISOString(),
    stories,
    articles: stories.flatMap((s) => s.articles),
    providers,
    windowWidened: ranked.widened,
    windowHours: ranked.windowHours,
    articlesWithText: withText,
  };
  console.info(`[news] ${describeEvidence(evidence)}`);
  return evidence;
}

/** One-line summary for server logs and smoke output. No URLs. */
export function describeEvidence(ev: NewsEvidence): string {
  const per = ev.providers
    .map((p) => `${p.id}=${p.count}${p.note ? ` (${p.note})` : ""}`)
    .join(", ");
  return `q="${ev.intent.query}" country=${ev.intent.country ?? "-"} window=${ev.windowHours}h via=${ev.intent.via} → ${ev.stories.length} stories / ${ev.articles.length} articles (${ev.articlesWithText} with text) [${per}]`;
}

function windowLabel(hours: number): string {
  if (hours <= 1) return "the last hour";
  if (hours < 48) return `the last ${hours} hours`;
  return `the last ${Math.round(hours / 24)} days`;
}

const LEVEL_TEXT = {
  confirmed: "CONFIRMED — carried by",
  corroborated: "CORROBORATED — carried by",
  "single-source": "SINGLE SOURCE — only",
} as const;

/**
 * Step 6 input: the retrieved reporting as prompt-ready notes. Every story says
 * how many independent outlets carry it and how old the newest report is, so the
 * lesson can say "reported", "confirmed by several outlets" and "as of 2h ago".
 */
export function formatNewsNotes(ev: NewsEvidence): string {
  if (!ev.articles.length) return "";
  const header = [
    `Retrieved ${ev.fetchedAt} (UTC) from ${SOURCE_LABEL}.`,
    `Coverage window: ${windowLabel(ev.windowHours)}${
      ev.windowWidened ? " (widened — little coverage was found in the window you asked for, so say the latest reporting is older)" : ""
    }.`,
    "Each story below is labelled by how many independent outlets carry it. Times are when the outlet published.",
    "Lines starting with 'Text:' are the opening of the outlet's own article, with the real details (names, numbers, quotes, sequence). Articles without it are headline-only: do not add detail to those.",
  ];

  const now = Date.parse(ev.fetchedAt);
  let textLeft = NOTES_TEXT_BUDGET;
  const blocks = ev.stories.map((story) => {
    const newest = story.latestAt ? ageLabel(Math.max(0, (now - Date.parse(story.latestAt)) / 3_600_000)) : "time not reported";
    const lines = [
      `STORY ${story.id} — ${LEVEL_TEXT[story.level]} ${story.outlets.slice(0, 5).join(", ")}${story.outlets.length > 5 ? ` and ${story.outlets.length - 5} more` : ""}. Newest report: ${newest}.`,
    ];
    story.articles.forEach((a, index) => {
      const when = a.publishedAt ? `${ageLabel(a.ageHours)}, ${a.publishedAt.slice(0, 16)}Z` : "time not reported";
      lines.push(`- "${a.title}" (${a.publisher}, ${when})`);
      if (!a.excerpt || textLeft < MIN_TEXT_CHARS) return;
      const room = Math.min(index === 0 ? FIRST_ARTICLE_CHARS : LATER_ARTICLE_CHARS, DIGEST_MAX_CHARS, textLeft);
      const text = fitToSentence(a.excerpt, room);
      textLeft -= text.length;
      lines.push(`  Text: ${text}`);
    });
    if (story.figureNote) lines.push(`  Note: ${story.figureNote}`);
    return lines.join("\n");
  });

  return [...header, "", ...blocks].join("\n");
}

/** Smallest article text worth including. */
const MIN_TEXT_CHARS = 120;

/** `text` cut to at most `max` characters, at a sentence end when there is one. */
function fitToSentence(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > max * 0.5 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`;
}

/** Citation hovers show a short excerpt; the full digest is only for the model. */
function shortExcerpt(text: string, max = 300): string {
  return fitToSentence(text, max);
}

/** Step 7 output: the sources shown with the lesson, one per story first, with timestamps. */
export function newsEvidenceSources(ev: NewsEvidence, limit = 6): Array<{
  title: string;
  url: string;
  publisher: string;
  excerpt?: string;
  publishedAt?: string;
  imageUrl?: string;
}> {
  const firstPass = ev.stories.map((s) => s.articles[0]).filter((a): a is NonNullable<typeof a> => Boolean(a));
  const secondPass = ev.stories.map((s) => s.articles[1]).filter((a): a is NonNullable<typeof a> => Boolean(a));
  return [...firstPass, ...secondPass].slice(0, limit).map((a) => ({
    title: a.title,
    url: a.url,
    publisher: a.publisher,
    ...(a.excerpt ? { excerpt: shortExcerpt(a.excerpt) } : {}),
    ...(a.publishedAt ? { publishedAt: a.publishedAt } : {}),
    ...(a.imageUrl ? { imageUrl: a.imageUrl } : {}),
  }));
}
