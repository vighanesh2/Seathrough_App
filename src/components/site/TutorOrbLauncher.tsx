"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { MorphOrb } from "@/components/voice-tutor/MorphOrb";
import {
  DOCK_FROM_BOTTOM,
  ORB_PX,
  TUTOR_HREF,
  startLaunchFlight,
  useLaunchFlight,
} from "@/lib/voice-tutor/launchFlight";
import { cn } from "@/lib/utils";

/** Navbar size, as a fraction of the docked orb. */
const NAV_SCALE = 0.42;

/**
 * Small Smart Tutor orb for the navbar. Pressing it lifts the orb out of the
 * bar, grows it while it glides down to where the tutor docks its orb, fades
 * the page to the tutor canvas, then opens the tutor (muted).
 *
 * Navigation starts on the click. The glide is played by TutorLaunchOverlay in
 * the root layout, so it carries on across the route change.
 */
export function TutorOrbLauncher({
  className,
  scale = NAV_SCALE,
}: {
  className?: string;
  /** Size relative to the tutor's docked orb (navbar default ≈ 44px). */
  scale?: number;
}) {
  const router = useRouter();
  const homeRef = useRef<HTMLDivElement>(null);
  const flight = useLaunchFlight();

  useEffect(() => {
    router.prefetch(TUTOR_HREF);
  }, [router]);

  function launch() {
    if (flight) return;
    // The tutor opens muted; the student unmutes it themselves.
    const home = homeRef.current;
    if (home && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const r = home.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      startLaunchFlight({
        cx,
        cy,
        dx: window.innerWidth / 2 - cx,
        dy: window.innerHeight - DOCK_FROM_BOTTOM - cy,
        scale,
      });
    }
    router.push(TUTOR_HREF);
  }

  const size = Math.round(ORB_PX * scale);

  return (
    <div
      ref={homeRef}
      className={cn("relative shrink-0", className)}
      style={{ width: size, height: size, visibility: flight ? "hidden" : undefined }}
    >
      <div
        className="absolute top-1/2 left-1/2"
        style={{
          width: ORB_PX,
          height: ORB_PX,
          marginLeft: -ORB_PX / 2,
          marginTop: -ORB_PX / 2,
          transform: `scale(${scale})`,
        }}
      >
        <MorphOrb
          state="wake"
          onPress={launch}
          /* Plain mic on hover, not the crossed-out "off" mic. */
          micOn
          pressLabel="Start the AI tutor"
        />
      </div>
    </div>
  );
}