"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import {
  VIBE_KNOW_APP_KIND_LABEL,
  type VibeKnowAppKind,
  type VibeKnowIntakeAnswers,
  type VibeKnowIntakeDraft,
} from "@/lib/vibe-know/intakeTypes";
import { cn } from "@/lib/utils";

export type IntakeStep = "summary" | "users" | "features";

const APP_KINDS = Object.keys(VIBE_KNOW_APP_KIND_LABEL) as VibeKnowAppKind[];

type Props = {
  repoUrl: string;
  draft: VibeKnowIntakeDraft;
  /** When revisiting after submit, seed fields from saved answers. */
  initialAnswers?: VibeKnowIntakeAnswers | null;
  step: IntakeStep;
  onStepChange: (step: IntakeStep) => void;
  onComplete: (answers: VibeKnowIntakeAnswers) => void;
};

export function VibeKnowIntake({
  repoUrl,
  draft,
  initialAnswers,
  step,
  onStepChange,
  onComplete,
}: Props) {
  const seed = initialAnswers;
  const [title, setTitle] = useState(seed?.title || draft.title);
  const [appKind, setAppKind] = useState<VibeKnowAppKind>(
    seed?.appKind || draft.appKind,
  );
  const [summary, setSummary] = useState(seed?.summary || draft.summary);
  const [expectedUsers, setExpectedUsers] = useState(
    seed?.expectedUsers ? String(seed.expectedUsers) : "",
  );
  const [features, setFeatures] = useState<string[]>(
    seed?.features?.length
      ? seed.features
      : draft.features.length
        ? draft.features
        : [""],
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [step]);

  function updateFeature(index: number, value: string) {
    setFeatures((prev) => prev.map((f, i) => (i === index ? value : f)));
  }

  function removeFeature(index: number) {
    setFeatures((prev) =>
      prev.length <= 1 ? prev : prev.filter((_, i) => i !== index),
    );
  }

  function addFeature() {
    setFeatures((prev) => (prev.length >= 16 ? prev : [...prev, ""]));
  }

  function goNext() {
    setError(null);
    if (step === "summary") {
      if (!title.trim() || !summary.trim()) {
        setError("Add a title and a short summary of what the app is for.");
        return;
      }
      onStepChange("users");
      return;
    }
    if (step === "users") {
      const n = Number(expectedUsers.replace(/,/g, "").trim());
      if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n)) {
        setError(
          "Enter how many users you expect — a whole number greater than 0.",
        );
        return;
      }
      if (n > 1_000_000_000) {
        setError(
          "That number looks too large. Try a realistic expected user count.",
        );
        return;
      }
      onStepChange("features");
      return;
    }

    const cleaned = features.map((f) => f.trim()).filter(Boolean);
    if (cleaned.length < 1) {
      setError("Keep at least one feature, or add what this app should do.");
      return;
    }
    onComplete({
      repoUrl,
      fullName: draft.fullName,
      ref: draft.ref,
      title: title.trim(),
      appKind,
      summary: summary.trim(),
      expectedUsers: Number(expectedUsers.replace(/,/g, "").trim()),
      features: cleaned,
    });
  }

  const heading =
    step === "summary"
      ? "What is this app?"
      : step === "users"
        ? "Expected users"
        : "Confirm features";

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6 sm:px-6">
      <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-[#37352f]">
        {heading}
      </h1>
      <p className="mt-2 text-[14px] leading-5 text-[#787774]">
        {step === "summary"
          ? "We drafted this from the repo — edit anything that looks off."
          : step === "users"
            ? "A rough number is fine — we’ll use it for capacity thinking later."
            : "Edit, remove, or add anything missing before you continue."}
      </p>

      <div className="mt-6 rounded-[8px] border border-[#e9e9e7] bg-white p-5">
        {step === "summary" ? (
          <div className="space-y-4">
            <div>
              <label className="text-[12px] font-medium text-[#787774]">
                Title
              </label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-[6px] border border-[#e9e9e7] bg-white px-3 text-[14px] outline-none focus:border-[#37352f]"
                placeholder="e.g. Mobile banking app"
              />
            </div>
            <div>
              <label className="text-[12px] font-medium text-[#787774]">
                What kind of app
              </label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {APP_KINDS.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setAppKind(kind)}
                    className={cn(
                      "rounded-[6px] px-3 py-1.5 text-[13px] font-medium transition",
                      appKind === kind
                        ? "bg-[#37352f] text-white"
                        : "bg-[#f1f1ef] text-[#787774] hover:bg-[#e9e9e7]",
                    )}
                  >
                    {VIBE_KNOW_APP_KIND_LABEL[kind]}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-[12px] font-medium text-[#787774]">
                What it’s intended for
              </label>
              <textarea
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                rows={5}
                className="mt-1.5 w-full resize-y rounded-[6px] border border-[#e9e9e7] bg-white px-3 py-2.5 text-[14px] leading-5 outline-none focus:border-[#37352f]"
                placeholder="Who uses it, and what can they do?"
              />
            </div>
          </div>
        ) : null}

        {step === "users" ? (
          <div className="space-y-3">
            <label className="text-[14px] font-medium text-[#37352f]">
              How many users are you expecting?
            </label>
            <input
              inputMode="numeric"
              value={expectedUsers}
              onChange={(e) =>
                setExpectedUsers(e.target.value.replace(/[^\d,]/g, ""))
              }
              className="h-12 w-full rounded-[6px] border border-[#e9e9e7] bg-white px-4 text-[16px] outline-none focus:border-[#37352f]"
              placeholder="e.g. 10000"
              autoFocus
            />
          </div>
        ) : null}

        {step === "features" ? (
          <div className="space-y-3">
            <ul className="space-y-2">
              {features.map((feature, index) => (
                <li key={index} className="flex gap-2">
                  <input
                    value={feature}
                    onChange={(e) => updateFeature(index, e.target.value)}
                    className="h-10 min-w-0 flex-1 rounded-[6px] border border-[#e9e9e7] bg-white px-3 text-[13px] outline-none focus:border-[#37352f]"
                    placeholder="e.g. Transfer money between accounts"
                  />
                  <button
                    type="button"
                    onClick={() => removeFeature(index)}
                    disabled={features.length <= 1}
                    className="inline-flex size-10 shrink-0 items-center justify-center rounded-[6px] bg-[#f1f1ef] text-[#787774] disabled:opacity-30"
                    aria-label="Remove feature"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={addFeature}
              disabled={features.length >= 16}
              className="inline-flex items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-[13px] font-medium text-[#787774] hover:bg-[#f1f1ef] disabled:opacity-40"
            >
              <Plus className="size-3.5" />
              Add feature
            </button>
          </div>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="mt-4 rounded-[6px] bg-[#fcebdd] px-3 py-2 text-[13px] text-[#854f0b]"
          >
            {error}
          </p>
        ) : null}

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={goNext}
            className="inline-flex h-10 items-center justify-center rounded-[6px] bg-[#2383e2] px-4 text-[14px] font-medium text-white hover:bg-[#1a6fc2]"
          >
            {step === "features" ? "Continue" : "Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Notion-style page icons for feature rows. */
const FEATURE_EMOJIS = [
  "🔐",
  "👤",
  "💳",
  "📊",
  "🔔",
  "📁",
  "🔍",
  "⚙️",
  "💬",
  "📱",
  "🌐",
  "⭐",
] as const;

function featureEmoji(feature: string, index: number): string {
  const t = feature.toLowerCase();
  if (/auth|login|sign|password|otp|sso/.test(t)) return "🔐";
  if (/user|profile|account|member/.test(t)) return "👤";
  if (/pay|bill|money|transfer|checkout|stripe|wallet/.test(t)) return "💳";
  if (/dashboard|analytics|report|chart|metric/.test(t)) return "📊";
  if (/notif|alert|email|push|message/.test(t)) return "🔔";
  if (/file|upload|document|media|image/.test(t)) return "📁";
  if (/search|filter|find/.test(t)) return "🔍";
  if (/setting|admin|config/.test(t)) return "⚙️";
  if (/chat|comment|discuss|social/.test(t)) return "💬";
  if (/mobile|app|push/.test(t)) return "📱";
  if (/api|web|http|public/.test(t)) return "🌐";
  return FEATURE_EMOJIS[index % FEATURE_EMOJIS.length]!;
}

export function VibeKnowIntakeReady({
  answers,
  onRunChecks,
}: {
  answers: VibeKnowIntakeAnswers;
  onRunChecks: (feature: string) => void;
}) {
  return (
    <div className="min-h-full w-full bg-white">
      <div className="mx-auto w-full max-w-[720px] px-12 pb-24 pt-10 sm:px-16 sm:pt-14">
        <h1 className="text-[40px] leading-[1.15] font-bold tracking-[-0.02em] text-[#37352f]">
          {answers.title}
        </h1>

        <div className="mt-4 space-y-1 text-[14px] text-[#787774]">
          <p>
            <span className="text-[#9b9a97]">Type</span>
            <span className="mx-2">·</span>
            {VIBE_KNOW_APP_KIND_LABEL[answers.appKind]}
          </p>
          <p>
            <span className="text-[#9b9a97]">Expected users</span>
            <span className="mx-2">·</span>
            {answers.expectedUsers.toLocaleString()}
          </p>
        </div>

        <p className="mt-6 max-w-[40rem] text-[16px] leading-6 text-[#37352f]">
          {answers.summary}
        </p>

        <h2 className="mt-10 text-[24px] font-semibold tracking-[-0.015em] text-[#37352f]">
          Features
        </h2>
        <p className="mt-1 text-[14px] text-[#787774]">
          Hover a feature and run checks on the repo.
        </p>

        <ul className="mt-3">
          {answers.features.map((feature, index) => (
            <li
              key={`${index}-${feature}`}
              className="group rounded-[6px] px-1 py-1.5 transition hover:bg-[#efefee] focus-within:bg-[#efefee]"
            >
              <div className="flex items-center gap-2.5">
                <span
                  className="grid size-6 shrink-0 place-items-center text-[16px] leading-none"
                  aria-hidden
                >
                  {featureEmoji(feature, index)}
                </span>
                <p className="min-w-0 flex-1 truncate text-[15px] leading-6 text-[#37352f]">
                  {feature}
                </p>
                <div className="ml-auto flex shrink-0 items-center gap-1.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                  <button
                    type="button"
                    onClick={() => onRunChecks(feature)}
                    className="rounded-[4px] border border-[#e9e9e7] bg-white px-2 py-1 text-[12px] font-medium whitespace-nowrap text-[#37352f] hover:bg-[#f7f6f3]"
                  >
                    Run checks
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function VibeKnowIntakeLoading({ label }: { label: string }) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center px-4 py-16 text-center">
      <Loader2 className="size-5 animate-spin text-[#787774]" />
      <p className="mt-4 text-[14px] text-[#787774]" role="status" aria-live="polite">
        {label}
      </p>
    </div>
  );
}
