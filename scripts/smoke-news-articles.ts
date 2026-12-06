/**
 * Smoke test for the news depth work (no network, fetch is stubbed):
 *   - reading the publisher's own article text from a Google News link
 *   - the story-shaped news lesson (no template, no repeated facts)
 *
 *   npm run smoke:news:articles
 */
import assert from "node:assert/strict";
import {
  DIGEST_MAX_CHARS,
  decodeLegacyGoogleId,
  enrichArticles,
  extractArticleDigest,
  extractHeroImage,
  googleArticleId,
  isPublicPageUrl,
} from "../src/lib/news/articleText";
import { formatNewsNotes, gatherNews } from "../src/lib/news/pipeline";
import type { NewsArticle } from "../src/lib/news/types";
import {
  dropRepeats,
  newsDraftIsUsable,
  newsSectionsFrom,
  planFromNewsDraft,
  sentencesOf,
  type NewsLessonDraft,
} from "../src/lib/voice-tutor/newsLesson";

const NOW = Date.parse("2026-12-04T12:00:00Z");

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

async function withFetch<T>(
  handler: (url: string, init: RequestInit | undefined) => Promise<Response> | Response,
  run: () => Promise<T>,
  seen: string[] = [],
): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push(url);
    return handler(url, init);
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ARTICLE_HTML = `<html><head>
<meta property="og:description" content="Senators grilled Nvidia's chief executive about chips smuggled to China on Thursday.">
<meta property="og:image" content="https://cdn.example.org/photos/huang-hearing.jpg">
</head><body><nav>Home World Politics Subscribe</nav><article>
<p>Nvidia chief executive Jensen Huang told the Senate Banking Committee that some of the company's chips were smuggled into China, the first time he has said so publicly.</p>
<p>Subscribe to our newsletter to get the latest news delivered to your inbox every morning, free of charge.</p>
<p>.st0{fill:#FFFFFF;} .cls-1 { fill: #fff; stroke-width: 0px; } body{margin:0;padding:0} .a{color:red} .b{color:blue}</p>
<p>Anna Moneymaker/Getty Images hide caption toggle caption of a senator asking a long question during the hearing today.</p>
<p>The hearing lasted roughly three hours, and lawmakers from both parties questioned his judgment and his disclosures about a relationship with a former executive.</p>
</article><footer>Terms of use</footer></body></html>`;

const LD_ONLY_HTML = `<html><head><script type="application/ld+json">${JSON.stringify({
  "@type": "NewsArticle",
  articleBody:
    "The central bank raised its policy rate by 50 basis points on Thursday, a larger move than economists had expected. Officials said inflation risks remain elevated and that further increases are possible if price pressures persist through the winter months.",
})}</script></head><body><div id="app"></div></body></html>`;

const PAYWALL_HTML = `<html><body><p>Subscribe to continue reading.</p></body></html>`;

function newsArticle(id: string, over: Partial<NewsArticle> = {}): NewsArticle {
  return {
    title: `Headline ${id}`,
    url: `https://news.google.com/rss/articles/${id}?oc=5`,
    publisher: "Example News",
    domain: "example.com",
    publishedAt: new Date(NOW - 3_600_000).toISOString(),
    excerpt: "",
    providers: ["google-news"],
    country: null,
    ...over,
  };
}

const googlePage = `<html><body><c-wiz><div data-n-a-id="x" data-n-a-sg="SIG123" data-n-a-ts="1700000000"></div></c-wiz></body></html>`;

/** batchexecute answer carrying `publisherUrl`, in Google's framing. */
function batchAnswer(publisherUrl: string): string {
  const line = JSON.stringify([["wrb.fr", "Fbv4je", JSON.stringify(["garturlresp", publisherUrl]), null]]);
  return `)]}'\n\n${line}\n\n`;
}

/**
 * Routes the three kinds of request the reader makes. `publishers` maps an
 * article id to what its publisher answers (a Response factory).
 */
function readerStub(publishers: Record<string, { url: string; answer: () => Response | Promise<Response> }>) {
  return (url: string, init: RequestInit | undefined): Response | Promise<Response> => {
    if (url.includes("/batchexecute")) {
      const body = decodeURIComponent(String(init?.body ?? ""));
      // The id sits inside a JSON string that is itself JSON-encoded, so match it bare.
      const id = Object.keys(publishers).find((k) => body.includes(k));
      return new Response(id ? batchAnswer(publishers[id]!.url) : "", { status: id ? 200 : 404 });
    }
    if (url.startsWith("https://news.google.com/rss/articles/")) {
      return new Response(googlePage, { status: 200 });
    }
    const hit = Object.values(publishers).find((p) => p.url === url);
    return hit ? hit.answer() : new Response("", { status: 404 });
  };
}

const html = (body: string) => () =>
  new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

// ---------------------------------------------------------------------------
// Article text
// ---------------------------------------------------------------------------

async function articleTextChecks() {
  console.log("Google link → publisher page");
  await check("article id is read from a Google News link; other links give null", () => {
    assert.equal(googleArticleId("https://news.google.com/rss/articles/CBMiABC_-123?oc=5"), "CBMiABC_-123");
    assert.equal(googleArticleId("https://news.google.com/articles/CBMiXYZ"), "CBMiXYZ");
    assert.equal(googleArticleId("https://news.google.com/rss/search?q=nasdaq"), null);
    assert.equal(googleArticleId("https://example.com/rss/articles/CBMiABC"), null);
    assert.equal(googleArticleId("not a url"), null);
  });
  await check("legacy ids carry the publisher URL; new-style ids do not", () => {
    const legacy = Buffer.from(
      `\x08\x13"\x1chttps://example.com/story/42\xd2\x01\x00`,
      "latin1",
    )
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    assert.equal(decodeLegacyGoogleId(legacy), "https://example.com/story/42");
    const modern = Buffer.from('\x08\x13"\x01AU_yqLabcdef', "latin1").toString("base64");
    assert.equal(decodeLegacyGoogleId(modern), null);
    assert.equal(decodeLegacyGoogleId("%%%"), null);
  });

  console.log("Only public pages are fetched");
  await check("private, internal, odd-port and non-http addresses are refused", () => {
    for (const bad of [
      "http://localhost/admin",
      "http://127.0.0.1/",
      "http://10.1.2.3/x",
      "http://192.168.1.1/",
      "http://172.20.0.5/",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/",
      "https://example.com:8443/x",
      "https://intranet/x",
      "https://printer.local/",
      "file:///etc/passwd",
      "ftp://example.com/x",
      "javascript:alert(1)",
    ]) {
      assert.equal(isPublicPageUrl(bad), false, bad);
    }
    for (const good of ["https://www.npr.org/2026/12/03/story", "http://example.com/a", "https://8.8.8.8/"]) {
      assert.equal(isPublicPageUrl(good), true, good);
    }
  });

  console.log("Page → digest");
  await check("summary + real paragraphs; newsletter prompts, CSS and photo captions are dropped", () => {
    const digest = extractArticleDigest(ARTICLE_HTML, "Some headline");
    assert.match(digest, /^Senators grilled Nvidia's chief executive/);
    assert.match(digest, /first time he has said so publicly/);
    assert.match(digest, /lasted roughly three hours/);
    assert.doesNotMatch(digest, /newsletter|Getty|caption|\.st0|cls-1|Terms of use/i);
  });
  await check("JSON-LD articleBody is used when the page has no paragraphs", () => {
    const digest = extractArticleDigest(LD_ONLY_HTML);
    assert.match(digest, /raised its policy rate by 50 basis points/);
  });
  await check("a paywall or empty page gives no digest", () => {
    assert.equal(extractArticleDigest(PAYWALL_HTML), "");
    assert.equal(extractArticleDigest(""), "");
    assert.equal(extractArticleDigest("<html><head><title>x</title></head></html>"), "");
  });
  await check("hero photo comes from og:image / twitter:image / JSON-LD; logos are rejected", () => {
    const withOg = `<html><head><meta property="og:image" content="https://cdn.example.org/photos/hearing-2026.jpg"><meta property="og:image" content="https://cdn.example.org/logo.png"></head></html>`;
    assert.equal(extractHeroImage(withOg), "https://cdn.example.org/photos/hearing-2026.jpg");
    const withTw = `<html><head><meta name="twitter:image" content="https://img.example.org/media/story.webp?w=1200"></head></html>`;
    assert.equal(extractHeroImage(withTw), "https://img.example.org/media/story.webp?w=1200");
    const ld = `<html><head><script type="application/ld+json">${JSON.stringify({"@type":"NewsArticle","image":"https://pics.example.org/uploads/lead.jpeg"})}</script></head></html>`;
    assert.equal(extractHeroImage(ld), "https://pics.example.org/uploads/lead.jpeg");
    assert.equal(extractHeroImage(`<meta property="og:image" content="https://cdn.example.org/favicon.ico">`), null);
    assert.equal(extractHeroImage(`<meta property="og:image" content="https://media.npr.org/include/images/facebook-default-wide-s1400-c85.jpg">`), null);
    assert.equal(extractHeroImage(`<meta property="og:image" content="https://www.cramer.senate.gov/assets/images/sharelogo.png">`), null);
    assert.equal(extractHeroImage(`<meta property="og:image" content="http://insecure.example.org/a.jpg">`), null);
    assert.equal(extractHeroImage(`<meta property="og:image" content="https://127.0.0.1/a.jpg">`), null);
  });
  await check("a digest that only repeats the headline is discarded", () => {
    const only = `<meta property="og:description" content="Nvidia CEO Jensen Huang grilled in Senate testimony over chips">`;
    assert.equal(extractArticleDigest(only, "Nvidia CEO Jensen Huang grilled in Senate testimony over chips"), "");
  });
  await check("a very long article is cut near the limit at a sentence end", () => {
    const paragraphs = Array.from(
      { length: 12 },
      (_, i) =>
        `<p>Paragraph ${i} explains one more detail of the story in a full sentence that is long enough to count as real article text for the reader.</p>`,
    ).join("");
    const digest = extractArticleDigest(`<article>${paragraphs}</article>`);
    assert.ok(digest.length <= DIGEST_MAX_CHARS + 1, `length ${digest.length}`);
    assert.match(digest, /[.…]$/);
  });
  await check("malformed HTML and hostile input do not throw", () => {
    assert.doesNotThrow(() => extractArticleDigest("<p><p><article><meta content=<<<"));
    assert.doesNotThrow(() => extractArticleDigest(`<script type="application/ld+json">{not json</script>`));
    assert.doesNotThrow(() => extractArticleDigest("x".repeat(500_000)));
  });

  console.log("Enrich articles (stubbed fetch)");
  await check("a readable article gets its publisher link and a digest", async () => {
    const seen: string[] = [];
    const res = await withFetch(
      readerStub({ ART1: { url: "https://news.example.org/a/1", answer: html(ARTICLE_HTML) } }),
      () => enrichArticles([newsArticle("ART1")], { budgetMs: 3000 }),
      seen,
    );
    assert.equal(res.withText, 1);
    assert.equal(res.articles[0]!.url, "https://news.example.org/a/1");
    assert.match(res.articles[0]!.excerpt, /lasted roughly three hours/);
    assert.equal(res.articles[0]!.imageUrl, "https://cdn.example.org/photos/huang-hearing.jpg");
    assert.ok(seen.some((u) => u.includes("batchexecute")));
  });
  await check("a blocked page (403) keeps its headline but still gets the real link", async () => {
    const res = await withFetch(
      readerStub({ ART2: { url: "https://paywalled.example.org/p", answer: () => new Response("", { status: 403 }) } }),
      () => enrichArticles([newsArticle("ART2")], { budgetMs: 3000 }),
    );
    assert.equal(res.withText, 0);
    assert.equal(res.articles[0]!.excerpt, "");
    assert.equal(res.articles[0]!.url, "https://paywalled.example.org/p");
  });
  await check("a non-HTML answer (PDF) is ignored", async () => {
    const res = await withFetch(
      readerStub({
        ART3: {
          url: "https://files.example.org/r.pdf",
          answer: () => new Response("%PDF-1.7 ...", { status: 200, headers: { "content-type": "application/pdf" } }),
        },
      }),
      () => enrichArticles([newsArticle("ART3")], { budgetMs: 3000 }),
    );
    assert.equal(res.withText, 0);
  });
  await check("Google refusing the lookup leaves the article untouched", async () => {
    const res = await withFetch(
      (url) => (url.includes("/batchexecute") ? new Response("", { status: 500 }) : new Response(googlePage, { status: 200 })),
      () => enrichArticles([newsArticle("ART4")], { budgetMs: 3000 }),
    );
    assert.equal(res.withText, 0);
    assert.equal(res.articles[0]!.url, "https://news.google.com/rss/articles/ART4?oc=5");
  });
  await check("a Google link with no signature is retried once, then skipped", async () => {
    const seen: string[] = [];
    const res = await withFetch(
      () => new Response("<html></html>", { status: 200 }),
      () => enrichArticles([newsArticle("ART5")], { budgetMs: 3000 }),
      seen,
    );
    assert.equal(res.withText, 0);
    assert.equal(seen.filter((u) => u.startsWith("https://news.google.com/rss/articles/ART5")).length, 2);
  });
  await check("SSRF: a resolved address on a private network is never requested", async () => {
    const seen: string[] = [];
    const res = await withFetch(
      readerStub({ ART6: { url: "http://127.0.0.1:8080/admin", answer: html(ARTICLE_HTML) } }),
      () => enrichArticles([newsArticle("ART6")], { budgetMs: 3000 }),
      seen,
    );
    assert.equal(res.withText, 0);
    assert.ok(!seen.some((u) => u.startsWith("http://127.0.0.1")), "private address was fetched");
    assert.equal(res.articles[0]!.url, "https://news.google.com/rss/articles/ART6?oc=5");
  });
  await check("SSRF: a publisher redirect into a private network is not followed", async () => {
    const seen: string[] = [];
    const res = await withFetch(
      readerStub({
        ART7: {
          url: "https://news.example.org/r",
          answer: () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } }),
        },
      }),
      () => enrichArticles([newsArticle("ART7")], { budgetMs: 3000 }),
      seen,
    );
    assert.equal(res.withText, 0);
    assert.ok(!seen.some((u) => u.includes("169.254.169.254")), "redirect target was fetched");
  });
  await check("a normal redirect (http → https, relative path) is followed", async () => {
    let hops = 0;
    const res = await withFetch(
      (url, init) => {
        if (url === "https://news.example.org/old") {
          hops += 1;
          return new Response(null, { status: 301, headers: { location: "/new" } });
        }
        if (url === "https://news.example.org/new") return html(ARTICLE_HTML)();
        return readerStub({ ART8: { url: "https://news.example.org/old", answer: html("") } })(url, init);
      },
      () => enrichArticles([newsArticle("ART8")], { budgetMs: 3000 }),
    );
    assert.equal(hops, 1);
    assert.equal(res.withText, 1);
    assert.equal(res.articles[0]!.url, "https://news.example.org/new");
  });
  await check("a redirect loop stops instead of hanging", async () => {
    const res = await withFetch(
      readerStub({
        ART9: {
          url: "https://loop.example.org/a",
          answer: () => new Response(null, { status: 302, headers: { location: "https://loop.example.org/a" } }),
        },
      }),
      () => enrichArticles([newsArticle("ART9")], { budgetMs: 3000 }),
    );
    assert.equal(res.withText, 0);
  });
  await check("a slow publisher is cut off at the budget; the other articles still return", async () => {
    const keepAlive = setInterval(() => undefined, 50); // AbortSignal.timeout timers are unref'd
    try {
      const started = Date.now();
      const res = await withFetch(
        readerStub({
          SLOW: {
            url: "https://slow.example.org/s",
            answer: () => new Promise<Response>(() => undefined), // never answers
          },
          FAST: { url: "https://fast.example.org/f", answer: html(ARTICLE_HTML) },
        }),
        () => enrichArticles([newsArticle("SLOW"), newsArticle("FAST")], { budgetMs: 400 }),
      );
      assert.ok(Date.now() - started < 3000, "did not return within the budget");
      assert.equal(res.articles.length, 2);
      assert.equal(res.articles[0]!.excerpt, "");
      assert.match(res.articles[1]!.excerpt, /three hours/);
    } finally {
      clearInterval(keepAlive);
    }
  });
  await check("an already-cancelled request returns the articles unchanged", async () => {
    const ac = new AbortController();
    ac.abort();
    const input = [newsArticle("CANCELLED")];
    const res = await withFetch(
      () => {
        throw new Error("must not fetch");
      },
      () => enrichArticles(input, { signal: ac.signal }),
    );
    assert.equal(res.withText, 0);
    assert.deepEqual(res.articles, input);
  });
  await check("empty list is fine; the same link is not fetched twice", async () => {
    assert.deepEqual((await enrichArticles([])).articles, []);
    const seen: string[] = [];
    const stub = readerStub({ CACHED: { url: "https://news.example.org/c", answer: html(ARTICLE_HTML) } });
    await withFetch(stub, () => enrichArticles([newsArticle("CACHED")], { budgetMs: 3000 }), seen);
    const first = seen.length;
    await withFetch(stub, () => enrichArticles([newsArticle("CACHED")], { budgetMs: 3000 }), seen);
    assert.equal(seen.length, first, "second read hit the network");
  });

  console.log("Pipeline reads articles");
  await check("kept articles carry text; a blocked one sorts after a readable one in its story", async () => {
    const items: Array<[string, string, string, string, string]> = [
      ["Senators grill Nvidia chief over chips smuggled to China", "Reuters", "reuters.com", "Fri, 04 Dec 2026 11:00:00 GMT", "BLOCKED"],
      ["Senators grill Nvidia chief over chips smuggled into China", "NPR", "npr.org", "Fri, 04 Dec 2026 10:30:00 GMT", "READS"],
      ["Senators grill Nvidia chief on chips smuggled to China", "AP News", "apnews.com", "Fri, 04 Dec 2026 10:00:00 GMT", "ALSO"],
    ];
    const feedXml = `<?xml version="1.0"?><rss><channel>${items
      .map(
        ([t, n, d, date, id]) =>
          `<item><title>${t} - ${n}</title><link>https://news.google.com/rss/articles/${id}?oc=5</link><pubDate>${date}</pubDate><source url="https://www.${d}">${n}</source></item>`,
      )
      .join("")}</channel></rss>`;
    const publishers = {
      BLOCKED: { url: "https://www.reuters.com/world/x", answer: () => new Response("", { status: 401 }) },
      READS: { url: "https://www.npr.org/2026/12/03/story", answer: html(ARTICLE_HTML) },
      ALSO: { url: "https://apnews.com/article/y", answer: html(ARTICLE_HTML.replace("three hours", "four hours")) },
    };
    const route = readerStub(publishers);
    const ev = await withFetch(
      (url, init) => (url.includes("/rss/search") ? new Response(feedXml, { status: 200 }) : route(url, init)),
      () => gatherNews("Nvidia Senate chips", { refine: null, now: NOW }),
    );
    assert.equal(ev.stories.length, 1);
    assert.equal(ev.stories[0]!.articles.length, 2); // trimmed back to two per story
    assert.ok(ev.articlesWithText >= 1);
    assert.ok(ev.stories[0]!.articles[0]!.excerpt, "readable article should come first");
    const notes = formatNewsNotes(ev);
    assert.match(notes, /Text: Senators grilled Nvidia's chief executive/);
    assert.match(notes, /Lines starting with 'Text:'/);
  });
  await check("readArticles:false skips every article request", async () => {
    const seen: string[] = [];
    const feedXml = `<rss><channel><item><title>Nasdaq falls - Reuters</title><link>https://news.google.com/rss/articles/NOREAD?oc=5</link><pubDate>Fri, 04 Dec 2026 10:00:00 GMT</pubDate><source url="https://www.reuters.com">Reuters</source></item></channel></rss>`;
    const ev = await withFetch(
      () => new Response(feedXml, { status: 200 }),
      () => gatherNews("nasdaq", { refine: null, now: NOW, readArticles: false }),
      seen,
    );
    assert.equal(ev.articlesWithText, 0);
    assert.ok(seen.every((u) => u.includes("/rss/search")), "only the feed should be fetched");
  });
}

// ---------------------------------------------------------------------------
// The news lesson
// ---------------------------------------------------------------------------

const DRAFT: NewsLessonDraft = {
  topic: "Nvidia chief at the Senate",
  whatHappened:
    "Nvidia chief executive Jensen Huang told the Senate Banking Committee on Thursday that some of the company's chips were smuggled into China. It was the first time he has said so publicly. The hearing lasted roughly three hours.",
  background:
    "A New York Times report in October said Huang had a relationship with an executive at Megaspeed. U.S. officials have accused Megaspeed of smuggling chips into China.",
  details: [
    "Huang said his lawyers told him he did not need to list the relationship on his security clearance form.",
    "Megaspeed was placed on Nvidia's internal blacklist while the relationship continued.",
    "Huang said he does not believe the executive was a Chinese intelligence asset.",
    "Huang told the Senate Banking Committee that some of the company's chips were smuggled into China.",
    "The hearing lasted roughly three hours.",
  ],
  whyItMatters:
    "The admission raises national security questions about export controls. It could also shake investor trust in the company's leadership.",
  outlook: "It is not yet clear whether the Senate will act. Reporting so far does not say what comes next.",
  highlight: "told the Senate Banking Committee on Thursday",
  rememberTip: "First public admission that chips reached China.",
  whyTip: "Chips plus national security.",
  checkAsk: "What did Huang admit, and why does it matter?",
};

async function lessonChecks() {
  console.log("News lesson");
  await check("sentences split correctly around U.S., Sen., initials and a.m.", () => {
    const out = sentencesOf(
      "Sen. Jane Smith said U.S. officials met at 3 p.m. in D.C. on Tuesday. The second sentence follows. Is it a question? Yes it is.",
    );
    assert.equal(out.length, 4, JSON.stringify(out));
    assert.match(out[0]!, /^Sen\. Jane Smith said U\.S\. officials met at 3 p\.m\. in D\.C\. on Tuesday\.$/);
  });
  await check("a re-worded repeat is dropped; a new fact is kept", () => {
    const seen: Set<string>[] = [];
    const first = dropRepeats("Huang admitted the chips were smuggled into China.", seen);
    assert.ok(first);
    assert.equal(dropRepeats("The chips were smuggled into China, Huang admitted.", seen), "");
    assert.match(dropRepeats("Megaspeed was placed on Nvidia's internal blacklist.", seen), /Megaspeed/);
    assert.equal(dropRepeats("", seen), "");
  });
  await check("details that restate what happened are removed", () => {
    const s = newsSectionsFrom(DRAFT);
    assert.equal(s.details.length, 3);
    assert.ok(s.details.every((d) => !/lasted roughly three hours/.test(d)));
    assert.ok(s.details.every((d) => !/some of the company's chips were smuggled/.test(d)));
    assert.match(s.what, /first time he has said so publicly/);
  });
  await check("the plan walks the story and never uses the definition template", () => {
    const plan = planFromNewsDraft(DRAFT);
    assert.deepEqual(
      plan.beats.map((b) => b.id),
      ["news_what", "news_background", "news_details", "news_why", "news_next", "news_check"],
    );
    assert.deepEqual(
      plan.beats.map((b) => b.board?.sectionLabel),
      ["What happened", "How we got here", "The details", "Why it matters", "What to watch", "Check"],
    );
    const labels = plan.beats.map((b) => b.board?.sectionLabel ?? "").join(" ");
    assert.doesNotMatch(labels, /Definition|Key concepts|Example/);
    assert.equal(plan.beats.at(-1)!.expectAnswer, true);
    assert.equal(plan.beats.filter((b) => b.expectAnswer).length, 1);
    assert.ok(plan.beats.slice(0, -1).every((b) => !b.expectAnswer));
  });
  await check("each section carries its own content: no bullets, tips or text copied between beats", () => {
    const plan = planFromNewsDraft(DRAFT);
    const texts = plan.beats.slice(0, -1).map((b) => b.board?.sourceText);
    assert.equal(new Set(texts).size, texts.length);
    const withBullets = plan.beats.filter((b) => (b.board?.keyPoints ?? []).length);
    assert.deepEqual(withBullets.map((b) => b.id), ["news_details"]);
    const tips = plan.beats.map((b) => b.board?.rememberTip).filter(Boolean);
    assert.equal(new Set(tips).size, tips.length);
    for (const beat of plan.beats) {
      for (const a of beat.board?.annotations ?? []) {
        assert.ok(beat.board?.sourceText?.includes(a.targetPhrase), "annotation must be copied from the passage");
      }
    }
  });
  await check("empty sections are skipped rather than padded", () => {
    const plan = planFromNewsDraft({ ...DRAFT, background: "", outlook: "", details: [] });
    assert.deepEqual(plan.beats.map((b) => b.id), ["news_what", "news_why", "news_check"]);
  });
  await check("drafts that are empty, meta, or too thin are not usable", () => {
    assert.equal(newsDraftIsUsable({}), false);
    assert.equal(newsDraftIsUsable({ whatHappened: "Short." }), false);
    assert.equal(
      newsDraftIsUsable({
        whatHappened: "Here's what this story is about, and we'll unpack carefully the marked line together today.",
        details: ["One real detail sentence that is long enough.", "Another real detail sentence that is long enough."],
      }),
      false,
    );
    assert.equal(newsDraftIsUsable({ whatHappened: DRAFT.whatHappened }), false); // nothing beyond the headline fact
    assert.equal(newsDraftIsUsable(DRAFT), true);
  });
  await check("model output with wrong types does not throw", () => {
    const hostile = {
      whatHappened: 42,
      details: { not: "an array" },
      whyItMatters: null,
      outlook: ["x"],
    } as unknown as NewsLessonDraft;
    assert.doesNotThrow(() => newsDraftIsUsable(hostile));
    const stringy = { ...DRAFT, details: "First fact is long enough here. • Second fact is also long enough." };
    assert.ok(newsSectionsFrom(stringy).details.length >= 1);
  });
}

async function main() {
  await articleTextChecks();
  await lessonChecks();
  console.log(`\n${passed} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
