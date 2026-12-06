"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, ExternalLink, X } from "lucide-react";
import type { VibeKnowInspector } from "@/lib/vibe-know/types";
import { cn } from "@/lib/utils";

type Props = {
  inspector: VibeKnowInspector | null;
  fullName: string | null;
  refName?: string;
  onClose: () => void;
};

function githubFileUrl(fullName: string, refName: string, path: string) {
  return `https://github.com/${fullName}/blob/${refName}/${path}`;
}

export function NodeInspector({
  inspector,
  fullName,
  refName = "main",
  onClose,
}: Props) {
  const [more, setMore] = useState(false);

  useEffect(() => {
    setMore(false);
  }, [inspector?.id]);

  if (!inspector) {
    return (
      <aside className="flex h-full min-h-[18rem] flex-col justify-center bg-white px-6 py-8 text-center">
        <p className="text-[15px] font-semibold text-[#0f172a]">Pick a station</p>
        <p className="mt-2 text-[13px] leading-5 text-[#64748b]">
          Click a node on the map — or play a story and we’ll stop on each piece.
        </p>
      </aside>
    );
  }

  return (
    <aside className="flex h-full min-h-[18rem] flex-col overflow-hidden bg-white">
      <div className="flex items-start justify-between gap-3 border-b border-[#e8e8e8] px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-[#737373]">Tour stop</p>
          <p className="mt-0.5 text-[15px] font-medium tracking-[-0.01em] text-[#171717]">
            {inspector.title}
          </p>
          <p className="mt-0.5 text-[12px] text-[#737373]">{inspector.tech}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-lg p-1.5 text-[#64748b] transition hover:bg-white hover:text-[#0f172a]"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {!inspector.detected ? (
          <p className="text-[13px] text-[#94a3b8]">
            We didn’t find this piece in the repo snapshot.
          </p>
        ) : (
          <div className="space-y-4">
            <p className="text-[14px] leading-5 text-[#334155]">{inspector.what}</p>

            <div className="rounded-xl border border-[#e4e4e7] bg-[#fafafa] px-3 py-2.5">
              <p className="text-[11px] font-semibold tracking-[0.06em] text-[#71717a] uppercase">
                If you change this
              </p>
              <p className="mt-1 text-[13px] leading-5 text-[#3f3f46]">
                {inspector.breaks}
              </p>
            </div>

            <div>
              <p className="text-[11px] font-semibold tracking-[0.06em] text-[#94a3b8] uppercase">
                Open these files
              </p>
              {inspector.sourceFiles.length && fullName ? (
                <ul className="mt-1.5 space-y-1.5">
                  {inspector.sourceFiles.map((path) => (
                    <li key={path}>
                      <a
                        href={githubFileUrl(fullName, refName, path)}
                        target="_blank"
                        rel="noreferrer"
                        className="group inline-flex max-w-full items-center gap-1.5 font-mono text-[12px] text-[#16161a] hover:underline"
                        title={path}
                      >
                        <span className="truncate">{path}</span>
                        <ExternalLink className="size-3 shrink-0 opacity-0 transition group-hover:opacity-100" />
                      </a>
                    </li>
                  ))}
                </ul>
              ) : inspector.sourceFiles.length ? (
                <ul className="mt-1.5 space-y-1.5">
                  {inspector.sourceFiles.map((path) => (
                    <li
                      key={path}
                      className="truncate font-mono text-[12px] text-[#475569]"
                      title={path}
                    >
                      {path}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1.5 text-[13px] text-[#94a3b8]">
                  Spotted via packages/config — no single file pinned yet.
                </p>
              )}
            </div>

            {inspector.connectedTo.length ? (
              <p className="text-[12px] text-[#475569]">
                <span className="font-semibold text-[#0f172a]">Talks to </span>
                {inspector.connectedTo.join(" · ")}
              </p>
            ) : null}

            {inspector.noticed ? (
              <p className="text-[12px] leading-4 text-[#64748b]">{inspector.noticed}</p>
            ) : null}

            <button
              type="button"
              onClick={() => setMore((v) => !v)}
              className={cn(
                "inline-flex items-center gap-1 text-[12px] font-medium text-[#16161a] hover:text-[#3f3f46]",
              )}
            >
              {more ? (
                <>
                  Hide details <ChevronUp className="size-3.5" />
                </>
              ) : (
                <>
                  More details <ChevronDown className="size-3.5" />
                </>
              )}
            </button>

            {more ? (
              <div className="space-y-3 border-t border-[#e2e8f0] pt-3 text-[13px] leading-5 text-[#334155]">
                <div>
                  <p className="text-[11px] font-semibold tracking-[0.06em] text-[#94a3b8] uppercase">
                    Why it exists
                  </p>
                  <p className="mt-1">{inspector.why}</p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold tracking-[0.06em] text-[#94a3b8] uppercase">
                    Data it handles
                  </p>
                  <p className="mt-1">{inspector.dataHandled}</p>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </aside>
  );
}
