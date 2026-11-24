import type { Metadata } from "next";

/** Production origin. Every canonical, sitemap and social URL is built from this. */
export const SITE_URL = "https://seethroughus.com";
export const SITE_NAME = "SeeThrough";
/** Brand alternate for Google site-name / WebSite JSON-LD. */
export const SITE_ALTERNATE_NAME = "SeeThroughUS";
export const SITE_TAGLINE = "Your AI Visual Learning Companion";
/** Blue link title shown in Google search results. */
export const SITE_TITLE =
  "SeeThrough – Your AI Visual Learning Companion";
/** Meta description / Google snippet. */
export const SITE_DESCRIPTION =
  "Understand anything, not just read about it. Explore complex topics through interactive visual explanations, diagrams and AI-powered tutoring.";
export const SITE_OG_TITLE = "SeeThrough | Don't Just Read. Understand.";
export const SITE_OG_DESCRIPTION =
  "Learn anything through AI-powered visual explanations.";
export const SITE_KEYWORDS = [
  "SeeThrough",
  "SeeThroughUS",
  "SeeThrough US",
  "SeeThrough AI",
  "AI visual learning",
  "AI whiteboard tutor",
  "AI study tool",
] as const;

/** Public social profiles (footer icons + JSON-LD sameAs). */
export const SITE_SOCIAL = [
  {
    id: "youtube",
    label: "YouTube",
    href: "https://www.youtube.com/@SeeThrough-g8k",
  },
  {
    id: "instagram",
    label: "Instagram",
    href: "https://www.instagram.com/seethrough_io/",
  },
  {
    id: "tiktok",
    label: "TikTok",
    href: "https://www.tiktok.com/@seethrough737",
  },
] as const;

export const SITE_SAME_AS = SITE_SOCIAL.map((s) => s.href);

/** Routes we want in search results (and in sitemap.xml). Keep in sync with public products. */
export const INDEXABLE_ROUTES = [
  { path: "/", priority: 1, changeFrequency: "weekly" },
  { path: "/smart-tutor", priority: 0.9, changeFrequency: "weekly" },
  { path: "/news", priority: 0.9, changeFrequency: "daily" },
  { path: "/lessons", priority: 0.8, changeFrequency: "weekly" },
  { path: "/system-design", priority: 0.8, changeFrequency: "weekly" },
  { path: "/vibe-coder", priority: 0.7, changeFrequency: "monthly" },
  { path: "/browser", priority: 0.7, changeFrequency: "monthly" },
] as const;

/** For internal, experimental, retired or per-user pages: keep them out of the index. */
export const NO_INDEX: Metadata["robots"] = { index: false, follow: true };

/**
 * Metadata for an indexable page. Sets the canonical URL and repeats the title and
 * description into Open Graph and Twitter, since a page-level `openGraph` replaces the
 * root one wholesale (shallow merge). Social images come from the root
 * opengraph-image / twitter-image files.
 */
export function pageMetadata({
  title,
  description,
  path,
}: {
  title: string;
  description: string;
  path: string;
}): Metadata {
  const socialTitle = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`;
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      url: path,
      title: socialTitle,
      description,
      locale: "en_US",
      images: [{ ...SOCIAL_IMAGE, url: "/opengraph-image" }],
    },
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description,
      images: [{ ...SOCIAL_IMAGE, url: "/twitter-image" }],
    },
  };
}

/** Matches src/app/opengraph-image.tsx; repeated here because page-level openGraph drops the file-based image. */
const SOCIAL_IMAGE = {
  width: 1200,
  height: 630,
  alt: `${SITE_NAME} – ${SITE_TAGLINE}`,
};

/** Serialize JSON-LD safely for a <script> tag (escapes `<` per Next.js guidance). */
export function jsonLd(data: unknown): { __html: string } {
  return { __html: JSON.stringify(data).replace(/</g, "\\u003c") };
}
