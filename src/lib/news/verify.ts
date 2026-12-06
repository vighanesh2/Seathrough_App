import { jaccard, overlap, registrableDomain, tokenize } from "@/lib/news/text";
import type { NewsStory, RankedArticle, VerificationLevel } from "@/lib/news/types";

/**
 * Step 5 — cross-verify. Group articles that report the same event, then judge
 * each event by how many independent outlets carry it, and flag when outlets
 * disagree on a figure. This does not prove a claim true; it tells the tutor
 * how much weight to put on it and what to say ("reported by X" vs "confirmed
 * by several outlets").
 */

/**
 * Same-event test on headline words. Words from the ask itself ("nvidia") are
 * ignored — every headline has them, so they say nothing about whether two
 * headlines are the same event — and words are compared by their first five
 * letters so "senate"/"senators" and "grilled"/"grilling" match.
 *
 * Deliberately conservative: missing a match only makes the tutor say "X
 * reports…" instead of "confirmed", while a false match would overstate how
 * well-confirmed a claim is.
 */
const MIN_SHARED = 2;
const SAME_STORY_JACCARD = 0.34;
/** Three or more shared event words is enough on a lower Jaccard (long headlines). */
const STRONG_SHARED = 3;
const STRONG_JACCARD = 0.22;
/** Or one short headline almost fully contained in another. */
const SAME_STORY_OVERLAP = 0.75;
const MIN_OVERLAP_TOKENS = 4;

function stem5(token: string): string {
  return token.length > 5 && !/\d/.test(token) ? token.slice(0, 5) : token;
}

function eventTokens(title: string, ignore: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const t of tokenize(title)) {
    const key = stem5(t);
    if (!ignore.has(key)) out.add(key);
  }
  return out;
}

function sameStory(a: Set<string>, b: Set<string>): boolean {
  let shared = 0;
  for (const t of a) if (b.has(t)) shared += 1;
  if (shared < MIN_SHARED) return false;
  const j = jaccard(a, b);
  return (
    j >= SAME_STORY_JACCARD ||
    (shared >= STRONG_SHARED && j >= STRONG_JACCARD) ||
    (Math.min(a.size, b.size) >= MIN_OVERLAP_TOKENS && overlap(a, b) >= SAME_STORY_OVERLAP)
  );
}

export function levelFor(outletCount: number): VerificationLevel {
  if (outletCount >= 3) return "confirmed";
  if (outletCount === 2) return "corroborated";
  return "single-source";
}

/** Outlets by registrable domain, so "edition.cnn.com" and "cnn.com" count once. */
function outletKey(article: RankedArticle): string {
  return registrableDomain(article.domain) || article.publisher.toLowerCase();
}

function percentFigures(article: RankedArticle): number[] {
  const text = `${article.title} ${article.excerpt}`;
  const out: number[] = [];
  for (const m of text.matchAll(/(\d{1,3}(?:\.\d{1,2})?)\s?%/g)) {
    const value = Number(m[1]);
    if (Number.isFinite(value)) out.push(value);
  }
  return out;
}

/**
 * Outlets quoting clearly different percentages for one event — common for
 * market moves (intraday vs close) — get a note so the tutor says "about" and
 * names the spread instead of picking one.
 */
export function figureNoteFor(articles: RankedArticle[]): string {
  const byOutlet = new Map<string, { publisher: string; values: number[] }>();
  for (const a of articles) {
    const values = percentFigures(a);
    if (!values.length) continue;
    const key = outletKey(a);
    const entry = byOutlet.get(key) ?? { publisher: a.publisher, values: [] };
    entry.values.push(...values);
    byOutlet.set(key, entry);
  }
  if (byOutlet.size < 2) return "";
  const all = [...byOutlet.values()].flatMap((o) => o.values);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  // Ignore rounding noise; a spread under 0.2 points is the same number.
  if (hi - lo < 0.2) return "";
  const parts = [...byOutlet.values()]
    .slice(0, 4)
    .map((o) => `${o.publisher} ${[...new Set(o.values)].slice(0, 2).map((v) => `${v}%`).join("/")}`);
  return `Outlets quote different percentages (${parts.join("; ")}). Say "about" and give the range; do not pick one.`;
}

/**
 * Group ranked articles into stories, best story first. `ignoreWords` are the
 * ask's own keywords, left out of the same-event comparison.
 */
export function buildStories(ranked: RankedArticle[], ignoreWords: string[] = []): NewsStory[] {
  const ignore = new Set(ignoreWords.map((w) => stem5(w.toLowerCase())));
  type Cluster = { memberTokens: Array<Set<string>>; articles: RankedArticle[] };
  const clusters: Cluster[] = [];

  // `ranked` is score-sorted, so each cluster's first member is its best article.
  // Compare against individual members, not a growing union, so unrelated
  // stories can't chain together through shared common words.
  for (const article of ranked) {
    const tokens = eventTokens(article.title, ignore);
    const home = clusters.find((c) => c.memberTokens.some((m) => sameStory(m, tokens)));
    if (home) {
      home.articles.push(article);
      home.memberTokens.push(tokens);
    } else {
      clusters.push({ memberTokens: [tokens], articles: [article] });
    }
  }

  const stories: NewsStory[] = clusters.map((c, i) => {
    const seen = new Set<string>();
    const outlets: string[] = [];
    for (const a of c.articles) {
      const key = outletKey(a);
      if (seen.has(key)) continue;
      seen.add(key);
      outlets.push(a.publisher);
    }
    const dated = c.articles
      .map((a) => a.publishedAt)
      .filter((d): d is string => Boolean(d))
      .sort();
    const best = c.articles[0]!;
    // Corroboration lifts a story, capped so a flood of weak copies can't bury a strong single report.
    const bonus = Math.min(0.15, 0.05 * (outlets.length - 1));
    return {
      id: i + 1,
      headline: best.title,
      articles: c.articles,
      outlets,
      level: levelFor(outlets.length),
      latestAt: dated.length ? dated[dated.length - 1]! : null,
      score: best.score + bonus,
      figureNote: figureNoteFor(c.articles),
    };
  });

  stories.sort((a, b) => b.score - a.score);
  stories.forEach((s, i) => {
    s.id = i + 1;
  });
  return stories;
}
