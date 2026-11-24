import type { Metadata } from "next";
import { MarketingHome } from "@/components/site/MarketingHome";
import {
  SITE_ALTERNATE_NAME,
  SITE_DESCRIPTION,
  SITE_KEYWORDS,
  SITE_NAME,
  SITE_OG_DESCRIPTION,
  SITE_OG_TITLE,
  SITE_SAME_AS,
  SITE_TITLE,
  SITE_URL,
  jsonLd,
  pageMetadata,
} from "@/lib/seo";

const base = pageMetadata({
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  path: "/",
});

export const metadata: Metadata = {
  ...base,
  title: { absolute: SITE_TITLE },
  keywords: [...SITE_KEYWORDS],
  robots: {
    index: true,
    follow: true,
  },
  openGraph: {
    ...base.openGraph,
    title: SITE_OG_TITLE,
    description: SITE_OG_DESCRIPTION,
  },
};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: SITE_NAME,
      alternateName: SITE_ALTERNATE_NAME,
      url: SITE_URL,
      logo: `${SITE_URL}/SeeThrough_logo.png`,
      sameAs: [...SITE_SAME_AS],
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: SITE_NAME,
      alternateName: SITE_ALTERNATE_NAME,
      url: SITE_URL,
      publisher: { "@id": `${SITE_URL}/#organization` },
      inLanguage: "en-US",
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${SITE_URL}/#app`,
      name: SITE_NAME,
      alternateName: SITE_ALTERNATE_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      applicationCategory: "EducationalApplication",
      operatingSystem: "Web",
      publisher: { "@id": `${SITE_URL}/#organization` },
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      featureList: [
        "Voice AI tutor that explains out loud",
        "Draws diagrams on a whiteboard while it explains",
        "Physics figures and 3D models",
        "System design diagrams",
        "Explains the code in your GitHub repo",
      ],
    },
  ],
};

export default function HomePage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLd(structuredData)}
      />
      <MarketingHome />
    </>
  );
}
