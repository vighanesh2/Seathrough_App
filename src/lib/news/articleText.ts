import { cleanText, decodeEntities, safeHttpUrl } from "@/lib/news/text";
import type { NewsArticle } from "@/lib/news/types";

/**
 * Google News RSS carries headlines only. To teach more than a headline, this
 * module follows each Google News link to the publisher's own page and pulls a
 * short, clean digest: the page's summary line plus the opening paragraphs.
 *
 * Everything here is best effort. Paywalled or bot-blocking sites (some answer
 * 401/403) simply keep their headline-only entry; nothing throws.
 */

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const GOOGLE_NEWS_HOST = "news.google.com";
/** Longest digest kept per article, in characters. */
export const DIGEST_MAX_CHARS = 1800;
const MAX_PAGE_BYTES = 600_000;
/** Google's article page is ~620 KB and the signature sits near its end; reading stops once found. */
const MAX_GOOGLE_PAGE_BYTES = 2_000_000;
const MAX_REDIRECTS = 4;
const CACHE_TTL_MS = 20 * 60_000;
const CACHE_MAX = 300;

// ---------------------------------------------------------------------------
// Google News link → publisher URL
// ---------------------------------------------------------------------------

/** The article id in a Google News article link, or null for any other URL. */
export function googleArticleId(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== GOOGLE_NEWS_HOST) return null;
    const m = parsed.pathname.match(/^\/(?:rss\/)?articles\/([A-Za-z0-9_-]+)\/?$/);
    return m ? m[1]! : null;
  } catch {
    return null;
  }
}

/**
 * Older Google News ids carry the publisher URL inside the id itself
 * (base64 protobuf). Newer ones ("AU_yqL…") are opaque and need a lookup.
 */
export function decodeLegacyGoogleId(id: string): string | null {
  let decoded: string;
  try {
    decoded = Buffer.from(id.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("latin1");
  } catch {
    return null;
  }
  if (decoded.includes("AU_yqL")) return null;
  const m = decoded.match(/https?:\/\/[\x21-\x7e]+/);
  return m ? m[0] : null;
}

/** Read a response body until `done(text)` is true or `maxBytes` is reached. */
async function readText(
  response: Response,
  maxBytes: number,
  done?: (text: string) => boolean,
): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let text = "";
  let bytes = 0;
  try {
    while (bytes < maxBytes) {
      const { done: finished, value } = await reader.read();
      if (finished) break;
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
      if (done?.(text)) break;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return text;
}

const GOOGLE_ARTICLE_PARAMS = "hl=en-US&gl=US&ceid=US:en";

async function googleSignature(
  id: string,
  signal: AbortSignal,
): Promise<{ signature: string; timestamp: string } | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(`https://${GOOGLE_NEWS_HOST}/rss/articles/${id}?${GOOGLE_ARTICLE_PARAMS}`, {
      headers: { "User-Agent": BROWSER_UA },
      signal,
      cache: "no-store",
    });
    if (!response.ok) return null;
    const html = await readText(
      response,
      MAX_GOOGLE_PAGE_BYTES,
      (t) => /data-n-a-sg="/.test(t) && /data-n-a-ts="/.test(t),
    );
    const signature = html.match(/data-n-a-sg="([^"]+)"/)?.[1];
    const timestamp = html.match(/data-n-a-ts="([^"]+)"/)?.[1];
    if (signature && timestamp) return { signature, timestamp };
  }
  return null;
}

async function lookupGoogleUrl(id: string, signal: AbortSignal): Promise<string | null> {
  const proof = await googleSignature(id, signal);
  if (!proof) return null;
  const inner = JSON.stringify([
    "garturlreq",
    [["X", "X", ["X", "X"], null, null, 1, 1, "US:en", null, 1, null, null, null, null, null, 0, 1], "X", "X", 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0],
    id,
    Number(proof.timestamp),
    proof.signature,
  ]);
  const body = `f.req=${encodeURIComponent(JSON.stringify([[["Fbv4je", inner, null, "generic"]]]))}`;
  const response = await fetch(`https://${GOOGLE_NEWS_HOST}/_/DotsSplashUi/data/batchexecute`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      "User-Agent": BROWSER_UA,
    },
    body,
    signal,
    cache: "no-store",
  });
  if (!response.ok) return null;
  const text = await readText(response, 200_000);
  const line = text.split("\n\n")[1];
  if (!line) return null;
  try {
    const outer = JSON.parse(line) as unknown[][];
    const payload = JSON.parse(String(outer[0]?.[2])) as unknown[];
    const url = payload[1];
    return typeof url === "string" ? url : null;
  } catch {
    return null;
  }
}

function hostOfUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/** Publisher URL behind a Google News link; null when it can't be resolved. */
export async function resolveGoogleNewsUrl(url: string, signal: AbortSignal): Promise<string | null> {
  const id = googleArticleId(url);
  if (!id) {
    // A Google link that is not an article id has no publisher page behind it.
    return hostOfUrl(url) === GOOGLE_NEWS_HOST ? null : url;
  }
  return decodeLegacyGoogleId(id) ?? (await lookupGoogleUrl(id, signal));
}

// ---------------------------------------------------------------------------
// Fetching a publisher page, safely
// ---------------------------------------------------------------------------

const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

/**
 * Only fetch ordinary public web pages: https/http on default ports, never an
 * IP literal in a private range or an internal hostname. Links come from a
 * third-party feed, so they are not trusted.
 */
export function isPublicPageUrl(value: string): boolean {
  const url = safeHttpUrl(value);
  if (!url) return false;
  if (url.port && url.port !== "80" && url.port !== "443") return false;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || !host.includes(".")) return false;
  if (/\.(local|localhost|internal|lan|home|corp|intranet)$/.test(host)) return false;
  if (host.startsWith("[") || host.includes(":")) return false; // IPv6 literal
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return !PRIVATE_V4.some((re) => re.test(host));
  return true;
}

async function fetchPublicHtml(
  start: string,
  signal: AbortSignal,
): Promise<{ html: string; url: string } | null> {
  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isPublicPageUrl(current)) return null;
    const response = await fetch(current, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      redirect: "manual",
      signal,
      cache: "no-store",
    });
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get("location");
      if (!next) return null;
      try {
        current = new URL(next, current).href;
      } catch {
        return null;
      }
      continue;
    }
    if (!response.ok) return null;
    const type = response.headers.get("content-type") ?? "";
    if (type && !/html|xml/i.test(type)) return null;
    return { html: await readText(response, MAX_PAGE_BYTES), url: current };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Page → digest
// ---------------------------------------------------------------------------

const BOILERPLATE =
  /\b(subscribe|sign up|sign in|log in|newsletter|cookies?|all rights reserved|advertisement|click here|follow us|read more|privacy policy|terms of (use|service)|enable javascript|already a subscriber|create an account|captcha|accept all|hide caption|toggle caption|getty images|photo credit|ap photo|file photo|via getty)\b|©/i;

function metaContent(html: string, names: string[]): string {
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const text = tag[0];
    const key = text.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (!key || !names.includes(key)) continue;
    const content = text.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const value = cleanText(content?.[1] ?? content?.[2] ?? "", 600);
    if (value) return value;
  }
  return "";
}

/** `articleBody` from JSON-LD, which many publishers include in full. */
function jsonLdBody(html: string): string {
  for (const block of html.matchAll(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    let data: unknown;
    try {
      data = JSON.parse(block[1]!.trim());
    } catch {
      continue;
    }
    const stack: unknown[] = [data];
    while (stack.length) {
      const node = stack.pop();
      if (Array.isArray(node)) {
        stack.push(...node);
      } else if (node && typeof node === "object") {
        const record = node as Record<string, unknown>;
        if (typeof record.articleBody === "string") {
          const body = cleanText(record.articleBody, 4_000);
          if (body.length >= 200) return body;
        }
        stack.push(...Object.values(record).filter((v) => v && typeof v === "object"));
      }
    }
  }
  return "";
}

function paragraphsOf(html: string): string[] {
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|form|nav|header|footer|aside|button|figure)\b[\s\S]*?<\/\1>/gi, " ");
  // Prefer the <article> element; fall back to the whole page.
  const region = stripped.match(/<article\b[\s\S]*?<\/article>/i)?.[0] ?? stripped;
  const out: string[] = [];
  for (const m of region.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const text = cleanText(m[1], 700);
    if (text.length < 70) continue;
    if (BOILERPLATE.test(text)) continue;
    const letters = (text.match(/[\p{L}\s,.'’"“”-]/gu) ?? []).length;
    if (letters / text.length < 0.85) continue; // CSS, nav links, share widgets
    if (out.some((p) => p === text)) continue;
    out.push(text);
    if (out.length >= 8) break;
  }
  return out;
}

function sameStart(a: string, b: string): boolean {
  const x = a.toLowerCase().slice(0, 50);
  const y = b.toLowerCase().slice(0, 50);
  return x.length > 20 && (b.toLowerCase().includes(x) || a.toLowerCase().includes(y));
}

/**
 * Hero photo on a publisher page: og:image / twitter:image / JSON-LD image.
 * Rejects logos, tracking pixels and non-https. Pure, so it can be tested offline.
 */
export function extractHeroImage(html: string, pageUrl = ""): string | null {
  const candidates: string[] = [];
  const meta = metaContent(html, ["og:image", "og:image:url", "twitter:image", "twitter:image:src"]);
  if (meta) candidates.push(meta);
  for (const block of html.matchAll(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    let data: unknown;
    try {
      data = JSON.parse(block[1]!.trim());
    } catch {
      continue;
    }
    const stack: unknown[] = [data];
    while (stack.length) {
      const node = stack.pop();
      if (Array.isArray(node)) {
        stack.push(...node);
      } else if (node && typeof node === "object") {
        const record = node as Record<string, unknown>;
        const image = record.image ?? record.thumbnailUrl;
        if (typeof image === "string") candidates.push(image);
        else if (image && typeof image === "object") {
          const url = (image as { url?: unknown }).url;
          if (typeof url === "string") candidates.push(url);
        }
        stack.push(...Object.values(record).filter((v) => v && typeof v === "object"));
      }
    }
  }

  for (const raw of candidates) {
    const resolved = resolveImageUrl(raw, pageUrl);
    if (resolved) return resolved;
  }
  return null;
}

function resolveImageUrl(raw: string, pageUrl: string): string | null {
  const decoded = decodeEntities(raw.trim());
  if (!decoded || decoded.startsWith("data:")) return null;
  let href: string;
  try {
    href = new URL(decoded, pageUrl || undefined).href;
  } catch {
    return null;
  }
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || !host.includes(".")) return null;
  if (/\.(local|localhost|internal|lan)$/.test(host)) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && PRIVATE_V4.some((re) => re.test(host))) return null;
  // Tracking pixels, logos, and site-wide share cards (not the story's photo).
  const path = `${url.pathname}${url.search}`.toLowerCase();
  if (
    /\b(logo|favicon|sprite|pixel|1x1|spacer|blank|tracking|badge|sharelogo|share[-_]?image|default[-_]?(?:wide|share|og|image)|facebook[-_]?default|twitter[-_]?default|site[-_]?image|brand(?:ed)?[-_]?logo|wordmark|placeholder)\b/.test(
      path,
    )
  ) {
    return null;
  }
  if (/\.(svg)(\?|$)/i.test(path) && /\b(logo|icon)\b/.test(path)) return null;
  // Prefer paths that look like photos; still allow CDN URLs without an extension
  // (NPR / Reuters often serve /format/webp/ or /image/…).
  const looksPhoto =
    /\.(png|jpe?g|webp|gif)(\?|$)/i.test(path) ||
    /\/(image|images|img|photo|photos|media|uploads?|static|dims?|resize|crop|format)\//i.test(path) ||
    /[?&](url|src)=https?%3a/i.test(url.search);
  if (!looksPhoto) return null;
  return url.href;
}

/**
 * A short digest of a page: its own summary line, then the opening
 * paragraphs. "" when the page has nothing readable (paywall, consent wall).
 * Pure, so it can be tested without a network.
 */
export function extractArticleDigest(html: string, title = ""): string {
  const summary = metaContent(html, ["og:description", "twitter:description", "description"]);
  const parts: string[] = [];
  if (summary.length >= 40) parts.push(summary);

  // Page paragraphs are cleaner (captions and widgets are filtered out). JSON-LD
  // `articleBody` is the fallback for pages that render their text with scripts.
  const paragraphs = paragraphsOf(html);
  const pool = paragraphs.length >= 2 ? paragraphs : [jsonLdBody(html)].filter(Boolean).concat(paragraphs);
  for (const paragraph of pool) {
    if (parts.some((p) => sameStart(p, paragraph))) continue;
    parts.push(paragraph);
    if (parts.join(" ").length >= DIGEST_MAX_CHARS) break;
  }

  let digest = decodeEntities(parts.join(" ")).replace(/\s+/g, " ").trim();
  if (digest.length > DIGEST_MAX_CHARS) {
    const cut = digest.slice(0, DIGEST_MAX_CHARS);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    digest = end > DIGEST_MAX_CHARS * 0.6 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`;
  }
  // A digest that only repeats the headline adds nothing.
  if (digest.length < 60) return "";
  if (title && digest.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()) {
    return "";
  }
  return digest;
}

// ---------------------------------------------------------------------------
// Enrich a list of articles
// ---------------------------------------------------------------------------

type Resolved = { url: string; digest: string; imageUrl: string | null } | null;
const cache = new Map<string, { at: number; value: Promise<Resolved> }>();

async function resolveOne(article: NewsArticle, signal: AbortSignal): Promise<Resolved> {
  const target = await resolveGoogleNewsUrl(article.url, signal);
  if (!target) return null;
  const page = await fetchPublicHtml(target, signal);
  // Even a blocked page tells us the real publisher link, so keep that.
  if (!page) return isPublicPageUrl(target) ? { url: target, digest: "", imageUrl: null } : null;
  return {
    url: page.url,
    digest: extractArticleDigest(page.html, article.title),
    imageUrl: extractHeroImage(page.html, page.url),
  };
}

function cached(article: NewsArticle, signal: AbortSignal): Promise<Resolved> {
  const hit = cache.get(article.url);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const value = resolveOne(article, signal).catch(() => null);
  cache.set(article.url, { at: Date.now(), value });
  // A request that was cut short must not poison the cache for the next student.
  void value.then((v) => {
    if (!v || (!v.digest && signal.aborted)) cache.delete(article.url);
  });
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  return value;
}

export type EnrichOptions = {
  signal?: AbortSignal;
  /** Total time allowed for every article together. */
  budgetMs?: number;
};

export type EnrichResult<T> = { articles: T[]; withText: number };

/**
 * Give each article its publisher link and a digest of its text, all in
 * parallel under one time budget. Articles that can't be read are returned
 * unchanged, so the result is always the same length as the input.
 */
export async function enrichArticles<T extends NewsArticle>(
  articles: T[],
  options: EnrichOptions = {},
): Promise<EnrichResult<T>> {
  if (!articles.length) return { articles, withText: 0 };
  const budget = AbortSignal.timeout(options.budgetMs ?? 3_500);
  const signal = options.signal ? AbortSignal.any([options.signal, budget]) : budget;

  const results = await Promise.all(
    articles.map(async (article): Promise<Resolved> => {
      try {
        return await Promise.race([
          cached(article, signal),
          new Promise<null>((resolve) => {
            if (signal.aborted) resolve(null);
            else signal.addEventListener("abort", () => resolve(null), { once: true });
          }),
        ]);
      } catch {
        return null;
      }
    }),
  );

  let withText = 0;
  const enriched = articles.map((article, i) => {
    const found = results[i];
    if (!found) return article;
    if (found.digest) withText += 1;
    return {
      ...article,
      url: safeHttpUrl(found.url)?.href ?? article.url,
      excerpt: found.digest || article.excerpt,
      ...(found.imageUrl ? { imageUrl: found.imageUrl } : {}),
    };
  });
  return { articles: enriched, withText };
}
