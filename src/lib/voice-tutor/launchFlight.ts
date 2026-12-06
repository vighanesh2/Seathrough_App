"use client";

import { useSyncExternalStore } from "react";

/**
 * The landing orb's "fly into the tutor" animation, kept outside any page so it
 * survives the route change. The launcher starts it and navigates at once; the
 * overlay in the root layout plays it, then fades out after the tutor has
 * mounted underneath.
 */

export const TUTOR_HREF = "/smart-tutor";
/** Matches the Smart Tutor page background, so the hand-off has no seam. */
export const TUTOR_BG = "#f4f4f6";
/** Smart Tutor's docked orb centre sits this far above the viewport bottom. */
export const DOCK_FROM_BOTTOM = 162;
/** MorphOrb's own footprint (px). */
export const ORB_PX = 104;
/** How long the orb takes to glide to its docked spot. */
export const LAUNCH_MS = 700;
/** Fade-out once the tutor is on screen underneath. */
export const LEAVE_MS = 260;
/** Never leave the screen covered if the tutor route fails to load. */
const GIVE_UP_MS = 10_000;

export type LaunchFlight = {
  /** Orb centre at the launch spot (px, viewport). */
  cx: number;
  cy: number;
  /** Travel from the launch spot to the docked spot. */
  dx: number;
  dy: number;
  /** Size at the launch spot, relative to the docked orb. */
  scale: number;
  /** Travelling toward the dock. */
  go: boolean;
  /** Tutor is up; fading the overlay away. */
  leaving: boolean;
  startedAt: number;
};

let current: LaunchFlight | null = null;
let arrivalTimer: number | undefined;
let leaveTimer: number | undefined;
let giveUpTimer: number | undefined;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return current;
}

function getServerSnapshot() {
  return null;
}

function clearTimers() {
  window.clearTimeout(arrivalTimer);
  window.clearTimeout(leaveTimer);
  window.clearTimeout(giveUpTimer);
  arrivalTimer = undefined;
  leaveTimer = undefined;
  giveUpTimer = undefined;
}

/** Begin the flight from the orb's current spot. */
export function startLaunchFlight(
  from: Pick<LaunchFlight, "cx" | "cy" | "dx" | "dy" | "scale">,
): void {
  clearTimers();
  current = { ...from, go: false, leaving: false, startedAt: performance.now() };
  emit();
  // Two frames: paint the orb at the launch spot, then let it travel.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (current && !current.go) {
        current = { ...current, go: true };
        emit();
      }
    }),
  );
  giveUpTimer = window.setTimeout(endLaunchFlight, GIVE_UP_MS);
}

/**
 * The tutor route is on screen. Let the glide finish if it hasn't, then fade the
 * overlay away. Safe to call repeatedly.
 */
export function finishLaunchFlight(): void {
  if (!current || current.leaving || arrivalTimer !== undefined) return;
  const wait = Math.max(0, current.startedAt + LAUNCH_MS - performance.now());
  arrivalTimer = window.setTimeout(() => {
    if (!current) return;
    current = { ...current, leaving: true };
    emit();
    leaveTimer = window.setTimeout(endLaunchFlight, LEAVE_MS);
  }, wait);
}

/** Remove the overlay immediately. */
export function endLaunchFlight(): void {
  clearTimers();
  if (current === null) return;
  current = null;
  emit();
}

export function useLaunchFlight(): LaunchFlight | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
