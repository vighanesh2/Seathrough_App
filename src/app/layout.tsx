import type { Metadata } from "next";
import { Geist, IBM_Plex_Mono, Inter, Newsreader } from "next/font/google";
import localFont from "next/font/local";
import { Analytics } from "@vercel/analytics/next";
import { AuthProvider } from "@/components/AuthProvider";
import { GithubInstallReturn } from "@/components/vibe-coder/GithubInstallReturn";
import { QuestionAccessProvider } from "@/components/usage/QuestionAccess";
import { PageTransition } from "@/components/site/PageTransition";
import { TutorLaunchOverlay } from "@/components/site/TutorLaunchOverlay";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  SITE_DESCRIPTION,
  SITE_KEYWORDS,
  SITE_NAME,
  SITE_OG_DESCRIPTION,
  SITE_OG_TITLE,
  SITE_TITLE,
  SITE_URL,
} from "@/lib/seo";
import "./globals.css";

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

// Keep Newsreader queries simple — Turbopack breaks on multi-weight + italic
// google font maps ("queries have exactly one entry").
const newsreader = Newsreader({
  subsets: ["latin"],
  variable: "--font-newsreader",
  weight: "400",
});

// Self-hosted so Vercel/Turbopack builds do not depend on fonts.gstatic.com
// (next/font/google Fraunces was failing deploy with misleading "module not found").
const fraunces = localFont({
  src: "./fonts/Fraunces-Variable.ttf",
  variable: "--font-fraunces",
  display: "swap",
  weight: "100 900",
});

const ibmPlexMono = IBM_Plex_Mono({
  variable: "--font-ibm-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_TITLE,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  keywords: [...SITE_KEYWORDS],
  applicationName: SITE_NAME,
  category: "education",
  robots: {
    index: true,
    follow: true,
  },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    url: "/",
    title: SITE_OG_TITLE,
    description: SITE_OG_DESCRIPTION,
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_OG_TITLE,
    description: SITE_OG_DESCRIPTION,
  },
  icons: {
    icon: [{ url: "/SeeThrough_logo.png", type: "image/png" }],
    apple: [{ url: "/SeeThrough_logo.png", type: "image/png" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={cn(
        "h-full antialiased",
        geist.variable,
        inter.variable,
        newsreader.variable,
        fraunces.variable,
        ibmPlexMono.variable,
      )}
    >
      <body className="flex min-h-full flex-col font-sans text-ink">
        <AuthProvider>
          <QuestionAccessProvider>
            <TooltipProvider delayDuration={200}>
              <GithubInstallReturn />
              <PageTransition>{children}</PageTransition>
              {/* Outside PageTransition: its transform would break position: fixed. */}
              <TutorLaunchOverlay />
            </TooltipProvider>
          </QuestionAccessProvider>
        </AuthProvider>
        <Analytics />
      </body>
    </html>
  );
}
