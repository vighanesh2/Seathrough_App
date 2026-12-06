"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2 } from "lucide-react";
import { ArchitectureOverview } from "@/components/vibe-know/ArchitectureOverview";
import { NodeInspector } from "@/components/vibe-know/NodeInspector";
import { RepoLessonPanel } from "@/components/vibe-know/RepoLessonPanel";
import { TableInspector } from "@/components/vibe-know/TableInspector";
import {
  ViewSidebar,
  type VibeKnowPanelId,
} from "@/components/vibe-know/ViewSidebar";
import { Button } from "@/components/ui/button";
import { toUserFacingError } from "@/lib/errors/userFacing";
import { requestVibeKnowMap } from "@/lib/vibe-know/client";
import type {
  VibeKnowLayerId,
  VibeKnowMap,
  VibeKnowViewId,
} from "@/lib/vibe-know/types";
import { INSPECT_CHIP } from "@/lib/smart-tutor/chrome";
import { cn } from "@/lib/utils";

function isMapView(id: VibeKnowPanelId): id is VibeKnowViewId {
  return id !== "lesson";
}

export function VibeKnowWorkspace() {
  const [repoUrl, setRepoUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [map, setMap] = useState<VibeKnowMap | null>(null);
  const [activeId, setActiveId] = useState<VibeKnowLayerId | null>(null);
  const [activeTableId, setActiveTableId] = useState<string | null>(null);
  const [panelId, setPanelId] = useState<VibeKnowPanelId>("system");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    const value = repoUrl.trim();
    if (!value) {
      setError("Paste a public GitHub URL or owner/repo.");
      return;
    }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    setError(null);
    setMap(null);
    setActiveId(null);
    setActiveTableId(null);
    setPanelId("system");
    try {
      const next = await requestVibeKnowMap(value, ac.signal);
      setMap(next);
      setActiveId(next.startHere);
      setActiveTableId(next.databaseSchema.tables[0]?.id ?? null);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError(toUserFacingError(err, "Couldn't map that repository."));
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setBusy(false);
    }
  }

  function changePanel(id: VibeKnowPanelId) {
    setPanelId(id);
    if (!map || id === "lesson") return;
    if (id === "database") {
      if (
        !activeTableId ||
        !map.databaseSchema.tables.some((t) => t.id === activeTableId)
      ) {
        setActiveTableId(map.databaseSchema.tables[0]?.id ?? null);
      }
      return;
    }
    const view = map.views.find((v) => v.id === id);
    if (!view?.nodeIds.length) {
      setActiveId(null);
      return;
    }
    if (!activeId || !view.nodeIds.includes(activeId)) {
      setActiveId(view.nodeIds[0]!);
    }
  }

  const viewId: VibeKnowViewId = isMapView(panelId) ? panelId : "system";
  const inspector =
    map && activeId ? map.inspectors[activeId] ?? null : null;
  const selectedTable =
    map && activeTableId
      ? map.databaseSchema.tables.find((t) => t.id === activeTableId) ?? null
      : null;

  return (
    <div className="fixed inset-0 flex flex-col bg-[#f4f4f6] font-[family-name:var(--font-geist)] text-[#16161a]">
      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start p-3">
        <div className="pointer-events-auto">
          <Button
            type="button"
            variant="outline"
            size="sm"
            asChild
            className={cn("gap-1.5", INSPECT_CHIP)}
          >
            <Link href="/" aria-label="Back to home">
              <ArrowLeft className="size-3.5" />
              <span className="hidden sm:inline">Back</span>
            </Link>
          </Button>
        </div>
      </header>

      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden pt-14">
        {!map ? (
          <div className="mx-auto w-full max-w-3xl overflow-y-auto px-4 py-6 sm:px-6">
            <p className="text-[11px] font-semibold tracking-[0.14em] text-[#52525b] uppercase">
              Vibe Know
            </p>
            <h1 className="mt-2 text-[28px] font-semibold tracking-[-0.03em]">
              How your app fits together
            </h1>
            <p className="mt-2 max-w-xl text-[14px] leading-5 text-[#71717a]">
              Paste a public GitHub repo. Explore the map, then ask for a
              whiteboard lesson about any part of it.
            </p>

            <form
              onSubmit={(e) => void submit(e)}
              className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-stretch"
            >
              <input
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/owner/repo or owner/repo"
                disabled={busy}
                className="h-12 min-w-0 flex-1 rounded-2xl border border-[#e4e4e7] bg-white px-4 text-[14px] outline-none placeholder:text-[#a1a1aa] focus:border-[#16161a] focus:ring-2 focus:ring-[#16161a]/10 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={busy || !repoUrl.trim()}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-[#16161a] px-6 text-[14px] font-medium text-white transition hover:bg-[#2a2a2e] disabled:opacity-40"
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {busy ? "Mapping…" : "Show me"}
              </button>
            </form>

            {error ? (
              <p
                role="alert"
                className="mt-3 rounded-lg border border-[#f3d4d4] bg-[#fdf3f3] px-3 py-2 text-[13px] text-[#c24545]"
              >
                {error}
              </p>
            ) : null}

            {busy ? (
              <p className="mt-8 text-center text-[14px] text-[#71717a]">
                Building a live map of the main pieces…
              </p>
            ) : null}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col px-3 pb-3 pt-2 sm:px-4">
            <form
              onSubmit={(e) => void submit(e)}
              className="mb-3 flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center"
            >
              <p className="shrink-0 text-[12px] font-semibold tracking-[0.08em] text-[#71717a] uppercase">
                Vibe Know
              </p>
              <input
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/owner/repo"
                disabled={busy}
                className="h-9 min-w-0 flex-1 rounded-xl border border-[#e4e4e7] bg-white px-3 text-[13px] outline-none focus:border-[#16161a] disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={busy || !repoUrl.trim()}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#16161a] px-4 text-[13px] font-medium text-white disabled:opacity-40"
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
                Remap
              </button>
            </form>

            {error ? (
              <p
                role="alert"
                className="mb-2 rounded-lg border border-[#f3d4d4] bg-[#fdf3f3] px-3 py-2 text-[13px] text-[#c24545]"
              >
                {error}
              </p>
            ) : null}

            <div className="mb-2 flex gap-1 overflow-x-auto sm:hidden">
              {map.views.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => changePanel(v.id)}
                  className={cn(
                    "shrink-0 rounded-md px-2.5 py-1.5 text-[12px] font-medium",
                    panelId === v.id
                      ? "bg-[#171717] text-white"
                      : "bg-white text-[#525252] ring-1 ring-[#e4e4e7]",
                  )}
                >
                  {v.id === "system"
                    ? "System"
                    : v.id === "dataflow"
                      ? "Data flow"
                      : v.id === "database"
                        ? "Database"
                        : v.id === "dependency"
                          ? "Deps"
                          : "Security"}
                </button>
              ))}
              <button
                type="button"
                onClick={() => changePanel("lesson")}
                className={cn(
                  "shrink-0 rounded-md px-2.5 py-1.5 text-[12px] font-medium",
                  panelId === "lesson"
                    ? "bg-[#171717] text-white"
                    : "bg-white text-[#525252] ring-1 ring-[#e4e4e7]",
                )}
              >
                Lesson
              </button>
            </div>

            <div className="flex min-h-0 flex-1 overflow-hidden rounded-2xl border border-[#e4e4e7] bg-white">
              <div className="hidden w-[200px] shrink-0 sm:block">
                <ViewSidebar
                  views={map.views}
                  panelId={panelId}
                  onPanelChange={changePanel}
                  fullName={map.fullName}
                />
              </div>

              {panelId === "lesson" ? (
                <div className="min-h-0 min-w-0 flex-1">
                  <RepoLessonPanel map={map} />
                </div>
              ) : (
                <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-row">
                  <div className="min-h-0 min-w-0 flex-1 border-[#e8e8e8] lg:border-r">
                    <ArchitectureOverview
                      fullName={map.fullName}
                      layers={map.layers}
                      edges={map.edges}
                      views={map.views}
                      viewId={viewId}
                      onViewChange={(id) => changePanel(id)}
                      stories={map.stories}
                      activeId={activeId}
                      onSelect={setActiveId}
                      startHere={map.startHere}
                      databaseSchema={map.databaseSchema}
                      selectedTableId={activeTableId}
                      onSelectTable={setActiveTableId}
                    />
                  </div>
                  <div className="min-h-0 w-full shrink-0 overflow-y-auto border-t border-[#e8e8e8] lg:w-[280px] lg:border-t-0">
                    {viewId === "database" ? (
                      <TableInspector
                        table={selectedTable}
                        fullName={map.fullName}
                        refName={map.ref}
                        onClose={() => setActiveTableId(null)}
                      />
                    ) : (
                      <NodeInspector
                        inspector={inspector}
                        fullName={map.fullName}
                        refName={map.ref}
                        onClose={() => setActiveId(null)}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
