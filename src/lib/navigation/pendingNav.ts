"use client";

import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

/** A nav click that has started but whose route hasn't committed yet. */
export type PendingNav = { href: string; from: string };

/** Give up on a click that never commits (slow compile, failed route). */
const PENDING_TIMEOUT_MS = 15_000;

let current: PendingNav | null = null;
let timer: number | undefined;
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

/** Mark a navigation as started from `from` toward `href`. */
export function startPendingNav(href: string, from: string): void {
  window.clearTimeout(timer);
  current = { href, from };
  timer = window.setTimeout(clearPendingNav, PENDING_TIMEOUT_MS);
  emit();
}

/** Forget the in-flight navigation (route committed, or timed out). */
export function clearPendingNav(): void {
  window.clearTimeout(timer);
  timer = undefined;
  if (current === null) return;
  current = null;
  emit();
}

/**
 * The navigation started by a click, while the browser is still on the page
 * it was started from. Becomes null as soon as the route changes, so a stale
 * click can never keep a spinner up.
 */
export function usePendingNav(): PendingNav | null {
  const pathname = usePathname();
  const pending = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return pending && pending.from === pathname ? pending : null;
}
