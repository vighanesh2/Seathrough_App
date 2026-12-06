import { getCountry } from "@/lib/news/countries";
import { fetchBody } from "@/lib/news/providers/http";
import { cleanText, decodeEntities, hostOf, safeHttpUrl, toIso } from "@/lib/news/text";
import type { NewsArticle, NewsIntent, NewsProvider } from "@/lib/news/types";

/**
 * Google News RSS — the only news source. Free, no key, near real-time.
 *
 *   Top stories:    https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en
 *   Keyword search: https://news.google.com/rss/search?q=<query>&hl=…&gl=…&ceid=…
 *   Topic section:  https://news.google.com/rss/headlines/section/topic/<SECTION>?hl=…&gl=…&ceid=…
 *
 * Search results are filtered to the time window with `when:<N>h`. Section and
 * top-stories feeds have no time filter, so ranking drops anything too old.
 */

const BASE = "https://news.google.com";
const MAX_ITEMS = 30;

type Edition = { hl: string; gl: string; ceid: string };

const US_EDITION: Edition = { hl: "en-US", gl: "US", ceid: "US:en" };

/** Parse a Google News RSS document into articles (pure; exported for tests). */
export function parseGoogleNewsRss(xml: string): NewsArticle[] {
  const out: NewsArticle[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    if (out.length >= MAX_ITEMS) break;
    const block = m[1]!;
    const link = safeHttpUrl(tag(block, "link"));
    const rawTitle = cleanText(tag(block, "title"), 300);
    if (!link || !rawTitle) continue;

    const sourceTag = block.match(/<source\s+url="([^"]*)"[^>]*>([\s\S]*?)<\/source>/i);
    const publisherName = cleanText(sourceTag?.[2] ?? "", 80);
    const domain = hostOf(decodeEntities(sourceTag?.[1] ?? ""));

    // Google appends " - Publisher" to every title.
    let title = rawTitle;
    if (publisherName && title.endsWith(` - ${publisherName}`)) {
      title = title.slice(0, -(publisherName.length + 3)).trim();
    } else {
      const cut = title.lastIndexOf(" - ");
      if (cut > 15) title = title.slice(0, cut).trim();
    }
    if (!title) continue;

    out.push({
      title,
      url: link.href,
      publisher: publisherName || domain || "Google News",
      domain,
      publishedAt: toIso(tag(block, "pubDate")),
      // The feed's description repeats the headline; there is no real snippet.
      excerpt: "",
      providers: ["google-news"],
      country: null,
    });
  }
  return out;
}

function tag(block: string, name: string): string {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  if (!m) return "";
  const raw = m[1]!.trim();
  const cdata = raw.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return cdata ? cdata[1]! : decodeEntities(raw);
}

function feedUrl(intent: NewsIntent, edition: Edition, section: string | null): string {
  // Left unencoded so the URLs read exactly like Google's documented ones.
  const tail = `hl=${edition.hl}&gl=${edition.gl}&ceid=${edition.ceid}`;
  if (section) return `${BASE}/rss/headlines/section/topic/${section}?${tail}`;
  if (!intent.query) return `${BASE}/rss?${tail}`;
  const q = encodeURIComponent(`${intent.query} when:${intent.timeframeHours}h`);
  return `${BASE}/rss/search?q=${q}&${tail}`;
}

/**
 * Every feed to read for this intent: the US edition, plus the country's own
 * edition when the question names a country that has one.
 */
export function feedUrlsFor(intent: NewsIntent): string[] {
  const editions: Edition[] = [US_EDITION];
  const local = getCountry(intent.country)?.edition;
  if (local && local.ceid !== US_EDITION.ceid) {
    editions.push({ hl: local.hl, gl: local.ceid.split(":")[0]!, ceid: local.ceid });
  }
  return editions.map((edition) => feedUrl(intent, edition, intent.section));
}

export const googleNewsProvider: NewsProvider = {
  id: "google-news",
  unavailable: () => null,
  async search(intent, signal) {
    const settled = await Promise.allSettled(
      feedUrlsFor(intent).map(async (url) => parseGoogleNewsRss(await fetchBody(url, { signal }))),
    );
    const articles = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    // One edition answering is enough. Only a total failure is an error.
    if (!articles.length) {
      const failed = settled.find((r) => r.status === "rejected");
      if (failed && failed.status === "rejected") throw failed.reason;
    }
    return articles;
  },
};
