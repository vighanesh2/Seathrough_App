/**
 * News pipeline types. The pipeline mirrors the workflow:
 *   question → intent → live search → filter + rank → cross-verify → RAG notes
 */

/** Google News RSS is the only news source. */
export type NewsProviderId = "google-news";

/** Step 2 — what the student is asking for. */
export type NewsIntent = {
  question: string;
  /** Search phrase without filler ("nasdaq", "ukraine ceasefire"). "" = general headlines. */
  query: string;
  /** Distinctive words used to judge relevance. */
  keywords: string[];
  /** ISO 3166-1 alpha-2 (upper case) of the place the story or reader is about; null = global. */
  country: string | null;
  /** Google topic section when the question is only a section word ("business"); else null. */
  section: string | null;
  /** Freshness window, 1..168 hours. */
  timeframeHours: number;
  /** "right now" / "breaking" style asks. */
  wantsLatest: boolean;
  via: "model" | "rules";
};

/** One article as a provider returned it (step 3). */
export type NewsArticle = {
  title: string;
  /** Link to read it. Google News links redirect to the publisher. */
  url: string;
  /** Outlet name ("Reuters"), or its domain when the provider gives no name. */
  publisher: string;
  /** Outlet's own domain ("reuters.com"), used for credibility and independence. */
  domain: string;
  /** ISO timestamp, or null when the provider did not say. */
  publishedAt: string | null;
  /** Description / snippet; "" when the provider only gives headlines. */
  excerpt: string;
  /** Hero photo on the publisher page (og:image), when the article was read. */
  imageUrl?: string;
  providers: NewsProviderId[];
  /** Publisher country (ISO code or name) when the provider reports one. */
  country: string | null;
};

/** Step 4 — an article with its ranking signals. */
export type RankedArticle = NewsArticle & {
  relevance: number;
  credibility: number;
  recency: number;
  local: number;
  score: number;
  ageHours: number | null;
};

export type VerificationLevel = "confirmed" | "corroborated" | "single-source";

/** Step 5 — articles about the same event, compared across independent outlets. */
export type NewsStory = {
  id: number;
  headline: string;
  articles: RankedArticle[];
  /** Distinct outlets (by registrable domain), best first. */
  outlets: string[];
  level: VerificationLevel;
  latestAt: string | null;
  score: number;
  /** Plain-language note when outlets report different figures; "" otherwise. */
  figureNote: string;
};

export type ProviderReport = {
  id: NewsProviderId;
  /** Articles returned (before filtering). */
  count: number;
  ms: number;
  /** Set when the provider was skipped or failed. */
  note?: string;
};

export type NewsEvidence = {
  intent: NewsIntent;
  fetchedAt: string;
  /** Stories kept for the tutor, best first. */
  stories: NewsStory[];
  /** Flat list of kept articles in story order. */
  articles: RankedArticle[];
  providers: ProviderReport[];
  /** True when too little fresh coverage existed and the window was widened. */
  windowWidened: boolean;
  /** The freshness window actually applied, in hours. */
  windowHours: number;
  /** How many kept articles have the publisher's own text, not just a headline. */
  articlesWithText: number;
};

export type NewsProvider = {
  id: NewsProviderId;
  /** Reason it can't run (e.g. missing key), or null when ready. */
  unavailable(intent: NewsIntent): string | null;
  search(intent: NewsIntent, signal: AbortSignal): Promise<NewsArticle[]>;
};

/** A provider answered with an error (HTTP status when known). */
export class NewsProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "NewsProviderError";
  }
}
