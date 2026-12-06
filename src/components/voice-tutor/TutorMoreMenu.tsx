"use client";

import { useRef, useState } from "react";
import { FileUp, MoreHorizontal, Settings } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { TutorSettings } from "@/lib/voice-tutor/settings";
import { cn } from "@/lib/utils";

type Props = {
  settings: TutorSettings;
  onSettingsChange: (next: TutorSettings) => void;
  onPickFile: (file: File) => void;
  disabled?: boolean;
  className?: string;
};

const ACCEPT = "application/pdf,.pdf,.docx,image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

/**
 * Overflow control: ⋯ opens Upload attachment + Settings. Settings reuses the
 * same fields that used to live behind the gear icon.
 */
export function TutorMoreMenu({
  settings,
  onSettingsChange,
  onPickFile,
  disabled,
  className,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className={cn("relative shrink-0", className)}>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onPickFile(file);
        }}
      />

      <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="More options"
              title="More"
              disabled={disabled}
              className="grid size-9 place-items-center rounded-lg bg-[#f4f4f6] text-[#16161a] transition hover:bg-[#ececee] disabled:opacity-50 data-[state=open]:bg-[#16161a] data-[state=open]:text-white"
            >
              <MoreHorizontal className="size-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="end"
            className="min-w-48 border border-[#ececee] bg-white p-1 text-[#16161a] shadow-[0_12px_32px_rgba(22,22,26,0.12)]"
          >
            <DropdownMenuItem
              className="cursor-pointer gap-2 rounded-md px-2.5 py-2 text-[13px]"
              onSelect={(event) => {
                event.preventDefault();
                setMenuOpen(false);
                window.setTimeout(() => inputRef.current?.click(), 0);
              }}
            >
              <FileUp className="size-4 shrink-0 text-[#52525b]" />
              Upload attachment
            </DropdownMenuItem>
            <PopoverTrigger asChild>
              <DropdownMenuItem
                className="cursor-pointer gap-2 rounded-md px-2.5 py-2 text-[13px]"
                onSelect={(event) => {
                  event.preventDefault();
                  setMenuOpen(false);
                  setSettingsOpen(true);
                }}
              >
                <Settings className="size-4 shrink-0 text-[#52525b]" />
                Settings
              </DropdownMenuItem>
            </PopoverTrigger>
          </DropdownMenuContent>
        </DropdownMenu>

        <PopoverContent
          side="top"
          align="end"
          className="w-[min(20rem,calc(100vw-2rem))] border border-[#ececee] bg-white p-4 text-[#16161a] shadow-[0_12px_32px_rgba(22,22,26,0.12)] ring-0"
        >
          <p className="text-[14px] font-semibold tracking-[-0.01em]">Tutor settings</p>
          <p className="mt-0.5 text-[12px] text-[#71717a]">Saved on this device.</p>

          <label htmlFor="tutor-name-more" className="mt-4 block text-[12px] font-medium text-[#3f3f46]">
            Your name
          </label>
          <input
            id="tutor-name-more"
            value={settings.name}
            maxLength={40}
            autoComplete="given-name"
            placeholder="So the tutor can greet you"
            onChange={(e) => onSettingsChange({ ...settings, name: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") setSettingsOpen(false);
            }}
            className="mt-1.5 h-9 w-full rounded-lg border border-[#e4e4e7] bg-white px-3 text-[13px] outline-none placeholder:text-[#a1a1aa] focus:border-[#1b6ca8] focus:ring-2 focus:ring-[#1b6ca8]/15"
          />

          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-[#ececee] p-3 transition hover:bg-[#fafafa]">
            <input
              type="checkbox"
              checked={settings.askQuestions}
              onChange={(e) =>
                onSettingsChange({ ...settings, askQuestions: e.target.checked })
              }
              className="mt-0.5 size-4 shrink-0 accent-[#1b6ca8]"
            />
            <span>
              <span className="block text-[13px] font-medium">Ask questions after explaining</span>
              <span className="mt-0.5 block text-[12px] leading-4 text-[#71717a]">
                The tutor checks your understanding with a quick question. Turn off to just listen.
              </span>
            </span>
          </label>
        </PopoverContent>
      </Popover>
    </div>
  );
}
