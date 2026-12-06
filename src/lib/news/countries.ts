/**
 * Countries the news pipeline can recognise in a question. The country is a
 * ranking and edition hint, never a filter: "what's happening in Ukraine"
 * wants world coverage of Ukraine, not only Ukrainian outlets.
 */

export type CountryInfo = {
  code: string;
  name: string;
  /** Lower-case words/phrases that mean this country in a question. */
  aliases: string[];
  /** Publisher TLDs that suggest a local outlet. */
  tlds: string[];
  /** Google News English-language edition, when one exists. */
  edition?: { hl: string; ceid: string };
};

export const COUNTRIES: CountryInfo[] = [
  { code: "US", name: "United States", aliases: ["u.s.", "u.s", "usa", "united states", "america", "american", "americans"], tlds: [], edition: { hl: "en-US", ceid: "US:en" } },
  { code: "GB", name: "United Kingdom", aliases: ["uk", "u.k.", "britain", "british", "united kingdom", "england", "scotland", "wales"], tlds: [".uk"], edition: { hl: "en-GB", ceid: "GB:en" } },
  { code: "IN", name: "India", aliases: ["india", "indian", "indians"], tlds: [".in"], edition: { hl: "en-IN", ceid: "IN:en" } },
  { code: "AU", name: "Australia", aliases: ["australia", "australian", "australians"], tlds: [".au"], edition: { hl: "en-AU", ceid: "AU:en" } },
  { code: "CA", name: "Canada", aliases: ["canada", "canadian", "canadians"], tlds: [".ca"], edition: { hl: "en-CA", ceid: "CA:en" } },
  { code: "IE", name: "Ireland", aliases: ["ireland", "irish"], tlds: [".ie"], edition: { hl: "en-IE", ceid: "IE:en" } },
  { code: "NZ", name: "New Zealand", aliases: ["new zealand"], tlds: [".nz"], edition: { hl: "en-NZ", ceid: "NZ:en" } },
  { code: "SG", name: "Singapore", aliases: ["singapore"], tlds: [".sg"], edition: { hl: "en-SG", ceid: "SG:en" } },
  { code: "ZA", name: "South Africa", aliases: ["south africa", "south african"], tlds: [".za"], edition: { hl: "en-ZA", ceid: "ZA:en" } },
  { code: "NG", name: "Nigeria", aliases: ["nigeria", "nigerian"], tlds: [".ng"], edition: { hl: "en-NG", ceid: "NG:en" } },
  { code: "PK", name: "Pakistan", aliases: ["pakistan", "pakistani"], tlds: [".pk"], edition: { hl: "en-PK", ceid: "PK:en" } },
  { code: "PH", name: "Philippines", aliases: ["philippines", "filipino"], tlds: [".ph"], edition: { hl: "en-PH", ceid: "PH:en" } },
  { code: "KE", name: "Kenya", aliases: ["kenya", "kenyan"], tlds: [".ke"], edition: { hl: "en-KE", ceid: "KE:en" } },
  { code: "MY", name: "Malaysia", aliases: ["malaysia", "malaysian"], tlds: [".my"], edition: { hl: "en-MY", ceid: "MY:en" } },
  { code: "DE", name: "Germany", aliases: ["germany", "german", "germans"], tlds: [".de"] },
  { code: "FR", name: "France", aliases: ["france", "french"], tlds: [".fr"] },
  { code: "IT", name: "Italy", aliases: ["italy", "italian"], tlds: [".it"] },
  { code: "ES", name: "Spain", aliases: ["spain", "spanish"], tlds: [".es"] },
  { code: "CN", name: "China", aliases: ["china", "chinese"], tlds: [".cn"] },
  { code: "JP", name: "Japan", aliases: ["japan", "japanese"], tlds: [".jp"] },
  { code: "KR", name: "South Korea", aliases: ["south korea", "south korean", "korea", "korean"], tlds: [".kr"] },
  { code: "RU", name: "Russia", aliases: ["russia", "russian"], tlds: [".ru"] },
  { code: "UA", name: "Ukraine", aliases: ["ukraine", "ukrainian"], tlds: [".ua"] },
  { code: "IL", name: "Israel", aliases: ["israel", "israeli"], tlds: [".il"] },
  { code: "BR", name: "Brazil", aliases: ["brazil", "brazilian"], tlds: [".br"] },
  { code: "MX", name: "Mexico", aliases: ["mexico", "mexican"], tlds: [".mx"] },
  { code: "AE", name: "United Arab Emirates", aliases: ["uae", "u.a.e.", "emirates", "dubai"], tlds: [".ae"] },
  { code: "SA", name: "Saudi Arabia", aliases: ["saudi", "saudi arabia"], tlds: [".sa"] },
  { code: "TR", name: "Turkey", aliases: ["turkey", "turkish", "turkiye"], tlds: [".tr"] },
  { code: "EG", name: "Egypt", aliases: ["egypt", "egyptian"], tlds: [".eg"] },
  { code: "ID", name: "Indonesia", aliases: ["indonesia", "indonesian"], tlds: [".id"] },
];

const BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]));

export function getCountry(code: string | null | undefined): CountryInfo | null {
  return code ? (BY_CODE.get(code.toUpperCase()) ?? null) : null;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** First country named in `text`, or null. Bare "us" counts only in clear phrases. */
export function findCountry(text: string): CountryInfo | null {
  const lower = text.toLowerCase();
  let best: { info: CountryInfo; at: number } | null = null;
  for (const info of COUNTRIES) {
    for (const alias of info.aliases) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(alias)}(?![\\p{L}\\p{N}])`, "u");
      const m = re.exec(lower);
      if (m && (!best || m.index < best.at)) best = { info, at: m.index };
    }
  }
  // "us" is also a pronoun ("tell us what happened"). An all-caps "US" is the
  // country; lower-case "us" counts only in a clear phrase.
  if (
    !best &&
    (/(?<![\p{L}\p{N}])US(?![\p{L}\p{N}])/u.test(text) ||
      /\b(?:in|of|from) the us\b|\bus (?:news|markets?|stocks?|economy|election|politics)\b/.test(lower))
  ) {
    return BY_CODE.get("US") ?? null;
  }
  return best?.info ?? null;
}

/** Well-known outlets with a generic TLD (.com/.org) that are local to one country. */
const LOCAL_OUTLETS: Record<string, string[]> = {
  US: ["nytimes.com", "washingtonpost.com", "wsj.com", "cnn.com", "cnbc.com", "npr.org", "apnews.com", "usatoday.com", "nbcnews.com", "cbsnews.com", "abcnews.go.com", "bloomberg.com", "politico.com", "axios.com", "foxnews.com", "latimes.com", "nasdaq.com", "marketwatch.com"],
  GB: ["bbc.com", "theguardian.com", "sky.com", "ft.com", "economist.com"],
  IN: ["thehindu.com", "hindustantimes.com", "ndtv.com", "indianexpress.com", "livemint.com", "indiatimes.com", "moneycontrol.com", "business-standard.com"],
  AU: ["abc.net.au", "smh.com.au", "theaustralian.com.au"],
  CA: ["cbc.ca", "globalnews.ca", "theglobeandmail.com"],
  SG: ["straitstimes.com", "channelnewsasia.com"],
  CN: ["scmp.com", "xinhuanet.com", "globaltimes.cn"],
  JP: ["japantimes.co.jp", "nikkei.com", "nhk.or.jp"],
  RU: ["tass.com", "rt.com"],
  UA: ["kyivindependent.com", "ukrinform.net"],
  IL: ["timesofisrael.com", "haaretz.com", "jpost.com"],
};

/** True when the publisher looks local to `code` (country field, TLD, or a known local outlet). */
export function isLocalPublisher(
  code: string | null,
  publisherCountry: string | null,
  domain: string,
): boolean {
  const info = getCountry(code);
  if (!info) return false;
  if (publisherCountry) {
    const pc = publisherCountry.trim().toLowerCase();
    if (pc === info.code.toLowerCase() || pc === info.name.toLowerCase()) return true;
  }
  const host = domain.toLowerCase();
  if (info.tlds.some((tld) => host.endsWith(tld))) return true;
  return (LOCAL_OUTLETS[info.code] ?? []).some((d) => host === d || host.endsWith(`.${d}`));
}
