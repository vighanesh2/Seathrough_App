"use client";

import {
  Database,
  GitBranch,
  LayoutDashboard,
  Presentation,
  Shield,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import type { VibeKnowView, VibeKnowViewId } from "@/lib/vibe-know/types";
import { cn } from "@/lib/utils";

export type VibeKnowPanelId = VibeKnowViewId | "lesson";

const VIEW_ICON: Record<VibeKnowViewId, LucideIcon> = {
  system: LayoutDashboard,
  dataflow: Waypoints,
  database: Database,
  dependency: GitBranch,
  security: Shield,
};

const VIEW_LABEL: Record<VibeKnowViewId, string> = {
  system: "System",
  dataflow: "Data flow",
  database: "Database",
  dependency: "Dependencies",
  security: "Security",
};

type Props = {
  views: VibeKnowView[];
  panelId: VibeKnowPanelId;
  onPanelChange: (id: VibeKnowPanelId) => void;
  fullName: string;
};

export function ViewSidebar({
  views,
  panelId,
  onPanelChange,
  fullName,
}: Props) {
  const repo = fullName.includes("/")
    ? fullName.split("/").slice(1).join("/")
    : fullName;

  return (
    <aside className="flex h-full min-h-0 w-full flex-col border-r border-[#e8e8e8] bg-[#fafafa]">
      <div className="border-b border-[#e8e8e8] px-3 py-3">
        <p className="truncate text-[12px] font-medium text-[#171717]">{repo}</p>
      </div>

      <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-2" aria-label="Vibe Know panels">
        <p className="px-2 pb-1.5 text-[11px] font-medium text-[#737373]">
          Views
        </p>
        {views.map((view) => {
          const active = panelId === view.id;
          const Icon = VIEW_ICON[view.id];
          return (
            <button
              key={view.id}
              type="button"
              onClick={() => onPanelChange(view.id)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition",
                active
                  ? "bg-[#ebebeb] font-medium text-[#171717]"
                  : "font-normal text-[#525252] hover:bg-[#f0f0f0]",
              )}
            >
              <Icon
                className={cn(
                  "size-3.5 shrink-0",
                  active ? "text-[#171717]" : "text-[#737373]",
                )}
                strokeWidth={1.75}
              />
              <span className="truncate">{VIEW_LABEL[view.id]}</span>
            </button>
          );
        })}

        <p className="px-2 pb-1.5 pt-3 text-[11px] font-medium text-[#737373]">
          Learn
        </p>
        <button
          type="button"
          onClick={() => onPanelChange("lesson")}
          aria-current={panelId === "lesson" ? "page" : undefined}
          className={cn(
            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition",
            panelId === "lesson"
              ? "bg-[#ebebeb] font-medium text-[#171717]"
              : "font-normal text-[#525252] hover:bg-[#f0f0f0]",
          )}
        >
          <Presentation
            className={cn(
              "size-3.5 shrink-0",
              panelId === "lesson" ? "text-[#171717]" : "text-[#737373]",
            )}
            strokeWidth={1.75}
          />
          <span className="truncate">Whiteboard lesson</span>
        </button>
      </nav>
    </aside>
  );
}
