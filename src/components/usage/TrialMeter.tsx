"use client";

import { useQuestionAccess } from "@/components/usage/QuestionAccess";
import { cn } from "@/lib/utils";

/**
 * Shows how many free questions a signed-out visitor has left today,
 * so the sign-up prompt never comes as a surprise. Hidden for signed-in users.
 */
export function TrialMeter({ className }: { className?: string }) {
  const { remaining, dailyLimit } = useQuestionAccess();
  if (!Number.isFinite(remaining)) return null;

  const left = Math.max(0, Math.min(dailyLimit, remaining));
  const used = dailyLimit - left;
  const out = left === 0;

  return (
    <div
      role="status"
      aria-label={`${used} of ${dailyLimit} free questions used today`}
      className={cn("hidden items-center gap-2 text-xs sm:flex", className)}
    >
      <div className="flex items-center gap-1" aria-hidden>
        {Array.from({ length: dailyLimit }, (_, i) => (
          <span
            key={i}
            className={cn(
              "h-1.5 w-4 rounded-full transition-colors",
              i < used ? "bg-primary" : "bg-secondary",
            )}
          />
        ))}
      </div>
      <span
        className={cn(
          "whitespace-nowrap",
          out ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {out ? "Free questions used up" : `${left} of ${dailyLimit} free left`}
      </span>
    </div>
  );
}
