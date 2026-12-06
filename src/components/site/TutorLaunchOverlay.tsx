"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { MorphOrb } from "@/components/voice-tutor/MorphOrb";
import {
  LAUNCH_MS,
  LEAVE_MS,
  ORB_PX,
  TUTOR_BG,
  TUTOR_HREF,
  finishLaunchFlight,
  useLaunchFlight,
} from "@/lib/voice-tutor/launchFlight";

/**
 * Plays the landing orb's flight into the Smart Tutor. It lives in the root
 * layout rather than in the launcher, so it keeps running while the route
 * changes underneath it, then fades out to reveal the tutor.
 */
export function TutorLaunchOverlay() {
  const flight = useLaunchFlight();
  const pathname = usePathname();
  const active = flight !== null;
  const arrived = pathname === TUTOR_HREF || pathname.startsWith(`${TUTOR_HREF}/`);

  useEffect(() => {
    if (active && arrived) finishLaunchFlight();
  }, [active, arrived]);

  if (!flight) return null;

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 z-[100] transition-opacity ease-out"
        style={{
          backgroundColor: TUTOR_BG,
          opacity: flight.go && !flight.leaving ? 1 : 0,
          transitionDuration: `${flight.leaving ? LEAVE_MS : LAUNCH_MS - 200}ms`,
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none fixed z-[101] will-change-transform"
        style={{
          left: flight.cx - ORB_PX / 2,
          top: flight.cy - ORB_PX / 2,
          width: ORB_PX,
          height: ORB_PX,
          opacity: flight.leaving ? 0 : 1,
          transform: flight.go
            ? `translate3d(${flight.dx}px, ${flight.dy}px, 0) scale(1)`
            : `translate3d(0,0,0) scale(${flight.scale})`,
          transition: `transform ${LAUNCH_MS}ms cubic-bezier(0.65, 0, 0.35, 1), opacity ${LEAVE_MS}ms ease-out`,
        }}
      >
        <MorphOrb state="connecting" />
      </div>
    </>
  );
}
