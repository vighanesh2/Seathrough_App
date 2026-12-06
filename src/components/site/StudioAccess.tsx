"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { GetStartedDialog } from "@/components/site/GetStartedDialog";
import { useQuestionAccess } from "@/components/usage/QuestionAccess";
import { startPendingNav } from "@/lib/navigation/pendingNav";
import { useSmoothNavigate } from "@/lib/navigation/smoothNavigate";

type AuthMode = "login" | "signup";

type StudioAccessValue = {
  openStudio: (href: string) => void;
  openAuth: (mode?: AuthMode) => void;
  openGetStarted: () => void;
};

const StudioAccessContext = createContext<StudioAccessValue | null>(null);

/** Marketing helper: navigate into a workspace without forcing login. */
export function StudioAccessProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const navigate = useSmoothNavigate();
  const router = useRouter();
  const { openAuth } = useQuestionAccess();
  const [getStartedOpen, setGetStartedOpen] = useState(false);

  // The header's AI Tutor button isn't a Link, so Next won't prefetch the
  // tutor route on its own. Warm it so the click doesn't wait on the download.
  useEffect(() => {
    router.prefetch("/smart-tutor");
  }, [router]);

  const openStudio = useCallback(
    (href: string) => {
      // Show the loading state on the click itself, not when the route commits.
      // Clicking the page you're already on navigates nowhere, so skip it there.
      const from = window.location.pathname;
      if (new URL(href, window.location.href).pathname !== from) {
        startPendingNav(href, from);
      }
      navigate(href);
    },
    [navigate],
  );

  const openGetStarted = useCallback(() => {
    setGetStartedOpen(true);
  }, []);

  const value = useMemo(
    () => ({ openStudio, openAuth, openGetStarted }),
    [openStudio, openAuth, openGetStarted],
  );

  return (
    <StudioAccessContext.Provider value={value}>
      {children}
      <GetStartedDialog
        open={getStartedOpen}
        onOpenChange={setGetStartedOpen}
        onPick={openStudio}
      />
    </StudioAccessContext.Provider>
  );
}

export function useStudioAccess(): StudioAccessValue {
  const ctx = useContext(StudioAccessContext);
  if (!ctx) {
    throw new Error("useStudioAccess must be used within StudioAccessProvider");
  }
  return ctx;
}
