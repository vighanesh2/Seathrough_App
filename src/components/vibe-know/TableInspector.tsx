"use client";

import { ExternalLink, X } from "lucide-react";
import type { VibeKnowDbTable } from "@/lib/vibe-know/types";

type Props = {
  table: VibeKnowDbTable | null;
  fullName: string | null;
  refName?: string;
  onClose: () => void;
};

function githubFileUrl(fullName: string, refName: string, path: string) {
  return `https://github.com/${fullName}/blob/${refName}/${path}`;
}

export function TableInspector({
  table,
  fullName,
  refName = "main",
  onClose,
}: Props) {
  if (!table) {
    return (
      <aside className="flex h-full min-h-[18rem] flex-col justify-center bg-white px-6 py-8 text-center">
        <p className="text-[15px] font-medium text-[#171717]">Pick a table</p>
        <p className="mt-2 text-[13px] leading-5 text-[#737373]">
          Click a table on the map to see its columns and keys.
        </p>
      </aside>
    );
  }

  return (
    <aside className="flex h-full min-h-[18rem] flex-col overflow-hidden bg-white">
      <div className="flex items-start justify-between gap-3 border-b border-[#e8e8e8] px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-[#737373]">Table</p>
          <p className="mt-0.5 truncate text-[15px] font-medium text-[#171717]">
            {table.name}
          </p>
          {table.modelName !== table.name ? (
            <p className="mt-0.5 text-[12px] text-[#737373]">{table.modelName}</p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-md p-1.5 text-[#737373] hover:bg-[#f5f5f5] hover:text-[#171717]"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <p className="text-[11px] font-medium text-[#737373]">Columns</p>
        <ul className="mt-2 divide-y divide-[#f0f0f0] rounded-md border border-[#e8e8e8]">
          {table.fields.map((field) => (
            <li
              key={field.name}
              className="flex items-center justify-between gap-2 px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-[13px] font-medium text-[#171717]">
                  {field.name}
                  {field.isId ? (
                    <span className="ml-1.5 text-[10px] font-normal text-[#737373]">
                      primary key
                    </span>
                  ) : null}
                  {field.isUnique && !field.isId ? (
                    <span className="ml-1.5 text-[10px] font-normal text-[#737373]">
                      unique
                    </span>
                  ) : null}
                </p>
              </div>
              <span className="shrink-0 font-mono text-[11px] text-[#737373]">
                {field.type}
                {field.optional ? "?" : ""}
              </span>
            </li>
          ))}
        </ul>

        {table.sourcePath && fullName ? (
          <a
            href={githubFileUrl(fullName, refName, table.sourcePath)}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex items-center gap-1.5 text-[12px] text-[#171717] hover:underline"
          >
            <span className="truncate font-mono">{table.sourcePath}</span>
            <ExternalLink className="size-3 shrink-0" />
          </a>
        ) : table.sourcePath ? (
          <p className="mt-4 truncate font-mono text-[12px] text-[#737373]">
            {table.sourcePath}
          </p>
        ) : null}
      </div>
    </aside>
  );
}
