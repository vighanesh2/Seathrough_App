"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { FeatureChecksPanel } from "@/components/vibe-know/FeatureChecksPanel";
import {
  VibeKnowFlowSidebar,
  type VibeKnowNavId,
  type VibeKnowNavItem,
} from "@/components/vibe-know/VibeKnowFlowSidebar";
import {
  VibeKnowIntake,
  VibeKnowIntakeLoading,
  VibeKnowIntakeReady,
  type IntakeStep,
} from "@/components/vibe-know/VibeKnowIntake";
import { AccountMenu } from "@/components/lms/AccountMenu";
import { BrandMark } from "@/components/lms/BrandMark";
import { useQuestionAccess } from "@/components/usage/QuestionAccess";
import { toUserFacingError } from "@/lib/errors/userFacing";
import { useBackgroundJobProgress } from "@/lib/jobs/useBackgroundJobProgress";
import { requestVibeKnowIntake } from "@/lib/vibe-know/client";
import type {
  VibeKnowIntakeAnswers,
  VibeKnowIntakeDraft,
} from "@/lib/vibe-know/intakeTypes";
import { cn } from "@/lib/utils";

type Phase = "url" | "loading" | "intake" | "ready" | "checks";

export function VibeKnowWorkspace() {
  const { openAuth } = useQuestionAccess();
  const [phase, setPhase] = useState<Phase>("url");
  const [repoUrl, setRepoUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<VibeKnowIntakeDraft | null>(null);
  const [answers, setAnswers] = useState<VibeKnowIntakeAnswers | null>(null);
  const [intakeStep, setIntakeStep] = useState<IntakeStep>("summary");
  /** Furthest intake step unlocked in this session. */
  const [intakeReached, setIntakeReached] = useState<IntakeStep>("summary");
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  const [openedFeatures, setOpenedFeatures] = useState<string[]>([]);
  const [activeCheck, setActiveCheck] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const [openedChecks, setOpenedChecks] = useState<
    { id: string; label: string; feature: string }[]
  >([]);
  const [closeDetailToken, setCloseDetailToken] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const intakeProgress = useBackgroundJobProgress(
    "Reading the repo and drafting a short product summary…",
  );

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  function resetToUrl() {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase("url");
    setBusy(false);
    setError(null);
    setDraft(null);
    setAnswers(null);
    setIntakeStep("summary");
    setIntakeReached("summary");
    setActiveFeature(null);
    setOpenedFeatures([]);
    setActiveCheck(null);
    setOpenedChecks([]);
  }

  function advanceIntakeStep(step: IntakeStep) {
    setIntakeStep(step);
    setIntakeReached((prev) => {
      const order: IntakeStep[] = ["summary", "users", "features"];
      return order.indexOf(step) > order.indexOf(prev) ? step : prev;
    });
  }

  async function startIntake(event?: React.FormEvent) {
    event?.preventDefault();
    const value = repoUrl.trim();
    if (!value) {
      setError("Paste a public GitHub URL or owner/repo.");
      return;
    }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    setError(null);
    setDraft(null);
    setAnswers(null);
    setActiveFeature(null);
    setOpenedFeatures([]);
    setActiveCheck(null);
    setOpenedChecks([]);
    setIntakeStep("summary");
    setIntakeReached("summary");
    setPhase("loading");
    try {
      intakeProgress.reset();
      const next = await requestVibeKnowIntake(value, ac.signal, intakeProgress.onUpdate);
      if (ac.signal.aborted) return;
      setDraft(next);
      setPhase("intake");
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError(toUserFacingError(err, "Couldn't analyze that repository."));
      setPhase("url");
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setBusy(false);
    }
  }

  const repoShort =
    draft?.fullName ||
    answers?.fullName ||
    (repoUrl.trim().includes("/")
      ? repoUrl.trim().replace(/^https?:\/\/github.com\//i, "")
      : "");

  const navItems: VibeKnowNavItem[] = useMemo(() => {
    const items: VibeKnowNavItem[] = [{ id: "repo", label: "Repo" }];
    if (draft || answers) {
      items.push({ id: "brief", label: "Product brief" });
    }
    const reachedUsers =
      answers ||
      intakeReached === "users" ||
      intakeReached === "features";
    const reachedFeatures = answers || intakeReached === "features";
    if (reachedUsers) {
      items.push({ id: "users", label: "Expected users" });
    }
    if (reachedFeatures) {
      items.push({ id: "intake-features", label: "Confirm features" });
    }
    if (answers) {
      items.push({
        id: "overview",
        label: answers.title || "App overview",
      });
      for (const feature of openedFeatures) {
        items.push({
          id: `feature:${feature}` as VibeKnowNavId,
          label: feature,
          depth: 1,
        });
        for (const check of openedChecks.filter((c) => c.feature === feature)) {
          items.push({
            id: `check:${check.id}` as VibeKnowNavId,
            label: check.label,
            depth: 2,
          });
        }
      }
    }
    return items;
  }, [draft, answers, intakeReached, openedFeatures, openedChecks]);

  const activeNavId: VibeKnowNavId = useMemo(() => {
    if (phase === "url" || phase === "loading") return "repo";
    if (phase === "intake") {
      if (intakeStep === "users") return "users";
      if (intakeStep === "features") return "intake-features";
      return "brief";
    }
    if (phase === "ready") return "overview";
    if (phase === "checks" && activeFeature) {
      if (activeCheck) {
        return `check:${activeCheck.id}` as VibeKnowNavId;
      }
      return `feature:${activeFeature}` as VibeKnowNavId;
    }
    return "repo";
  }, [phase, intakeStep, activeFeature, activeCheck]);

  function navigate(id: VibeKnowNavId) {
    if (id === "repo") {
      resetToUrl();
      return;
    }
    if (!draft && !answers) return;

    if (id === "brief" || id === "users" || id === "intake-features") {
      setActiveFeature(null);
      setActiveCheck(null);
      setCloseDetailToken((n) => n + 1);
      setPhase("intake");
      setIntakeStep(
        id === "brief" ? "summary" : id === "users" ? "users" : "features",
      );
      return;
    }

    if (id === "overview") {
      if (!answers) return;
      setActiveFeature(null);
      setActiveCheck(null);
      setCloseDetailToken((n) => n + 1);
      setPhase("ready");
      return;
    }

    if (id.startsWith("feature:")) {
      if (!answers) return;
      const feature = id.slice("feature:".length);
      setActiveFeature(feature);
      setActiveCheck(null);
      setCloseDetailToken((n) => n + 1);
      setPhase("checks");
      return;
    }

    if (id.startsWith("check:")) {
      // Jump to the feature that owns this check; detail re-open is user-driven.
      const checkId = id.slice("check:".length);
      const hit = openedChecks.find((c) => c.id === checkId);
      if (!hit || !answers) return;
      setActiveFeature(hit.feature);
      setActiveCheck({ id: hit.id, label: hit.label });
      setPhase("checks");
      // Closing then user would need to reopen — instead just go to feature list
      // for that check's feature; keep check highlighted as last opened.
      setCloseDetailToken((n) => n + 1);
      setActiveCheck(null);
      return;
    }
  }

  const showSidebar = phase !== "url";

  return (
    <div
      className={cn(
        "fixed inset-0 flex flex-col font-[family-name:var(--font-geist)] text-[#16161a]",
        phase === "url" || phase === "loading" ? "bg-[#f4f4f6]" : "bg-white",
      )}
    >
      <header className="z-40 flex h-12 shrink-0 items-center justify-between border-b border-[#e9e9e7] bg-white px-3 sm:px-4">
        <BrandMark compact size="sm" />
        <AccountMenu
          onLogin={() => openAuth("login")}
          onSignup={() => openAuth("signup")}
        />
      </header>

      <div className="flex min-h-0 flex-1">
        {showSidebar ? (
          <div className="hidden h-full sm:block">
            <VibeKnowFlowSidebar
              items={navItems}
              activeId={activeNavId}
              onNavigate={navigate}
              repoLabel={repoShort}
            />
          </div>
        ) : null}

        <main
          className={cn(
            "relative flex min-h-0 flex-1 flex-col",
            phase === "checks" ? "overflow-hidden" : "overflow-y-auto",
          )}
        >
          {phase === "url" ? (
            <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
              <h1 className="text-[28px] font-semibold tracking-[-0.03em]">
                Start with your repo
              </h1>
              <p className="mt-2 max-w-xl text-[14px] leading-5 text-[#71717a]">
                Paste a public GitHub link. We’ll draft what the app is for,
                then ask a few quick questions before the deeper pass.
              </p>

              <form
                onSubmit={(e) => void startIntake(e)}
                className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-stretch"
              >
                <input
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="https://github.com/owner/repo or owner/repo"
                  disabled={busy}
                  className="h-12 min-w-0 flex-1 rounded-2xl border border-[#e4e4e7] bg-white px-4 text-[14px] outline-none placeholder:text-[#a1a1aa] focus:border-[#16161a] focus:ring-2 focus:ring-[#16161a]/10 disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={busy || !repoUrl.trim()}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-[#16161a] px-6 text-[14px] font-medium text-white transition hover:bg-[#2a2a2e] disabled:opacity-40"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                  {busy ? "Reading…" : "Continue"}
                </button>
              </form>

              {error ? (
                <p
                  role="alert"
                  className="mt-3 rounded-lg border border-[#f3d4d4] bg-[#fdf3f3] px-3 py-2 text-[13px] text-[#c24545]"
                >
                  {error}
                </p>
              ) : null}
            </div>
          ) : null}

          {phase === "loading" ? (
            <VibeKnowIntakeLoading label={intakeProgress.label} />
          ) : null}

          {phase === "intake" && draft ? (
            <VibeKnowIntake
              key={draft.fullName}
              repoUrl={repoUrl.trim()}
              draft={draft}
              initialAnswers={answers}
              step={intakeStep}
              onStepChange={advanceIntakeStep}
              onComplete={(next) => {
                setAnswers(next);
                setIntakeReached("features");
                setPhase("ready");
              }}
            />
          ) : null}

          {phase === "ready" && answers ? (
            <VibeKnowIntakeReady
              answers={answers}
              onRunChecks={(feature) => {
                setActiveFeature(feature);
                setOpenedFeatures((prev) =>
                  prev.includes(feature) ? prev : [...prev, feature],
                );
                setActiveCheck(null);
                setPhase("checks");
              }}
            />
          ) : null}

          {phase === "checks" && answers && activeFeature ? (
            <div className="min-h-0 flex-1 overflow-hidden">
              <FeatureChecksPanel
                key={activeFeature}
                feature={activeFeature}
                answers={answers}
                closeDetailToken={closeDetailToken}
                onDetailChange={(detail) => {
                  setActiveCheck(detail);
                  if (detail) {
                    setOpenedChecks((prev) => {
                      if (prev.some((c) => c.id === detail.id)) return prev;
                      return [
                        ...prev,
                        {
                          id: detail.id,
                          label: detail.label,
                          feature: activeFeature,
                        },
                      ];
                    });
                  }
                }}
              />
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}
