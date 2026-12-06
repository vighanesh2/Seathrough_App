import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { VibeKnowWorkspace } from "@/components/vibe-know/VibeKnowWorkspace";
import { vibeKnowMode } from "@/modules/vibe-know/mode";

export const metadata: Metadata = pageMetadata({
  title: vibeKnowMode.metaTitle,
  description: vibeKnowMode.metaDescription,
  path: "/vibe-know",
});

export default function VibeKnowPage() {
  return <VibeKnowWorkspace />;
}
