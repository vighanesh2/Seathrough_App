"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  FileUp,
  Loader2,
  Mic,
  MicOff,
  PanelLeft,
  Paperclip,
  RotateCcw,
  X,
} from "lucide-react";
import { AuthModal } from "@/components/AuthModal";
import { useAuth } from "@/components/AuthProvider";
import { Button } from "@/components/ui/button";
import { HistoryRail } from "@/components/voice-tutor/HistoryRail";
import { toUserFacingError } from "@/lib/errors/userFacing";
import {
  clearQuizAttach,
  requestGenerateQuiz,
  requestQuizAttach,
} from "@/lib/generate-quizzes/client";
import {
  deleteQuizHistory,
  getQuizHistory,
  hasUsedAnonymousQuiz,
  listQuizHistory,
  markAnonymousQuizUsed,
  saveQuizHistory,
  type QuizHistorySession,
} from "@/lib/generate-quizzes/historyStore";
import {
  DEFAULT_QUIZ_COUNT,
  type QuizSet,
} from "@/lib/generate-quizzes/types";
import { INSPECT_CHIP } from "@/lib/smart-tutor/chrome";
import type { AttachmentMeta } from "@/lib/voice-tutor/attach";
import { requestVoiceTutorListen } from "@/lib/voice-tutor/client";
import { cn } from "@/lib/utils";

type Stage = "prompt" | "quiz" | "done";

const ACCEPT =
  "application/pdf,.pdf,.docx,image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

const COUNT_OPTIONS = [4, 6, 8, 10] as const;

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
}

function pickRecorderMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  for (const mime of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

export function GenerateQuizzesWorkspace() {
  const { user, accessToken, loading: authLoading } = useAuth();
  const signedIn = Boolean(user || accessToken);
  const signedInRef = useRef(signedIn);
  const authLoadingRef = useRef(authLoading);
  signedInRef.current = signedIn;
  authLoadingRef.current = authLoading;

  const [stage, setStage] = useState<Stage>("prompt");
  const [prompt, setPrompt] = useState("");
  const [count, setCount] = useState<number>(DEFAULT_QUIZ_COUNT);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [attachBusy, setAttachBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attachment, setAttachment] = useState<AttachmentMeta | null>(null);
  const [quiz, setQuiz] = useState<QuizSet | null>(null);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [score, setScore] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [history, setHistory] = useState<QuizHistorySession[]>([]);
  const [sessionId, setSessionId] = useState(() => uid("qz"));
  const [authGateOpen, setAuthGateOpen] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const attachmentIdRef = useRef<string | null>(null);
  const mediaRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const sessionIdRef = useRef(sessionId);
  const scoreRef = useRef(0);
  sessionIdRef.current = sessionId;
  scoreRef.current = score;

  const refreshHistory = useCallback(() => {
    setHistory(listQuizHistory());
  }, []);

  useEffect(() => {
    refreshHistory();
  }, [refreshHistory]);

  useEffect(() => {
    attachmentIdRef.current = attachment?.attachmentId ?? null;
  }, [attachment]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      recorderRef.current?.stop();
      mediaRef.current?.getTracks().forEach((t) => t.stop());
      const id = attachmentIdRef.current;
      if (id) void clearQuizAttach(id);
    };
  }, []);

  // After they sign in from the gate, close it.
  useEffect(() => {
    if (signedIn) setAuthGateOpen(false);
  }, [signedIn]);

  const resetQuizProgress = useCallback(() => {
    setIndex(0);
    setPicked(null);
    setRevealed(false);
    setScore(0);
  }, []);

  async function settleAuth() {
    for (let i = 0; i < 40 && authLoadingRef.current; i += 1) {
      await new Promise((r) => window.setTimeout(r, 100));
    }
  }

  /** One free anonymous quiz; then sign-in is required to create more. */
  async function requireGenerateAccess(): Promise<boolean> {
    await settleAuth();
    if (signedInRef.current) return true;
    if (!hasUsedAnonymousQuiz()) return true;
    setAuthGateOpen(true);
    return false;
  }

  function persistSession(patch: Partial<QuizHistorySession> & { quiz: QuizSet }) {
    const now = Date.now();
    const existing = getQuizHistory(sessionIdRef.current);
    const label =
      patch.label ||
      patch.quiz.title ||
      existing?.label ||
      "Practice quiz";
    const session: QuizHistorySession = {
      id: sessionIdRef.current,
      label,
      topic: patch.topic || patch.quiz.title || existing?.topic || label,
      prompt: patch.prompt ?? existing?.prompt ?? prompt,
      attachmentName: patch.attachmentName ?? existing?.attachmentName,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      ended: patch.ended ?? existing?.ended,
      score: patch.score ?? existing?.score,
      total: patch.total ?? existing?.total ?? patch.quiz.items.length,
      quiz: patch.quiz,
    };
    saveQuizHistory(session);
    refreshHistory();
  }

  async function clearAttachment() {
    const id = attachmentIdRef.current;
    setAttachment(null);
    attachmentIdRef.current = null;
    if (id) void clearQuizAttach(id);
  }

  async function handleAttachFile(file: File | undefined) {
    if (!file) return;
    const name = file.name.toLowerCase();
    if (name.endsWith(".doc") && !name.endsWith(".docx")) {
      setError("Old .doc files aren't supported. Save as .docx or PDF and try again.");
      return;
    }
    setError(null);
    setAttachBusy(true);
    try {
      const meta = await requestQuizAttach(file);
      if (attachmentIdRef.current && attachmentIdRef.current !== meta.attachmentId) {
        void clearQuizAttach(attachmentIdRef.current);
      }
      setAttachment(meta);
      attachmentIdRef.current = meta.attachmentId;
    } catch (err) {
      setError(toUserFacingError(err, "Couldn't read that file."));
    } finally {
      setAttachBusy(false);
    }
  }

  async function generate(fromPrompt?: string) {
    const text = (fromPrompt ?? prompt).trim();
    if (!text && !attachmentIdRef.current) {
      setError("Type a topic, speak one, or attach notes first.");
      return;
    }
    if (!(await requireGenerateAccess())) {
      setError("Sign up or log in to create another quiz.");
      return;
    }

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    setError(null);
    try {
      const next = await requestGenerateQuiz({
        prompt: text || undefined,
        attachmentId: attachmentIdRef.current ?? undefined,
        count,
        signal: ac.signal,
      });
      // Fresh id for each generated quiz so history lists each set.
      const nextId = uid("qz");
      setSessionId(nextId);
      sessionIdRef.current = nextId;
      setQuiz(next);
      resetQuizProgress();
      setStage("quiz");
      if (fromPrompt) setPrompt(fromPrompt);
      persistSession({
        quiz: next,
        label: next.title,
        topic: next.title,
        prompt: text || attachment?.name || "Attached notes",
        attachmentName: attachment?.name,
        ended: false,
      });
      if (!signedInRef.current) {
        markAnonymousQuizUsed();
      }
      setHistoryOpen(true);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError(toUserFacingError(err, "Couldn't generate that quiz."));
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setBusy(false);
    }
  }

  async function stopListeningAndTranscribe() {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      setListening(false);
      return;
    }
    const blob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        resolve(
          new Blob(chunksRef.current, {
            type: recorder.mimeType || "audio/webm",
          }),
        );
      };
      recorder.stop();
    });
    mediaRef.current?.getTracks().forEach((t) => t.stop());
    mediaRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    setListening(false);

    if (blob.size < 800) {
      setError("Didn't catch that — hold the mic a bit longer.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const transcript = await requestVoiceTutorListen(blob);
      setPrompt(transcript);
      await generate(transcript);
    } catch (err) {
      setError(toUserFacingError(err, "Couldn't hear that. Try typing instead."));
      setBusy(false);
    }
  }

  async function toggleListen() {
    if (listening) {
      await stopListeningAndTranscribe();
      return;
    }
    if (busy || attachBusy) return;
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = pickRecorderMime();
      const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      mediaRef.current = stream;
      recorderRef.current = recorder;
      recorder.start(200);
      setListening(true);
    } catch {
      setError("Microphone permission is needed to speak a topic.");
    }
  }

  function checkAnswer() {
    if (picked === null || !quiz) return;
    if (!revealed) {
      if (picked === quiz.items[index]!.correctIndex) {
        setScore((s) => s + 1);
      }
      setRevealed(true);
      return;
    }
    if (index + 1 >= quiz.items.length) {
      persistSession({
        quiz,
        ended: true,
        score: scoreRef.current,
        total: quiz.items.length,
      });
      // After the free quiz, ask them to sign up before making more.
      if (!signedInRef.current && hasUsedAnonymousQuiz()) {
        setAuthGateOpen(true);
      }
      setStage("done");
      return;
    }
    setIndex((i) => i + 1);
    setPicked(null);
    setRevealed(false);
  }

  function softReset() {
    abortRef.current?.abort();
    setSessionId(uid("qz"));
    setStage("prompt");
    setQuiz(null);
    resetQuizProgress();
    setError(null);
    setPrompt("");
    void clearAttachment();
  }

  async function startOver() {
    if (!(await requireGenerateAccess())) {
      setError("Sign up or log in to create another quiz.");
      return;
    }
    softReset();
  }

  function openHistory(id: string) {
    const session = getQuizHistory(id);
    if (!session) return;
    setSessionId(session.id);
    sessionIdRef.current = session.id;
    setQuiz(session.quiz);
    setPrompt(session.prompt);
    setCount(session.quiz.items.length);
    resetQuizProgress();
    if (typeof session.score === "number" && session.ended) {
      setScore(session.score);
      setStage("done");
    } else {
      setStage("quiz");
    }
    setError(null);
  }

  function newFromHistory() {
    void startOver();
  }

  const item = quiz?.items[index];
  const progress = quiz ? `${index + 1} / ${quiz.items.length}` : "";

  return (
    <div className="fixed inset-0 flex bg-[#f4f4f6] font-[family-name:var(--font-geist)] text-[#16161a]">
      <AuthModal
        open={authGateOpen}
        required={!signedIn}
        initialMode="signup"
        onClose={() => {
          if (!signedIn) return;
          setAuthGateOpen(false);
        }}
        onSuccess={() => setAuthGateOpen(false)}
      />

      {historyOpen ? (
        <div className="hidden h-full w-[min(18rem,34vw)] shrink-0 md:block">
          <HistoryRail
            sessions={history}
            activeId={sessionId}
            onSelect={openHistory}
            onDelete={(id) => {
              deleteQuizHistory(id);
              refreshHistory();
              if (id === sessionId) softReset();
            }}
            onNew={() => void newFromHistory()}
            ariaLabel="Quiz history"
            listTitle="Quizzes"
            emptyText="Generated quizzes show up here so you can retry them later."
            deleteLabel="Delete quiz"
          />
        </div>
      ) : null}

      <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col">
        <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start justify-between gap-3 p-3">
          <div className="pointer-events-auto flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={cn("gap-1.5", INSPECT_CHIP)}
              onClick={() => setHistoryOpen((v) => !v)}
              aria-label="History"
            >
              <PanelLeft className="size-3.5" />
              <span className="hidden sm:inline">History</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              asChild
              className={cn("gap-1.5", INSPECT_CHIP)}
            >
              <Link href="/" aria-label="Back to home">
                <ArrowLeft className="size-3.5" />
                <span className="hidden sm:inline">Back</span>
              </Link>
            </Button>
          </div>
        </header>

        <main className="relative flex min-h-0 flex-1 flex-col pt-14">
          <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col overflow-y-auto px-4 py-6 sm:px-6">
            {stage === "prompt" ? (
              <div className="mx-auto w-full max-w-xl">
                <p className="text-[11px] font-semibold tracking-[0.14em] text-[#1b6ca8] uppercase">
                  Generate Quizzes
                </p>
                <h1 className="mt-2 text-[28px] font-semibold tracking-[-0.03em]">
                  What should we quiz you on?
                </h1>

                <div className="mt-5 overflow-hidden rounded-2xl border border-[#e4e4e7] bg-white shadow-[0_1px_0_rgba(22,22,26,0.04)]">
                  <textarea
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    rows={4}
                    placeholder="e.g. Photosynthesis for a biology midterm — or attach your notes"
                    disabled={busy || listening}
                    className="w-full resize-none bg-transparent px-4 pt-4 pb-2 text-[15px] outline-none placeholder:text-[#a1a1aa] disabled:opacity-60"
                  />

                  {attachment ? (
                    <div className="mx-4 mb-3 flex items-center gap-2 rounded-lg border border-[#ececee] bg-[#fafafa] px-2.5 py-1.5 text-[12px] text-[#3f3f46]">
                      <Paperclip className="size-3.5 shrink-0 text-[#71717a]" />
                      <span className="min-w-0 flex-1 truncate" title={attachment.name}>
                        {attachBusy ? "Reading…" : attachment.name}
                        {!attachBusy && attachment.chunkCount > 1
                          ? ` · ${attachment.chunkCount} sections`
                          : ""}
                      </span>
                      <button
                        type="button"
                        aria-label="Remove attachment"
                        onClick={() => void clearAttachment()}
                        className="grid size-7 place-items-center rounded-md text-[#71717a] hover:bg-white hover:text-[#16161a]"
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  ) : null}

                  <div className="flex items-center gap-2 border-t border-[#ececee] px-3 py-2.5">
                    <input
                      ref={fileRef}
                      type="file"
                      accept={ACCEPT}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        void handleAttachFile(file);
                      }}
                    />
                    <button
                      type="button"
                      disabled={busy || attachBusy || listening}
                      onClick={() => fileRef.current?.click()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-[#3f3f46] transition hover:bg-[#f4f4f6] disabled:opacity-40"
                    >
                      <FileUp className="size-4" />
                      Attach
                    </button>

                    <button
                      type="button"
                      disabled={busy || attachBusy}
                      onClick={() => void toggleListen()}
                      aria-pressed={listening}
                      className={cn(
                        "inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] transition disabled:opacity-40",
                        listening
                          ? "bg-[#16161a] text-white"
                          : "text-[#3f3f46] hover:bg-[#f4f4f6]",
                      )}
                    >
                      {listening ? (
                        <MicOff className="size-4" />
                      ) : (
                        <Mic className="size-4" />
                      )}
                      {listening ? "Stop" : "Speak"}
                    </button>

                    <div className="ml-auto flex items-center gap-1">
                      {COUNT_OPTIONS.map((n) => (
                        <button
                          key={n}
                          type="button"
                          disabled={busy}
                          onClick={() => setCount(n)}
                          className={cn(
                            "grid h-8 min-w-8 place-items-center rounded-md px-2 text-[12px] font-medium transition",
                            count === n
                              ? "bg-[#eef6fc] text-[#1b6ca8]"
                              : "text-[#71717a] hover:bg-[#f4f4f6]",
                          )}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {error ? (
                  <p
                    role="alert"
                    className="mt-3 rounded-lg border border-[#f3d4d4] bg-[#fdf3f3] px-3 py-2 text-[13px] text-[#c24545]"
                  >
                    {error}
                  </p>
                ) : null}

                <button
                  type="button"
                  disabled={
                    busy ||
                    attachBusy ||
                    listening ||
                    (!prompt.trim() && !attachment)
                  }
                  onClick={() => void generate()}
                  className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#16161a] text-[15px] font-medium text-white transition hover:bg-[#2a2a2e] disabled:opacity-40"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                  {busy ? "Writing your quiz…" : "Generate quiz"}
                </button>
              </div>
            ) : null}

            {stage === "quiz" && quiz && item ? (
              <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold tracking-[0.14em] text-[#1b6ca8] uppercase">
                      {progress}
                    </p>
                    <h1 className="mt-1 truncate text-[22px] font-semibold tracking-[-0.02em]">
                      {quiz.title}
                    </h1>
                    {quiz.intro ? (
                      <p className="mt-1 text-[13px] text-[#71717a]">{quiz.intro}</p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => void startOver()}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-[#71717a] hover:bg-white hover:text-[#16161a]"
                  >
                    <RotateCcw className="size-3.5" />
                    New
                  </button>
                </div>

                <div className="mt-6 flex flex-1 flex-col">
                  <div className="rounded-3xl border border-[#ececee] bg-white p-6 shadow-[0_16px_40px_rgba(22,22,26,0.06)] sm:p-8">
                    <p className="text-[20px] leading-8 font-semibold tracking-[-0.02em] text-[#16161a] sm:text-[24px] sm:leading-9">
                      {item.question}
                    </p>
                    <div className="mt-6 grid gap-3">
                      {item.options.map((opt, oi) => {
                        const selected = picked === oi;
                        const correct = revealed && oi === item.correctIndex;
                        const wrong =
                          revealed && selected && oi !== item.correctIndex;
                        return (
                          <button
                            key={`${oi}-${opt}`}
                            type="button"
                            disabled={revealed}
                            onClick={() => setPicked(oi)}
                            className={cn(
                              "rounded-2xl border px-4 py-4 text-left text-[15px] leading-6 transition sm:text-[16px]",
                              correct
                                ? "border-emerald-300 bg-emerald-50 text-emerald-950"
                                : wrong
                                  ? "border-red-300 bg-red-50 text-red-950"
                                  : selected
                                    ? "border-[#1b6ca8] bg-[#eef6fc] text-[#16161a] ring-2 ring-[#1b6ca8]/20"
                                    : "border-[#ececee] bg-[#fafafa] text-[#3f3f46] hover:border-[#d4d4d8] hover:bg-white",
                            )}
                          >
                            <span className="mr-2 inline-grid size-6 place-items-center rounded-full bg-white/80 text-[12px] font-semibold text-[#71717a]">
                              {String.fromCharCode(65 + oi)}
                            </span>
                            {opt}
                          </button>
                        );
                      })}
                    </div>

                    {revealed ? (
                      <p className="mt-5 rounded-xl bg-[#f4f4f6] px-4 py-3 text-[14px] leading-6 text-[#3f3f46]">
                        {picked === item.correctIndex ? (
                          <span className="mb-1 inline-flex items-center gap-1 font-medium text-emerald-700">
                            <Check className="size-4" /> Correct
                          </span>
                        ) : (
                          <span className="mb-1 block font-medium text-[#c24545]">
                            Not quite
                          </span>
                        )}
                        <span className="block">{item.explanation}</span>
                      </p>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    disabled={picked === null}
                    onClick={checkAnswer}
                    className="mt-5 flex h-12 w-full items-center justify-center rounded-2xl bg-[#16161a] text-[15px] font-medium text-white transition hover:bg-[#2a2a2e] disabled:opacity-40"
                  >
                    {!revealed
                      ? "Check answer"
                      : index + 1 >= quiz.items.length
                        ? "See score"
                        : "Next question"}
                  </button>
                </div>
              </div>
            ) : null}

            {stage === "done" && quiz ? (
              <div className="mx-auto w-full max-w-xl text-center">
                <p className="text-[11px] font-semibold tracking-[0.14em] text-[#1b6ca8] uppercase">
                  Quiz complete
                </p>
                <h1 className="mt-2 text-[32px] font-semibold tracking-[-0.03em]">
                  {score} / {quiz.items.length}
                </h1>
                <p className="mt-2 text-[15px] text-[#71717a]">
                  {score === quiz.items.length
                    ? "Perfect — you know this set cold."
                    : score >= Math.ceil(quiz.items.length * 0.7)
                      ? "Solid work. Retry the misses when you're ready."
                      : "Good start. Generate another set or try again."}
                </p>
                <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                  <button
                    type="button"
                    onClick={() => {
                      resetQuizProgress();
                      setStage("quiz");
                    }}
                    className="flex h-12 flex-1 items-center justify-center rounded-2xl border border-[#e4e4e7] bg-white text-[15px] font-medium transition hover:bg-[#fafafa]"
                  >
                    Retry same quiz
                  </button>
                  <button
                    type="button"
                    onClick={() => void startOver()}
                    className="flex h-12 flex-1 items-center justify-center rounded-2xl bg-[#16161a] text-[15px] font-medium text-white transition hover:bg-[#2a2a2e]"
                  >
                    New quiz
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}
