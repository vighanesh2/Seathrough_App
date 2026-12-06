import { BLOCKED_DOMAINS, isNewsPreferredHost } from "@/lib/providers/tavily";

/**
 * How much weight an outlet's reporting gets (0 = never use, 1 = wire service
 * or paper of record). Unknown outlets are allowed but score low, so they need
 * strong relevance/recency — or corroboration — to make the cut.
 */

/** Strong general, business and regional outlets beyond the preferred wire list. */
const REPUTABLE = [
  "cnbc.com", "abcnews.go.com", "cbsnews.com", "nbcnews.com", "usatoday.com", "latimes.com",
  "time.com", "forbes.com", "marketwatch.com", "barrons.com", "nasdaq.com", "finance.yahoo.com",
  "theverge.com", "techcrunch.com", "arstechnica.com", "wired.com", "sky.com", "independent.co.uk",
  "telegraph.co.uk", "dw.com", "france24.com", "abc.net.au", "cbc.ca", "globalnews.ca",
  "thehindu.com", "hindustantimes.com", "indianexpress.com", "ndtv.com", "timesofindia.indiatimes.com",
  "livemint.com", "economictimes.indiatimes.com", "straitstimes.com", "scmp.com", "japantimes.co.jp",
  "nikkei.com", "channelnewsasia.com", "ft.com", "newsweek.com", "thehill.com", "propublica.org",
  "pbs.org", "csmonitor.com", "rte.ie", "stuff.co.nz", "nzherald.co.nz", "timeslive.co.za",
] as const;

/** Official / institutional hosts. Primary sources, so trusted for what they publish. */
const OFFICIAL_SUFFIXES = [".gov", ".edu", ".mil"] as const;
const OFFICIAL_HOSTS = ["who.int", "un.org", "europa.eu", "imf.org", "worldbank.org", "oecd.org", "ecb.europa.eu"] as const;

function onDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Credibility 0..1 for a publisher host. 0 means "do not use". */
export function credibilityOf(host: string): number {
  const h = host.toLowerCase().replace(/^www\./, "");
  if (!h) return 0.3;
  if (BLOCKED_DOMAINS.some((d) => onDomain(h, d))) return 0;
  if (isNewsPreferredHost(h)) return 1;
  if (OFFICIAL_HOSTS.some((d) => onDomain(h, d))) return 0.9;
  if (OFFICIAL_SUFFIXES.some((s) => h.endsWith(s)) || /\.(?:gov|ac|edu|go)\.[a-z]{2}$/.test(h)) return 0.9;
  if (REPUTABLE.some((d) => onDomain(h, d))) return 0.8;
  return 0.4;
}
