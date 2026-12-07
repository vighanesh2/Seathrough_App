"use client";

import { cn } from "@/lib/utils";

export type VibeKnowNavId =
  | "repo"
  | "brief"
  | "users"
  | "intake-features"
  | "overview"
  | `feature:${string}`
  | `check:${string}`;

export type VibeKnowNavItem = {
  id: VibeKnowNavId;
  label: string;
  /** Soft indent for feature / check children. */
  depth?: 0 | 1 | 2;
};

type Props = {
  items: VibeKnowNavItem[];
  activeId: VibeKnowNavId;
  onNavigate: (id: VibeKnowNavId) => void;
  repoLabel?: string;
};

export function VibeKnowFlowSidebar({
  items,
  activeId,
  onNavigate,
  repoLabel,
}: Props) {
  return (
    <aside className="flex h-full min-h-0 w-[220px] shrink-0 flex-col border-r border-[#e9e9e7] bg-[#f7f6f3]">
      {repoLabel ? (
        <div className="border-b border-[#e9e9e7] px-3 py-3">
          <p className="truncate text-[12px] text-[#37352f]" title={repoLabel}>
            {repoLabel}
          </p>
        </div>
      ) : null}
      <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-2" aria-label="Progress">
        {items.map((item) => {
          const active = item.id === activeId;
          const depth = item.depth ?? 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex w-full items-center rounded-[4px] px-2 py-1.5 text-left text-[13px] transition",
                depth === 1 && "pl-4",
                depth === 2 && "pl-6",
                active
                  ? "bg-[#e8e7e4] font-medium text-[#191918]"
                  : "font-normal text-[#3f3e3b] hover:bg-[#efefee] hover:text-[#191918]",
              )}
            >
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
