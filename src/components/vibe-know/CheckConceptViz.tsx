"use client";

import { useEffect, useState } from "react";
import type { VibeKnowCheckPicture } from "@/lib/vibe-know/checkTypes";
import { cn } from "@/lib/utils";

export function CheckConceptViz({
  picture,
  className,
}: {
  picture: VibeKnowCheckPicture;
  className?: string;
}) {
  const rows = picture.rows;
  const [active, setActive] = useState(0);

  useEffect(() => {
    setActive(0);
    if (rows.length < 2) return;
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    const id = window.setInterval(() => {
      setActive((i) => (i + 1) % rows.length);
    }, 2200);
    return () => window.clearInterval(id);
  }, [rows]);

  return (
    <div className={cn("border-y border-[#e9e9e7] py-4", className)}>
      <p className="text-[13px] font-medium text-[#37352f]">Picture it</p>
      <div className="mt-3 space-y-2">
        {rows.map((row, i) => {
          const on = i === active || rows.length === 1;
          return (
            <div
              key={`${row.left}-${row.right}-${i}`}
              className={cn(
                "flex items-center gap-2 transition-opacity duration-300",
                on ? "opacity-100" : "opacity-35",
              )}
            >
              <Chip tone={row.tone} active={on}>
                {row.left}
              </Chip>
              <span className="shrink-0 text-[13px] text-[#b4b2ae]" aria-hidden>
                →
              </span>
              <span
                className={cn(
                  "min-w-0 text-[13px]",
                  row.tone === "bad" && "text-[#c4554d]",
                  row.tone === "good" && "text-[#0f7b6c]",
                  row.tone === "neutral" && "text-[#787774]",
                )}
              >
                {row.right}
              </span>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-[13px] leading-5 text-[#787774]">
        {picture.caption}
      </p>
    </div>
  );
}

function Chip({
  children,
  tone,
  active,
}: {
  children: string;
  tone: VibeKnowCheckPicture["rows"][number]["tone"];
  active: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-block max-w-[70%] truncate rounded border px-2.5 py-1 font-mono text-[12px] leading-5 transition-colors duration-300",
        tone === "bad" &&
          (active
            ? "border-[#e8c4c0] bg-[#fdf6f5] text-[#c4554d]"
            : "border-[#e9e9e7] bg-[#f7f6f3] text-[#787774]"),
        tone === "good" &&
          (active
            ? "border-[#c5ddd6] bg-[#f2f9f6] text-[#0f7b6c]"
            : "border-[#e9e9e7] bg-[#f7f6f3] text-[#787774]"),
        tone === "neutral" && "border-[#e9e9e7] bg-white text-[#37352f]",
      )}
    >
      {children}
    </span>
  );
}
