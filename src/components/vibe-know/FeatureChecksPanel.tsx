"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, Loader2, Plus, Trash2, X } from "lucide-react";
import { CheckConceptViz } from "@/components/vibe-know/CheckConceptViz";
import { toUserFacingError } from "@/lib/errors/userFacing";
import {
  requestVibeKnowFeatureCheckDetail,
  requestVibeKnowFeatureChecksRun,
  requestVibeKnowFeatureChecksSuggest,
} from "@/lib/vibe-know/client";
import type {
  VibeKnowCheckDetail,
  VibeKnowCheckResult,
  VibeKnowCheckStatus,
  VibeKnowSuggestedCheck,
} from "@/lib/vibe-know/checkTypes";
import type { VibeKnowIntakeAnswers } from "@/lib/vibe-know/intakeTypes";
import { cn } from "@/lib/utils";

type RowState = "idle" | "checking" | VibeKnowCheckStatus;

type Props = {
  feature: string;
  answers: VibeKnowIntakeAnswers;
  /** Fired when a check detail opens/closes — used by the flow sidebar. */
  onDetailChange?: (detail: { id: string; label: string } | null) => void;
  /** When true, close the detail pane (sidebar navigated away). */
  closeDetailToken?: number;
};

function StatusMark({ state }: { state: RowState }) {
  if (state === "idle") {
    return (
      <span className="size-5 shrink-0 rounded-full border border-[#d3d1cb]" />
    );
  }
  if (state === "checking") {
    return <Loader2 className="size-5 shrink-0 animate-spin text-[#9b9a97]" />;
  }
  if (state === "pass") {
    return (
      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#0f7b6c] text-white">
        <Check className="size-3" strokeWidth={3} />
      </span>
    );
  }
  if (state === "partial") {
    return (
      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#cb912f] text-[11px] font-bold text-white">
        !
      </span>
    );
  }
  return (
    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#e03e3e] text-white">
      <X className="size-3" strokeWidth={3} />
    </span>
  );
}

function statusLabel(status: VibeKnowCheckStatus): string {
  if (status === "pass") return "Passing";
  if (status === "partial") return "Partial";
  return "Not working";
}

/** Tiny IDE-style highlighter for common JS/TS tokens (no extra deps). */
function highlightLine(line: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re =
    /(\/\/.*$|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*"|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|async|await|return|import|from|export|default|class|new|if|else|for|while|try|catch|throw|type|interface|extends|implements|typeof|instanceof|null|undefined|true|false)\b|\b\d+(?:\.\d+)?\b|[A-Za-z_$][\w$]*|[^\s\w"'`/]+|\s+)/g;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(line)) !== null) {
    const token = m[0]!;
    let className = "text-[#d4d4d4]";
    if (/^\/\//.test(token) || /^\/\*/.test(token)) className = "text-[#6a9955]";
    else if (/^["'`]/.test(token)) className = "text-[#ce9178]";
    else if (
      /^(const|let|var|function|async|await|return|import|from|export|default|class|new|if|else|for|while|try|catch|throw|type|interface|extends|implements|typeof|instanceof)$/.test(
        token,
      )
    ) {
      className = "text-[#569cd6]";
    } else if (/^(null|undefined|true|false)$/.test(token)) {
      className = "text-[#569cd6]";
    } else if (/^\d/.test(token)) className = "text-[#b5cea8]";
    else if (/^[A-Z][\w$]*$/.test(token)) className = "text-[#4ec9b0]";
    parts.push(
      <span key={key++} className={className}>
        {token}
      </span>,
    );
  }
  return parts.length ? parts : [line];
}

function IdeCodeBlock({
  path,
  why,
  code,
  tone,
}: {
  path: string;
  why?: string;
  code: string;
  tone: "current" | "proposed";
}) {
  const lines = code.replace(/\n$/, "").split("\n");
  const fileName = path.split("/").pop() || path;
  return (
    <div className="overflow-hidden rounded-md border border-[#2d2d2d] bg-[#1e1e1e]">
      <div className="flex items-center gap-2 border-b border-[#2d2d2d] bg-[#252526] px-3 py-1.5">
        <span
          className={cn(
            "min-w-0 truncate font-mono text-[11px]",
            tone === "proposed" ? "text-[#89d185]" : "text-[#cccccc]",
          )}
          title={path}
        >
          {fileName}
        </span>
        <span className="ml-auto shrink-0 font-mono text-[10px] text-[#6e6e6e]">
          {tone === "proposed" ? "add" : "current"}
        </span>
      </div>
      {why ? (
        <p className="border-b border-[#2d2d2d] px-3 py-1.5 text-[11px] leading-4 text-[#8a8a8a]">
          {why}
        </p>
      ) : null}
      <div className="font-mono text-[12px] leading-[20px]">
        {lines.map((line, i) => (
          <div key={i} className="flex hover:bg-[#252526]">
            <span className="w-9 shrink-0 select-none pr-2 text-right text-[#5a5a5a]">
              {i + 1}
            </span>
            <span className="min-w-0 flex-1 break-all whitespace-pre-wrap pr-3 text-[#d4d4d4]">
              {highlightLine(line) || " "}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function FeatureChecksPanel({
  feature,
  answers,
  onDetailChange,
  closeDetailToken = 0,
}: Props) {
  const [checks, setChecks] = useState<VibeKnowSuggestedCheck[]>([]);
  const [draftLabel, setDraftLabel] = useState("");
  const [loadingSuggest, setLoadingSuggest] = useState(true);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [rowState, setRowState] = useState<Record<string, RowState>>({});
  const [resultsById, setResultsById] = useState<
    Record<string, VibeKnowCheckResult>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<VibeKnowCheckDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const runGenRef = useRef(0);
  const onDetailChangeRef = useRef(onDetailChange);
  onDetailChangeRef.current = onDetailChange;

  useEffect(() => {
    if (!closeDetailToken) return;
    detailAbortRef.current?.abort();
    setDetail(null);
    setDetailLoading(false);
    onDetailChangeRef.current?.(null);
  }, [closeDetailToken]);

  useEffect(() => {
    abortRef.current?.abort();
    detailAbortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setLoadingSuggest(true);
    setError(null);
    setChecks([]);
    setRowState({});
    setResultsById({});
    setFinished(false);
    setDetail(null);
    onDetailChangeRef.current?.(null);
    void requestVibeKnowFeatureChecksSuggest(feature, answers, ac.signal)
      .then((next) => {
        if (ac.signal.aborted) return;
        setChecks(next);
        setRowState(
          Object.fromEntries(next.map((c) => [c.id, "idle" as RowState])),
        );
      })
      .catch((err) => {
        if ((err as Error).name === "AbortError") return;
        setError(
          toUserFacingError(err, "Couldn't suggest checks for that feature."),
        );
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoadingSuggest(false);
      });
    return () => {
      ac.abort();
      detailAbortRef.current?.abort();
    };
  }, [feature, answers]);

  function updateLabel(id: string, label: string) {
    setChecks((prev) =>
      prev.map((c) => (c.id === id ? { ...c, label } : c)),
    );
  }

  function removeCheck(id: string) {
    if (running || finished) return;
    setChecks((prev) => prev.filter((c) => c.id !== id));
    setRowState((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  function addCheck() {
    const label = draftLabel.trim();
    if (!label || running || finished) return;
    const id = `custom_${Date.now()}`;
    setChecks((prev) => [...prev, { id, label }]);
    setRowState((prev) => ({ ...prev, [id]: "idle" }));
    setDraftLabel("");
  }

  async function revealResults(results: VibeKnowCheckResult[], gen: number) {
    for (const result of results) {
      if (gen !== runGenRef.current) return;
      setRowState((prev) => ({ ...prev, [result.id]: "checking" }));
      await new Promise((r) => window.setTimeout(r, 520));
      if (gen !== runGenRef.current) return;
      setRowState((prev) => ({ ...prev, [result.id]: result.status }));
      setResultsById((prev) => ({ ...prev, [result.id]: result }));
      await new Promise((r) => window.setTimeout(r, 180));
    }
  }

  async function runChecks() {
    const cleaned = checks
      .map((c) => ({ ...c, label: c.label.trim() }))
      .filter((c) => c.label);
    if (!cleaned.length || running) return;
    setChecks(cleaned);
    setError(null);
    setRunning(true);
    setFinished(false);
    setDetail(null);
    setResultsById({});
    setRowState(
      Object.fromEntries(cleaned.map((c) => [c.id, "idle" as RowState])),
    );

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    const gen = ++runGenRef.current;

    try {
      const results = await requestVibeKnowFeatureChecksRun(
        feature,
        cleaned,
        answers,
        ac.signal,
      );
      if (ac.signal.aborted || gen !== runGenRef.current) return;
      await revealResults(results, gen);
      if (gen === runGenRef.current) setFinished(true);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError(toUserFacingError(err, "Couldn't run those feature checks."));
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      if (gen === runGenRef.current) setRunning(false);
    }
  }

  async function openCheck(id: string) {
    const result = resultsById[id];
    const state = rowState[id];
    if (!result || running) return;
    if (state !== "pass" && state !== "partial" && state !== "fail") return;

    detailAbortRef.current?.abort();
    const ac = new AbortController();
    detailAbortRef.current = ac;
    setDetailLoading(true);
    setError(null);
    setCopied(false);
    try {
      const next = await requestVibeKnowFeatureCheckDetail(
        feature,
        result,
        answers,
        ac.signal,
      );
      if (ac.signal.aborted) return;
      setDetail(next);
      onDetailChangeRef.current?.({ id: next.checkId, label: next.label });
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError(toUserFacingError(err, "Couldn't explain that check."));
    } finally {
      if (detailAbortRef.current === ac) detailAbortRef.current = null;
      if (!ac.signal.aborted) setDetailLoading(false);
    }
  }

  async function copyPrompt() {
    if (!detail?.agentPrompt) return;
    try {
      await navigator.clipboard.writeText(detail.agentPrompt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Couldn't copy — select the prompt and copy manually.");
    }
  }

  if (detail || detailLoading) {
    return (
      <div className="flex h-full min-h-0 w-full flex-col bg-white">
        {detailLoading || !detail ? (
          <div className="flex flex-1 items-center justify-center gap-2 px-6 py-16 text-[14px] text-[#787774]">
            <Loader2 className="size-4 animate-spin" />
            Pulling a simple explanation, the current code, and what to add…
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 lg:grid-cols-2 lg:overflow-hidden">
            {/* Left: beginner explanation */}
            <section className="min-h-0 overflow-y-auto border-[#e9e9e7] px-6 py-8 sm:px-10 lg:border-r">
              <div className="flex items-center gap-3">
                <StatusMark state={detail.status} />
                <p
                  className={cn(
                    "text-[13px] font-medium",
                    detail.status === "pass" && "text-[#0f7b6c]",
                    detail.status === "partial" && "text-[#9a6700]",
                    detail.status === "fail" && "text-[#c4554d]",
                  )}
                >
                  {statusLabel(detail.status)}
                </p>
              </div>
              <h1 className="mt-3 text-[28px] leading-[1.2] font-bold tracking-[-0.02em] text-[#37352f]">
                {detail.label}
              </h1>

              <CheckConceptViz className="mt-6" picture={detail.picture} />

              <h2 className="mt-8 text-[15px] font-semibold text-[#37352f]">
                In plain words
              </h2>
              <p className="mt-2 text-[15px] leading-6 text-[#37352f]">
                {detail.explanation}
              </p>

              {detail.whatsNeeded ? (
                <>
                  <h2 className="mt-8 text-[15px] font-semibold text-[#37352f]">
                    What’s missing
                  </h2>
                  <p className="mt-2 text-[15px] leading-6 text-[#37352f]">
                    {detail.whatsNeeded}
                  </p>
                </>
              ) : (
                <p className="mt-6 text-[14px] leading-5 text-[#787774]">
                  This one looks good enough for now. You can still use the
                  prompt on the right for optional hardening.
                </p>
              )}
            </section>

            {/* Right: IDE-style code + agent prompt */}
            <section className="min-h-0 space-y-5 overflow-y-auto bg-[#1a1a1a] px-4 py-5 sm:px-5">
              <div>
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <h2 className="font-mono text-[11px] font-medium tracking-[0.08em] text-[#9d9d9d] uppercase">
                    Current code
                  </h2>
                  <span className="text-[11px] text-[#6e6e6e]">
                    What’s in the repo today
                  </span>
                </div>
                {detail.currentSnippets.length ? (
                  <div className="space-y-3">
                    {detail.currentSnippets.map((snip, i) => (
                      <IdeCodeBlock
                        key={`cur-${snip.path}-${i}`}
                        path={snip.path}
                        why={snip.why}
                        code={snip.code}
                        tone="current"
                      />
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-[#3c3c3c] px-3 py-4 font-mono text-[12px] text-[#6e6e6e]">
                    // No matching current code for this check
                  </p>
                )}
              </div>

              <div>
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <h2 className="font-mono text-[11px] font-medium tracking-[0.08em] text-[#89d185] uppercase">
                    What to add
                  </h2>
                  <span className="text-[11px] text-[#6e6e6e]">
                    Change that would make this pass
                  </span>
                </div>
                {detail.proposedSnippets.length ? (
                  <div className="space-y-3">
                    {detail.proposedSnippets.map((snip, i) => (
                      <IdeCodeBlock
                        key={`add-${snip.path}-${i}`}
                        path={snip.path}
                        why={snip.why}
                        code={snip.code}
                        tone="proposed"
                      />
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-[#3c3c3c] px-3 py-4 font-mono text-[12px] text-[#6e6e6e]">
                    // Nothing extra to add
                  </p>
                )}
              </div>

              <div className="overflow-hidden rounded-lg border border-[#3c3c3c] bg-[#1e1e1e]">
                <div className="flex items-center justify-between gap-2 border-b border-[#2d2d2d] bg-[#252526] px-3 py-2">
                  <div className="min-w-0">
                    <p className="font-mono text-[11px] text-[#cccccc]">
                      prompt.md
                    </p>
                    <p className="truncate text-[10px] text-[#6e6e6e]">
                      Paste into Cursor, Codex, or Claude Code
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyPrompt()}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-[#3c3c3c] bg-[#2d2d2d] px-2 py-1 text-[11px] font-medium text-[#cccccc] hover:bg-[#3c3c3c]"
                  >
                    <Copy className="size-3" />
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap p-3 font-mono text-[12px] leading-5 text-[#d4d4d4]">
                  {detail.agentPrompt}
                </pre>
              </div>
            </section>
          </div>
        )}

        {error ? (
          <p
            role="alert"
            className="border-t border-[#e9e9e7] bg-[#fcebdd] px-6 py-2 text-[13px] text-[#854f0b]"
          >
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 w-full overflow-y-auto bg-white">
      <div className="mx-auto w-full max-w-[720px] px-12 pb-24 pt-10 sm:px-16 sm:pt-14">
        <h1 className="text-[40px] leading-[1.15] font-bold tracking-[-0.02em] text-[#37352f]">
          {feature}
        </h1>
        <p className="mt-3 text-[15px] leading-6 text-[#787774]">
          {finished
            ? "Open any check to see the related code, why it passed or failed, and a prompt you can paste into Cursor."
            : "These are the checks we’ll run on the repo for this feature. Edit or add anything you want covered, then hit Check."}
        </p>

        {loadingSuggest ? (
          <div className="mt-10 flex items-center gap-2 text-[14px] text-[#787774]">
            <Loader2 className="size-4 animate-spin" />
            Drafting checks…
          </div>
        ) : (
          <>
            <ul className="mt-8 space-y-1">
              {checks.map((check) => {
                const state = rowState[check.id] ?? "idle";
                const result = resultsById[check.id];
                const openable =
                  finished &&
                  (state === "pass" ||
                    state === "partial" ||
                    state === "fail");
                return (
                  <li key={check.id} className="rounded-[6px] px-1 py-1.5">
                    <div className="flex items-start gap-3">
                      <div className="mt-1.5">
                        <StatusMark state={state} />
                      </div>
                      <div className="min-w-0 flex-1">
                        {openable ? (
                          <button
                            type="button"
                            onClick={() => void openCheck(check.id)}
                            className="w-full rounded-[3px] px-1 py-0.5 text-left text-[15px] leading-6 text-[#37352f] underline decoration-[#d3d1cb] underline-offset-[3px] hover:bg-[#efefee] hover:decoration-[#37352f]/40"
                          >
                            {check.label}
                          </button>
                        ) : (
                          <input
                            value={check.label}
                            disabled={running || finished}
                            onChange={(e) =>
                              updateLabel(check.id, e.target.value)
                            }
                            className={cn(
                              "w-full bg-transparent text-[15px] leading-6 text-[#37352f] outline-none",
                              "rounded-[3px] px-1 py-0.5 focus:bg-[#efefee]",
                              (running || finished) && "opacity-90",
                            )}
                          />
                        )}
                        {result?.note ? (
                          <p
                            className={cn(
                              "mt-1 px-1 text-[13px] leading-5",
                              state === "pass" && "text-[#0f7b6c]",
                              state === "partial" && "text-[#9a6700]",
                              state === "fail" && "text-[#c4554d]",
                              (state === "checking" || state === "idle") &&
                                "text-[#787774]",
                            )}
                          >
                            {result.note}
                          </p>
                        ) : null}
                      </div>
                      {!running && !finished ? (
                        <button
                          type="button"
                          onClick={() => removeCheck(check.id)}
                          className="mt-1 rounded p-1 text-[#9b9a97] hover:bg-[#efefee] hover:text-[#37352f]"
                          aria-label="Remove check"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>

            {!running && !finished ? (
              <form
                className="mt-4 flex gap-2 px-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  addCheck();
                }}
              >
                <input
                  value={draftLabel}
                  onChange={(e) => setDraftLabel(e.target.value)}
                  placeholder="Add another check…"
                  className="h-9 min-w-0 flex-1 rounded-[4px] border border-transparent bg-transparent px-2 text-[14px] text-[#37352f] outline-none placeholder:text-[#b4b2ae] hover:bg-[#efefee] focus:border-[#d3d1cb] focus:bg-white"
                />
                <button
                  type="submit"
                  disabled={!draftLabel.trim()}
                  className="inline-flex h-9 items-center gap-1 rounded-[4px] px-2 text-[13px] font-medium text-[#37352f] hover:bg-[#efefee] disabled:opacity-40"
                >
                  <Plus className="size-3.5" />
                  Add
                </button>
              </form>
            ) : null}

            {error ? (
              <p
                role="alert"
                className="mt-4 rounded-[6px] bg-[#fcebdd] px-3 py-2 text-[13px] text-[#854f0b]"
              >
                {error}
              </p>
            ) : null}

            <div className="mt-8 flex items-center gap-3">
              <button
                type="button"
                onClick={() => void runChecks()}
                disabled={
                  running || checks.every((c) => !c.label.trim())
                }
                className="inline-flex h-9 items-center justify-center gap-2 rounded-[6px] bg-[#2383e2] px-4 text-[14px] font-medium text-white hover:bg-[#1a6fc2] disabled:opacity-40"
              >
                {running ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : null}
                {running ? "Checking…" : finished ? "Re-check" : "Check"}
              </button>
              {finished ? (
                <span className="text-[12px] text-[#9b9a97]">
                  Click a check for code + a Cursor prompt
                </span>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
