"use client";

import { useCallback, useState } from "react";
import { jobStageLabel, type JobUpdate } from "@/lib/jobs/client";

/** Tracks the latest job update and a human label for it. */
export function useBackgroundJobProgress(idleLabel: string) {
  const [update, setUpdate] = useState<JobUpdate | null>(null);
  const onUpdate = useCallback((u: JobUpdate) => setUpdate(u), []);
  const reset = useCallback(() => setUpdate(null), []);
  return {
    update,
    label: update ? jobStageLabel(update) : idleLabel,
    onUpdate,
    reset,
  };
}
