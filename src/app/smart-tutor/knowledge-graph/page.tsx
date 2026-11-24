import { Suspense } from "react";
import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { KnowledgeGraphPageClient } from "@/components/smart-tutor/KnowledgeGraphPageClient";

export const metadata: Metadata = pageMetadata({
  title: "Knowledge Graph · Smart Tutor",
  description:
    "Explore the Smart Tutor knowledge graph — curriculum concepts and session notes grounded with GraphRAG.",
  path: "/smart-tutor/knowledge-graph",
});

export default function SmartTutorKnowledgeGraphPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[linear-gradient(180deg,#f4f8fb_0%,#eef4f8_100%)] px-4 py-8">
          <p className="text-sm text-[#5a7388]">Loading graph…</p>
        </main>
      }
    >
      <KnowledgeGraphPageClient />
    </Suspense>
  );
}
