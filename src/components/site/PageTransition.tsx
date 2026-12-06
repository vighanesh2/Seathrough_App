"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  clearPendingNav,
  usePendingNav,
} from "@/lib/navigation/pendingNav";
import { cn } from "@/lib/utils";

/**
 * Thin top progress + content fade on route change (Perplexity-like).
 * The bar starts on the click that begins a navigation (see pendingNav), then
 * completes when the route commits. Uses the View Transitions API when
 * available; falls back to CSS enter.
 */
export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const pending = usePendingNav();
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState(false);
  const prevPath = useRef(pathname);
  const clickStarted = useRef(false);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const arrived = prevPath.current !== pathname;
    prevPath.current = pathname;

    for (const id of timers.current) window.clearTimeout(id);
    timers.current = [];

    if (arrived) {
      const fromClick = clickStarted.current;
      clickStarted.current = false;
      clearPendingNav();
      setVisible(true);
      if (fromClick) {
        // The bar already started on the click: finish it, then hide it.
        setProgress(100);
        timers.current.push(
          window.setTimeout(() => {
            setVisible(false);
            setProgress(0);
          }, 400),
        );
      } else {
        // Arrived without a click (e.g. browser back): full sweep.
        setProgress(12);
        timers.current.push(
          window.setTimeout(() => setProgress(55), 80),
          window.setTimeout(() => setProgress(82), 220),
          window.setTimeout(() => setProgress(100), 420),
          window.setTimeout(() => {
            setVisible(false);
            setProgress(0);
          }, 560),
        );
      }
    } else if (pending) {
      // Click started a navigation that hasn't committed yet: creep forward and
      // hold short of 100% until the route lands.
      clickStarted.current = true;
      // The click lives in the external pending store, so the bar has to switch on
      // as soon as that store changes; there's no React event to hook instead.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setVisible(true);
      setProgress(12);
      timers.current.push(
        window.setTimeout(() => setProgress(55), 80),
        window.setTimeout(() => setProgress(82), 220),
      );
    } else {
      setVisible(false);
      setProgress(0);
    }

    return () => {
      for (const id of timers.current) window.clearTimeout(id);
      timers.current = [];
    };
  }, [pathname, pending]);

  return (
    <>
      <div
        className={cn(
          "pointer-events-none fixed inset-x-0 top-0 z-100 h-[2px] transition-opacity duration-200",
          visible ? "opacity-100" : "opacity-0",
        )}
        aria-hidden
      >
        <div
          className="h-full origin-left bg-linear-to-r from-[#1b6ca8] via-[#4a9fd4] to-[#1b6ca8] shadow-[0_0_12px_rgba(27,108,168,0.45)] transition-[width] duration-300 ease-out"
          style={{ width: `${progress}%` }}
        />
      </div>
      <div key={pathname} className="page-enter flex min-h-0 min-w-0 flex-1 flex-col">
        {children}
      </div>
    </>
  );
}
