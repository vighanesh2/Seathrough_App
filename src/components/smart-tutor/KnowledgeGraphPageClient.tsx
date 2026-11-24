"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { KnowledgeGraphCanvas } from "@/components/smart-tutor/KnowledgeGraphCanvas";
import { fetchSmartTutorKnowledgeGraph } from "@/lib/voice-tutor/knowledgeGraphClient";
import type { KnowledgeGraphPayload } from "@/lib/graph-rag/types";
import { smartTutorHref } from "@/lib/smart-tutor/tutorStyle";

export function KnowledgeGraphPageClient() {
  const search = useSearchParams();
  const sessionId = search.get("sessionId")?.trim() || "";
  const { accessToken, user } = useAuth();
  const [graph, setGraph] = useState<KnowledgeGraphPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    void fetchSmartTutorKnowledgeGraph({
      sessionId: sessionId || null,
      accessToken,
      includeCurriculum: true,
      signal: ac.signal,
    })
      .then((payload) => {
        if (ac.signal.aborted) return;
        setGraph(payload);
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted) return;
        setError(
          err instanceof Error
            ? err.message
            : "Couldn't load the knowledge graph.",
        );
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [sessionId, accessToken]);

  const subtitle = useMemo(() => {
    if (sessionId) return `Session ${sessionId}`;
    if (user) {
      return "Curriculum map — open from a live Smart Tutor session for session nodes";
    }
    return "Curriculum map";
  }, [sessionId, user]);

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f4f8fb_0%,#eef4f8_100%)] px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#7a8fa3]">
              Smart Tutor
            </p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-[#17324a]">
              Knowledge Graph
            </h1>
            <p className="mt-1 text-sm text-[#5a7388]">{subtitle}</p>
          </div>
          <Link
            href={smartTutorHref()}
            className="rounded-lg border border-[#c9dae8] bg-white px-3 py-2 text-sm font-medium text-[#17324a] hover:bg-[#f7fafc]"
          >
            Back to Smart Tutor
          </Link>
        </div>

        {loading ? (
          <p className="rounded-xl border border-[#d7e2ec] bg-white px-4 py-8 text-sm text-[#5a7388]">
            Loading graph…
          </p>
        ) : error ? (
          <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-8 text-sm text-red-800">
            {error}
          </p>
        ) : graph && graph.nodes.length > 0 ? (
          <KnowledgeGraphCanvas nodes={graph.nodes} edges={graph.edges} />
        ) : (
          <p className="rounded-xl border border-[#d7e2ec] bg-white px-4 py-8 text-sm text-[#5a7388]">
            {graph?.emptyReason ||
              "No graph yet — keep talking with Smart Tutor and concepts will appear here."}
          </p>
        )}
      </div>
    </main>
  );
}
