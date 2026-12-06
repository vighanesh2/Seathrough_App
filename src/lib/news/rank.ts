import { credibilityOf } from "@/lib/news/credibility";
import { isLocalPublisher } from "@/lib/news/countries";
import { jaccard, normalizeTitle, tokenize } from "@/lib/news/text";
import type { NewsArticle, NewsIntent, RankedArticle } from "@/lib/news/types";

/**
 * Step 4 — merge duplicates, drop what shouldn't be used, and score what's
 * left on relevance, credibility, recency and (when the ask names a place)
 * whether the outlet is local to it.
 */

/** Minimum articles inside the window before it is widened. */
const MIN_FRESH = 3;
const WIDEN_FACTOR = 3;
const MAX_WINDOW_HOURS = 336;

const WEIGHTS = { relevance: 0.4, credibility: 0.25, recency: 0.25, local: 0.1 } as const;

/** Relevance needed to keep an article: its headline or snippet must cover half the ask's keywords. */
const RELEVANCE_FLOOR = 0.5;

/** Two headlines this similar are the same article carried by different providers. */
const DUPLICATE_SIMILARITY = 0.85;

function urlKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname.replace(/\/+$/, "")}${u.search}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

/** Prefer the copy that names its time, has a snippet, and links to the publisher. */
function betterCopy(a: NewsArticle, b: NewsArticle): NewsArticle {
  const quality = (x: NewsArticle) =>
    (x.publishedAt ? 2 : 0) + (x.excerpt ? 2 : 0) + (x.url.includes("news.google.com") ? 0 : 1);
  return quality(b) > quality(a) ? b : a;
}

function mergeCopies(keep: NewsArticle, other: NewsArticle): NewsArticle {
  return {
    ...keep,
    publishedAt: keep.publishedAt ?? other.publishedAt,
    excerpt: keep.excerpt || other.excerpt,
    country: keep.country ?? other.country,
    domain: keep.domain || other.domain,
    providers: [...new Set([...keep.providers, ...other.providers])],
  };
}

/** Collapse repeats of one article (same URL, or near-identical headline from the same outlet). */
export function dedupeArticles(articles: NewsArticle[]): NewsArticle[] {
  const kept: NewsArticle[] = [];
  const byUrl = new Map<string, number>();
  const byTitle = new Map<string, number>();
  const tokenSets: Array<Set<string>> = [];

  const absorb = (index: number, article: NewsArticle) => {
    const winner = betterCopy(kept[index]!, article);
    const loser = winner === kept[index] ? article : kept[index]!;
    kept[index] = mergeCopies(winner, loser);
  };

  for (const article of articles) {
    const uKey = urlKey(article.url);
    const tKey = `${article.domain}|${normalizeTitle(article.title)}`;
    const hitUrl = byUrl.get(uKey);
    if (hitUrl !== undefined) {
      absorb(hitUrl, article);
      continue;
    }
    const hitTitle = byTitle.get(tKey);
    if (hitTitle !== undefined) {
      absorb(hitTitle, article);
      continue;
    }
    const tokens = new Set(tokenize(article.title));
    // Same outlet + near-identical headline = same article (e.g. Google redirect vs direct link).
    let similar = -1;
    for (let i = 0; i < kept.length; i += 1) {
      if (kept[i]!.domain === article.domain && jaccard(tokenSets[i]!, tokens) >= DUPLICATE_SIMILARITY) {
        similar = i;
        break;
      }
    }
    if (similar >= 0) {
      absorb(similar, article);
      continue;
    }
    byUrl.set(uKey, kept.length);
    byTitle.set(tKey, kept.length);
    tokenSets.push(tokens);
    kept.push(article);
  }
  return kept;
}

/**
 * Not usable as reporting: section fronts and homepages ("Breaking News, World
 * News and Video from Al Jazeera" matches any query and says nothing specific)
 * and opinion pieces.
 */
export function looksLikeSectionPage(article: NewsArticle): boolean {
  try {
    const path = new URL(article.url).pathname.replace(/\/+$/, "");
    if (path === "" && !article.url.includes("news.google.com")) return true;
  } catch {
    return true;
  }
  const t = article.title.trim();
  // Opinion and editorials argue a view; they are not reports of what happened.
  if (/^(?:opinion|editorial|op-ed|commentary|letters?|guest essay|analysis opinion)\s*[|:–—-]/i.test(t)) return true;
  return (
    /^(?:breaking news|latest news|top stories|world news|news headlines)\b/i.test(t) &&
    /\bvideos?\b|\bheadlines\b|\bfrom\b|\band more\b/i.test(t) &&
    !t.includes(":")
  );
}

/** 0..1: how much of the ask's keywords the article covers (headline counts double). */
export function relevanceOf(article: NewsArticle, keywords: string[]): number {
  if (!keywords.length) return 0.5;
  const title = new Set(tokenize(article.title));
  const body = new Set(tokenize(article.excerpt));
  let score = 0;
  for (const k of keywords) {
    if (title.has(k)) score += 1;
    else if (body.has(k)) score += 0.5;
  }
  return Math.min(1, score / keywords.length);
}

function ageHoursOf(article: NewsArticle, now: number): number | null {
  if (!article.publishedAt) return null;
  const ms = Date.parse(article.publishedAt);
  if (!Number.isFinite(ms)) return null;
  // A timestamp slightly in the future is clock skew, not "tomorrow's news".
  return Math.max(0, (now - ms) / 3_600_000);
}

export function recencyOf(ageHours: number | null, windowHours: number): number {
  if (ageHours === null) return 0.3; // can't confirm it is fresh
  const halfLife = Math.min(48, Math.max(3, windowHours / 2));
  return Math.pow(0.5, ageHours / halfLife);
}

export type RankResult = {
  articles: RankedArticle[];
  windowHours: number;
  widened: boolean;
};

export function rankArticles(
  raw: NewsArticle[],
  intent: NewsIntent,
  now = Date.now(),
): RankResult {
  const merged = dedupeArticles(raw);

  // A section feed's headlines won't repeat the section word, so don't keyword-filter it.
  const topicWords = intent.section ? [] : intent.keywords;

  const scored = (windowHours: number): RankedArticle[] => {
    const out: RankedArticle[] = [];
    for (const article of merged) {
      const credibility = credibilityOf(article.domain);
      if (credibility === 0 || looksLikeSectionPage(article)) continue;
      const relevance = relevanceOf(article, topicWords);
      if (topicWords.length && relevance < RELEVANCE_FLOOR) continue;
      const ageHours = ageHoursOf(article, now);
      if (ageHours !== null && ageHours > windowHours) continue;
      const recency = recencyOf(ageHours, windowHours);
      const local = intent.country
        ? isLocalPublisher(intent.country, article.country, article.domain)
          ? 1
          : 0
        : 0.5;
      const score =
        WEIGHTS.relevance * relevance +
        WEIGHTS.credibility * credibility +
        WEIGHTS.recency * recency +
        WEIGHTS.local * local;
      out.push({ ...article, relevance, credibility, recency, local, score, ageHours });
    }
    return out.sort((a, b) => b.score - a.score);
  };

  let windowHours = intent.timeframeHours;
  let ranked = scored(windowHours);
  let widened = false;
  // Too little coverage inside the window: widen once rather than teach from nothing.
  if (ranked.filter((a) => a.ageHours !== null).length < MIN_FRESH && windowHours < MAX_WINDOW_HOURS) {
    const wider = Math.min(MAX_WINDOW_HOURS, windowHours * WIDEN_FACTOR);
    const retry = scored(wider);
    if (retry.length > ranked.length) {
      ranked = retry;
      windowHours = wider;
      widened = true;
    }
  }
  return { articles: ranked, windowHours, widened };
}
