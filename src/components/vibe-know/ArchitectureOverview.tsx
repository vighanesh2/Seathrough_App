"use client";

import { FolderGit2, Pause, Play } from "lucide-react";
import { DatabaseSchemaCanvas } from "@/components/vibe-know/DatabaseSchemaCanvas";
import {
  SystemMapCanvas,
  useStoryPlayer,
} from "@/components/vibe-know/SystemMapCanvas";
import { FRIENDLY_TITLE } from "@/lib/vibe-know/friendly";
import type {
  VibeKnowDatabaseSchema,
  VibeKnowEdge,
  VibeKnowLayer,
  VibeKnowLayerId,
  VibeKnowStory,
  VibeKnowView,
  VibeKnowViewId,
} from "@/lib/vibe-know/types";
import { cn } from "@/lib/utils";

type Props = {
  fullName: string;
  layers: VibeKnowLayer[];
  edges: VibeKnowEdge[];
  views: VibeKnowView[];
  viewId: VibeKnowViewId;
  onViewChange: (id: VibeKnowViewId) => void;
  stories: VibeKnowStory[];
  activeId: VibeKnowLayerId | null;
  onSelect: (id: VibeKnowLayerId) => void;
  startHere: VibeKnowLayerId | null;
  databaseSchema: VibeKnowDatabaseSchema;
  selectedTableId: string | null;
  onSelectTable: (id: string) => void;
};

export function ArchitectureOverview({
  fullName,
  layers,
  edges,
  views,
  viewId,
  onViewChange,
  stories,
  activeId,
  onSelect,
  startHere,
  databaseSchema,
  selectedTableId,
  onSelectTable,
}: Props) {
  const { playingStoryId, playStep, play, stop } = useStoryPlayer(
    stories,
    onSelect,
  );
  const view = views.find((v) => v.id === viewId);
  const hint = startHere
    ? `Not sure? Hit play on a story, or try ${FRIENDLY_TITLE[startHere]}.`
    : "Hit play on a story to watch a path through your app.";
  const isDatabase = viewId === "database";

  function toggleStory(id: string) {
    if (playingStoryId === id) {
      stop();
      return;
    }
    onViewChange("system");
    play(id);
  }

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e8e8e8] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <FolderGit2 className="size-3.5 shrink-0 text-[#737373]" />
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-[#171717]">
              {fullName}
            </p>
            {view ? (
              <p className="truncate text-[11px] text-[#737373]">{view.title}</p>
            ) : null}
          </div>
        </div>
      </div>

      {viewId === "system" && stories.length > 0 ? (
        <div className="border-b border-[#e8e8e8] px-3 py-2.5 sm:px-4">
          <p className="text-[11px] font-medium text-[#737373]">Watch a story</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {stories.map((s) => {
              const on = playingStoryId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggleStory(s.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition",
                    on
                      ? "bg-[#171717] text-white"
                      : "bg-[#f0f0f0] text-[#525252] hover:bg-[#e8e8e8]",
                  )}
                >
                  {on ? (
                    <Pause className="size-3.5" />
                  ) : (
                    <Play className="size-3.5" />
                  )}
                  {s.label}
                </button>
              );
            })}
            {playingStoryId ? (
              <button
                type="button"
                onClick={stop}
                className="rounded-full px-3 py-1.5 text-[12px] font-medium text-[#71717a] hover:bg-[#f4f4f5]"
              >
                Stop
              </button>
            ) : null}
          </div>
          <p className="mt-2 text-[12px] text-[#71717a]">
            {playingStoryId
              ? (stories.find((s) => s.id === playingStoryId)?.hint ?? hint)
              : hint}
          </p>
        </div>
      ) : null}

      <div className="min-h-0 flex-1">
        {isDatabase ? (
          <DatabaseSchemaCanvas
            schema={databaseSchema}
            selectedTableId={selectedTableId}
            onSelectTable={onSelectTable}
          />
        ) : (
          <SystemMapCanvas
            layers={layers}
            edges={edges}
            views={views}
            viewId={viewId}
            stories={stories}
            activeId={activeId}
            onSelect={onSelect}
            playingStoryId={viewId === "system" ? playingStoryId : null}
            playStep={playStep}
          />
        )}
      </div>
    </section>
  );
}
