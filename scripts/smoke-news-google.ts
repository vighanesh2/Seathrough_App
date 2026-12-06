/**
 * News pipeline smoke test (Google News RSS).
 *
 *   npm run smoke:news              offline: fixtures + stubbed fetch (no network)
 *   npm run smoke:news -- --live    also queries the real Google News feeds
 *
 * Live mode prints provider status and headlines only.
 */
import assert from "node:assert/strict";
import { detectNewsIntentByRules, extractQuery, mergeModelPlan } from "../src/lib/news/intent";
import {
  describeEvidence,
  formatNewsNotes,
  gatherNews,
  newsEvidenceSources,
} from "../src/lib/news/pipeline";
import { feedUrlsFor, parseGoogleNewsRss } from "../src/lib/news/providers/googleNews";
import { sectionFor } from "../src/lib/news/sections";
import { dedupeArticles, looksLikeSectionPage, rankArticles } from "../src/lib/news/rank";
import { ageLabel, registrableDomain } from "../src/lib/news/text";
import type { NewsArticle, NewsIntent, NewsProvider } from "../src/lib/news/types";
import { NewsProviderError } from "../src/lib/news/types";
import { buildStories, figureNoteFor, levelFor } from "../src/lib/news/verify";

const NOW = Date.parse("2026-12-04T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

function article(over: Partial<NewsArticle> & { title: string; domain: string }): NewsArticle {
  return {
    url: `https://${over.domain}/${over.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    publisher: over.domain,
    publishedAt: hoursAgo(1),
    excerpt: "",
    providers: ["google-news"],
    country: null,
    ...over,
  };
}

const intent = (query: string, extra: Partial<NewsIntent> = {}): NewsIntent => ({
  question: query,
  query,
  keywords: query.toLowerCase().split(/\s+/).filter(Boolean),
  section: sectionFor(query),
  country: null,
  timeframeHours: 24,
  wantsLatest: false,
  via: "rules",
  ...extra,
});

/** A Google News RSS document with one item per [headline, publisher, domain, pubDate]. */
function feed(...items: Array<[string, string, string, string]>): string {
  const entries = items
    .map(
      ([title, name, domain, pubDate]) =>
        `<item><title>${title} - ${name}</title><link>https://news.google.com/rss/articles/${encodeURIComponent(title)}</link><pubDate>${pubDate}</pubDate><source url="https://www.${domain}">${name}</source></item>`,
    )
    .join("");
  return `<?xml version="1.0"?><rss><channel><title>t</title>${entries}</channel></rss>`;
}

const NASDAQ_FEED = feed(
  ["Nasdaq falls 2% as chip stocks slide", "Reuters", "reuters.com", "Fri, 04 Dec 2026 10:00:00 GMT"],
  ["Nasdaq falls 2% as chip stocks slide lower", "CNBC", "cnbc.com", "Fri, 04 Dec 2026 09:30:00 GMT"],
  ["Nasdaq falls as chip stocks slide", "AP News", "apnews.com", "Fri, 04 Dec 2026 09:00:00 GMT"],
);

/** Stub the global fetch so the real provider code runs without the network. */
async function withFetch<T>(
  handler: (url: string, signal: AbortSignal) => Promise<Response> | Response,
  run: () => Promise<T>,
  seen: string[] = [],
): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push(url);
    return handler(url, init?.signal ?? new AbortController().signal);
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

const ok = (body: string) => new Response(body, { status: 200 });

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    console.error(`FAIL  ${name}`);
    throw error;
  }
}

async function offline() {
  console.log("Step 2 — intent");
  await check("topic, timeframe and no country from a plain question", () => {
    const i = detectNewsIntentByRules("What happened to the Nasdaq today?");
    assert.equal(i.query, "Nasdaq");
    assert.deepEqual(i.keywords, ["nasdaq"]);
    assert.equal(i.timeframeHours, 24);
    assert.equal(i.country, null);
  });
  await check("'right now' + country", () => {
    const i = detectNewsIntentByRules("latest news in India right now");
    assert.equal(i.country, "IN");
    assert.equal(i.timeframeHours, 3);
    assert.equal(i.wantsLatest, true);
    assert.equal(i.query, "India");
  });
  await check("pronoun 'us' is not the United States; 'US inflation' is", () => {
    assert.equal(detectNewsIntentByRules("tell us what's happening with Nvidia this week").country, null);
    assert.equal(extractQuery("tell us what's happening with Nvidia this week"), "Nvidia");
    const i = detectNewsIntentByRules("US inflation yesterday");
    assert.equal(i.country, "US");
    assert.equal(i.timeframeHours, 48);
    assert.equal(i.query, "US inflation");
  });
  await check("explicit window and general asks", () => {
    const i = detectNewsIntentByRules("Ukraine ceasefire in the last 6 hours");
    assert.equal(i.timeframeHours, 6);
    assert.equal(i.country, "UA");
    assert.equal(detectNewsIntentByRules("what happened today").query, "");
  });
  await check("empty / whitespace question does not throw", () => {
    const i = detectNewsIntentByRules("   ");
    assert.equal(i.query, "");
    assert.equal(i.timeframeHours, 72);
  });
  await check("model plan: valid values merge, junk is ignored, stated time wins", () => {
    const base = detectNewsIntentByRules("tesla earnings");
    const merged = mergeModelPlan(base, { query: "Tesla earnings", country: "us", timeframeHours: 9999, wantsLatest: true });
    assert.equal(merged.via, "model");
    assert.equal(merged.country, "US");
    assert.equal(merged.timeframeHours, 168); // clamped
    const junk = mergeModelPlan(base, { query: 42, country: "XYZ", timeframeHours: "soon" });
    assert.equal(junk.via, "rules");
    assert.equal(junk.country, null);
    const chatty = mergeModelPlan(detectNewsIntentByRules("nasdaq today"), { query: "Nasdaq today" });
    assert.equal(chatty.query, "Nasdaq"); // filler the model left in is stripped
    assert.deepEqual(chatty.keywords, ["nasdaq"]);
    const onlyFiller = mergeModelPlan(detectNewsIntentByRules("nasdaq today"), { query: "latest news" });
    assert.equal(onlyFiller.query, "nasdaq"); // a filler-only model query falls back to the rules
    const stated = mergeModelPlan(detectNewsIntentByRules("tesla earnings today"), { timeframeHours: 100 });
    assert.equal(stated.timeframeHours, 24); // "today" in the question is not overridden
  });

  console.log("Step 3 — Google News feeds");
  const rss = `<?xml version="1.0"?><rss><channel><title>x</title>
    <item><title>Anthropic to join Nasdaq-100 Index &amp; more - CNBC</title><link>https://news.google.com/rss/articles/AAA?oc=5</link><pubDate>Fri, 04 Dec 2026 02:09:51 GMT</pubDate><description>&lt;a href="x"&gt;t&lt;/a&gt;</description><source url="https://www.cnbc.com">CNBC</source></item>
    <item><title><![CDATA[Stocks slide as yields climb - Reuters]]></title><link>https://news.google.com/rss/articles/BBB</link><pubDate>not a date</pubDate><source url="https://www.reuters.com">Reuters</source></item>
    <item><title></title><link>https://news.google.com/rss/articles/CCC</link></item>
    <item><title>No link here - Foo</title></item>
  </channel></rss>`;
  await check("RSS parsing: strips publisher suffix, decodes, skips bad items", () => {
    const items = parseGoogleNewsRss(rss);
    assert.equal(items.length, 2);
    assert.equal(items[0]!.title, "Anthropic to join Nasdaq-100 Index & more");
    assert.equal(items[0]!.publisher, "CNBC");
    assert.equal(items[0]!.domain, "cnbc.com");
    assert.equal(items[0]!.publishedAt, "2026-12-04T02:09:51.000Z");
    assert.equal(items[1]!.title, "Stocks slide as yields climb");
    assert.equal(items[1]!.publishedAt, null); // bad date → null, not "Invalid Date"
    assert.deepEqual(parseGoogleNewsRss(""), []);
    assert.deepEqual(parseGoogleNewsRss("<html>blocked</html>"), []);
  });
  await check("section words map to Google's topic sections; anything else is a search", () => {
    assert.equal(sectionFor("business"), "BUSINESS");
    assert.equal(sectionFor("tech"), "TECHNOLOGY");
    assert.equal(sectionFor("World"), "WORLD");
    assert.equal(sectionFor("sports"), "SPORTS");
    assert.equal(sectionFor("nasdaq"), null);
    assert.equal(sectionFor("stock market"), null); // mixed query: keyword search, not a section
    assert.equal(sectionFor(""), null);
  });
  await check("feed URLs match Google's documented shapes", () => {
    assert.deepEqual(feedUrlsFor(intent("")), ["https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en"]);
    assert.deepEqual(feedUrlsFor(intent("nasdaq")), [
      "https://news.google.com/rss/search?q=nasdaq%20when%3A24h&hl=en-US&gl=US&ceid=US:en",
    ]);
    assert.deepEqual(feedUrlsFor(intent("business")), [
      "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en",
    ]);
    const india = feedUrlsFor(intent("India", { country: "IN" }));
    assert.equal(india.length, 2, "US edition plus the Indian edition");
    assert.equal(india[1], "https://news.google.com/rss/search?q=India%20when%3A24h&hl=en-IN&gl=IN&ceid=IN:en");
    // A country without a Google edition still gets the US feed.
    assert.equal(feedUrlsFor(intent("Ukraine", { country: "UA" })).length, 1);
  });

  console.log("Step 4 — filter and rank");
  await check("duplicates merge and keep the best copy", () => {
    const merged = dedupeArticles([
      article({ title: "Nasdaq drops 2% as chip stocks slide", domain: "cnbc.com", url: "https://news.google.com/rss/articles/X", publishedAt: null }),
      article({ title: "Nasdaq drops 2% as chip stocks slide", domain: "cnbc.com", url: "https://www.cnbc.com/2026/12/04/nasdaq.html", excerpt: "Tech led losses." }),
    ]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0]!.url, "https://www.cnbc.com/2026/12/04/nasdaq.html");
  });
  await check("a section feed is not keyword-filtered (its headlines don't repeat the section word)", () => {
    const { articles } = rankArticles(
      [
        article({ title: "Fed signals patience on interest rates", domain: "reuters.com", publishedAt: hoursAgo(2) }),
        article({ title: "Oil prices climb as supply tightens", domain: "cnbc.com", publishedAt: hoursAgo(3) }),
      ],
      intent("business"),
      NOW,
    );
    assert.equal(articles.length, 2);
  });
  await check("off-topic and stale articles are dropped; credible + fresh ranks first", () => {
    const { articles } = rankArticles(
      [
        article({ title: "Nasdaq falls on chip worries", domain: "reuters.com", publishedAt: hoursAgo(1) }),
        article({ title: "Nasdaq thread", domain: "reddit.com" }),
        article({ title: "Best pizza in town", domain: "example-food.com" }),
        article({ title: "Nasdaq falls on chip worries again", domain: "randomblog.example", publishedAt: hoursAgo(10) }),
        article({ title: "Nasdaq 2019 retrospective", domain: "bbc.com", publishedAt: hoursAgo(24 * 365) }),
        article({ title: "Nasdaq closes lower", domain: "apnews.com", publishedAt: hoursAgo(2) }),
        article({ title: "Nasdaq slides", domain: "bloomberg.com", publishedAt: hoursAgo(3) }),
      ],
      intent("nasdaq"),
      NOW,
    );
    const hosts = articles.map((a) => a.domain);
    assert.ok(!hosts.includes("reddit.com"));
    assert.ok(!hosts.includes("example-food.com"));
    assert.ok(!hosts.includes("bbc.com"), "year-old article must not survive");
    assert.equal(articles[0]!.domain, "reuters.com");
    assert.ok(articles.findIndex((a) => a.domain === "randomblog.example") > articles.findIndex((a) => a.domain === "apnews.com"));
  });
  await check("window widens once when almost nothing is fresh", () => {
    const r = rankArticles(
      [article({ title: "Ceasefire talks resume in Geneva", domain: "reuters.com", publishedAt: hoursAgo(40) })],
      intent("ceasefire talks", { timeframeHours: 24 }),
      NOW,
    );
    assert.equal(r.widened, true);
    assert.equal(r.windowHours, 72);
    assert.equal(r.articles.length, 1);
  });
  await check("section fronts, homepages and opinion pieces are not reports", () => {
    assert.equal(looksLikeSectionPage(article({ title: "Breaking News, World News and Video from Al Jazeera", domain: "aljazeera.com", url: "https://www.aljazeera.com/" })), true);
    assert.equal(looksLikeSectionPage(article({ title: "Breaking News, World News and Video from Al Jazeera", domain: "aljazeera.com", url: "https://www.aljazeera.com/news" })), true);
    assert.equal(looksLikeSectionPage(article({ title: "Opinion | What the Nvidia hearing left unanswered", domain: "washingtonpost.com" })), true);
    assert.equal(looksLikeSectionPage(article({ title: "Editorial: The Senate should act", domain: "nytimes.com" })), true);
    assert.equal(looksLikeSectionPage(article({ title: "Opinion polls show Nvidia hearing split", domain: "reuters.com" })), false);
    assert.equal(looksLikeSectionPage(article({ title: "Breaking news: explosion reported near port", domain: "reuters.com" })), false);
    assert.equal(looksLikeSectionPage(article({ title: "Nasdaq falls", domain: "cnbc.com", url: "https://news.google.com/rss/articles/ABC" })), false);
  });
  await check("undated articles are kept but rank below dated ones", () => {
    const { articles } = rankArticles(
      [
        article({ title: "Nasdaq futures edge higher before jobs data", domain: "reuters.com", publishedAt: null }),
        article({ title: "Nasdaq closes at record on AI rally", domain: "reuters.com", publishedAt: hoursAgo(1) }),
      ],
      intent("nasdaq"),
      NOW,
    );
    assert.equal(articles.length, 2);
    assert.equal(articles[0]!.publishedAt !== null, true);
  });
  await check("local publisher boost when the ask names a country", () => {
    const { articles } = rankArticles(
      [
        article({ title: "Sensex jumps 400 points", domain: "bloomberg.com", publishedAt: hoursAgo(2) }),
        article({ title: "Sensex jumps 400 points on banks", domain: "thehindu.com", publishedAt: hoursAgo(2) }),
      ],
      intent("sensex", { country: "IN" }),
      NOW,
    );
    assert.ok(articles.every((a) => a.local === (a.domain === "thehindu.com" ? 1 : 0)));
  });

  console.log("Step 5 — cross-verify");
  const rankedFor = (list: NewsArticle[], q = "nasdaq") => rankArticles(list, intent(q), NOW).articles;
  await check("labels by number of independent outlets; subdomains count once", () => {
    const stories = buildStories(
      rankedFor([
        article({ title: "Anthropic joins Nasdaq-100 under fast-entry rules", domain: "cnbc.com" }),
        article({ title: "Anthropic to join Nasdaq-100 under fast-entry rules", domain: "reuters.com" }),
        article({ title: "Anthropic joins Nasdaq-100 index under fast entry rules", domain: "bloomberg.com" }),
        article({ title: "Nasdaq opens flat ahead of jobs report", domain: "apnews.com" }),
        article({ title: "Nasdaq opens flat ahead of jobs report today", domain: "edition.apnews.com" }),
        article({ title: "Nasdaq lists new biotech IPO on Thursday", domain: "bbc.com" }),
      ]),
      ["nasdaq"],
    );
    const byOutlets = new Map(stories.map((s) => [s.outlets.length, s]));
    assert.equal(stories.length, 3, "three distinct events");
    assert.equal(byOutlets.get(3)?.level, "confirmed");
    // apnews.com + edition.apnews.com is one outlet → single source, not corroborated
    assert.ok(stories.some((s) => s.level === "single-source" && s.articles.length === 2));
    assert.equal(levelFor(2), "corroborated");
    assert.equal(registrableDomain("news.bbc.co.uk"), "bbc.co.uk");
  });
  await check("same event in different words clusters (senate/senators, grilled/grilling); the ask's own word is ignored", () => {
    const list = [
      article({ title: "Nvidia's Huang faces blistering Senate grilling over chip smuggling", domain: "washingtonpost.com" }),
      article({ title: "Nvidia CEO grilled over chip smuggling by senators", domain: "pbs.org" }),
      article({ title: "Huang says chips were smuggled in Senate grilling", domain: "bbc.com" }),
    ];
    const ranked = rankArticles(list, intent("nvidia"), NOW).articles;
    assert.equal(buildStories(ranked, ["nvidia"]).length, 1);
    // Two headlines that share only the ask's word must never merge:
    const split = rankArticles(
      [article({ title: "Nvidia unveils new data center chip", domain: "reuters.com" }), article({ title: "Nvidia faces Senate hearing over smuggling", domain: "cnbc.com" })],
      intent("nvidia"),
      NOW,
    ).articles;
    assert.equal(buildStories(split, ["nvidia"]).length, 2);
  });
  await check("unrelated headlines sharing a keyword stay separate", () => {
    const stories = buildStories(
      rankedFor([
        article({ title: "Nasdaq falls 2% on chip selloff", domain: "reuters.com" }),
        article({ title: "Nasdaq rises on rate cut hopes", domain: "cnbc.com" }),
      ]),
      ["nasdaq"],
    );
    assert.equal(stories.length, 2);
  });
  await check("conflicting percentages are flagged; rounding noise is not", () => {
    const ranked = (a: string, ad: string, b: string, bd: string) =>
      rankedFor([article({ title: a, domain: ad }), article({ title: b, domain: bd })]);
    const conflict = figureNoteFor(ranked("Nasdaq falls 2.1% as chip stocks slide", "reuters.com", "Nasdaq slides 1.4% as chip stocks slide", "cnbc.com"));
    assert.match(conflict, /different percentages/);
    assert.equal(figureNoteFor(ranked("Nasdaq falls 2.1% on chips", "reuters.com", "Nasdaq falls 2.1% on chips again", "cnbc.com")), "");
    assert.equal(figureNoteFor(ranked("Nasdaq falls 2.1% on chips", "reuters.com", "Nasdaq falls 2.2% on chips", "cnbc.com")), "");
  });

  console.log("Pipeline (stubbed Google News feeds)");
  await check("Google News answers: one confirmed story, dated notes and sources", async () => {
    const seen: string[] = [];
    const ev = await withFetch(
      () => ok(NASDAQ_FEED),
      () => gatherNews("what happened to the nasdaq today", { refine: null, now: NOW }),
      seen,
    );
    assert.equal(ev.intent.query, "nasdaq"); // query keeps the student's casing
    assert.ok(seen.every((u) => u.startsWith("https://news.google.com/")));
    assert.ok(seen.some((u) => u.includes("rss/search?q=nasdaq%20when%3A24h")));
    assert.equal(ev.stories.length, 1);
    assert.equal(ev.stories[0]!.outlets.length, 3);
    assert.equal(ev.stories[0]!.level, "confirmed");
    const notes = formatNewsNotes(ev);
    assert.match(notes, /CONFIRMED — carried by/);
    assert.match(notes, /from Google News/);
    assert.match(notes, /2h ago/);
    const sources = newsEvidenceSources(ev);
    assert.ok(sources.length >= 1 && sources.every((s) => s.publishedAt));
    console.log(`      ${describeEvidence(ev)}`);
  });
  await check("country question: one edition failing does not lose the other", async () => {
    const indiaFeed = feed(["India's Sensex rises 1% on bank gains", "Reuters", "reuters.com", "Fri, 04 Dec 2026 10:00:00 GMT"]);
    const ev = await withFetch(
      (url) => (url.includes("gl=IN") ? new Response("", { status: 500 }) : ok(indiaFeed)),
      () => gatherNews("latest news in India right now", { refine: null, now: NOW }),
    );
    assert.equal(ev.intent.country, "IN");
    assert.equal(ev.articles.length, 1);
    assert.equal(ev.providers[0]!.note, undefined);
  });
  await check("every feed returns HTTP 503 → empty evidence and a clear note, no throw", async () => {
    const ev = await withFetch(
      () => new Response("", { status: 503 }),
      () => gatherNews("nasdaq", { refine: null, now: NOW }),
    );
    assert.equal(ev.articles.length, 0);
    assert.equal(formatNewsNotes(ev), "");
    assert.deepEqual(newsEvidenceSources(ev), []);
    assert.equal(ev.providers[0]!.note, "http 503");
  });
  await check("network failure is reported as a network error", async () => {
    const ev = await withFetch(
      () => {
        throw new TypeError("fetch failed");
      },
      () => gatherNews("nasdaq", { refine: null, now: NOW }),
    );
    assert.equal(ev.articles.length, 0);
    assert.equal(ev.providers[0]!.note, "network error");
  });
  await check("a hung request is cut off at the provider timeout", async () => {
    const started = Date.now();
    // AbortSignal.timeout's timer is unref'd; keep the process alive while we wait on it.
    const keepAlive = setInterval(() => undefined, 1_000);
    const ev = await withFetch(
      (_url, signal) =>
        new Promise<Response>((_, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
      () => gatherNews("nasdaq", { refine: null, now: NOW }),
    ).finally(() => clearInterval(keepAlive));
    const took = Date.now() - started;
    assert.ok(took >= 5_500 && took < 8_000, `took ${took}ms`);
    assert.equal(ev.providers[0]!.note, "timed out");
    assert.equal(ev.articles.length, 0);
  });
  await check("a cancelled request is reported as cancelled and still returns", async () => {
    const ac = new AbortController();
    ac.abort();
    const ev = await gatherNews("nasdaq", {
      refine: null,
      now: NOW,
      signal: ac.signal,
      providers: [
        {
          id: "google-news",
          unavailable: () => null,
          search: (_i, signal) =>
            new Promise((_, reject) => {
              if (signal.aborted) reject(new DOMException("aborted", "AbortError"));
            }),
        } satisfies NewsProvider,
      ],
    });
    assert.equal(ev.articles.length, 0);
    assert.equal(ev.providers[0]!.note, "cancelled");
  });
  await check("a provider error keeps its HTTP status in the note", async () => {
    const ev = await gatherNews("nasdaq", {
      refine: null,
      now: NOW,
      providers: [
        {
          id: "google-news",
          unavailable: () => null,
          search: async () => {
            throw new NewsProviderError("http 429", 429);
          },
        },
      ],
    });
    assert.equal(ev.providers[0]!.note, "http 429");
  });
  await check("slow intent model is abandoned, rules are used", async () => {
    const started = Date.now();
    const ev = await withFetch(
      () => ok(NASDAQ_FEED),
      () =>
        gatherNews("nasdaq today", {
          now: NOW,
          refine: () => new Promise(() => undefined), // never answers
        }),
    );
    assert.ok(Date.now() - started < 4_500, "must not wait past the intent timeout");
    assert.equal(ev.intent.via, "rules");
    assert.equal(ev.stories[0]!.outlets.length, 3);
  });
  await check("age labels", () => {
    assert.equal(ageLabel(null), "time not reported");
    assert.equal(ageLabel(0.01), "just now");
    assert.equal(ageLabel(0.5), "30 min ago");
    assert.equal(ageLabel(3), "3h ago");
    assert.equal(ageLabel(72), "3d ago");
  });
}

async function live() {
  console.log("\nLIVE — real Google News feeds");
  for (const q of [
    "What happened to the Nasdaq today?",
    "latest news in India right now",
    "business news",
    "what happened today",
  ]) {
    const ev = await gatherNews(q);
    console.log(`\n? ${q}\n  ${describeEvidence(ev)}`);
    for (const s of ev.stories.slice(0, 3)) {
      console.log(`  [${s.level}] ${s.outlets.slice(0, 4).join(", ")} — ${s.headline}`);
    }
  }
}

offline()
  .then(async () => {
    console.log(`\n${passed} offline checks passed`);
    if (process.argv.includes("--live")) await live();
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
