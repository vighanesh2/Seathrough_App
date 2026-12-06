"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { LessonSkeleton } from "@/components/voice-tutor/LoadingDots";
import { VoiceOrb, type VoiceOrbState } from "@/components/voice-tutor/VoiceOrb";
import { WhiteboardBoard } from "@/components/voice-tutor/WhiteboardBoard";
import { toUserFacingError } from "@/lib/errors/userFacing";
import { requestVibeKnowLesson } from "@/lib/vibe-know/client";
import type { VibeKnowMap } from "@/lib/vibe-know/types";
import { streamSpeakTutorLine } from "@/lib/voice-tutor/streamSpeak";
import type { VoiceLessonPlan } from "@/lib/voice-tutor/sessionTypes";
import type { WhiteboardSession } from "@/lib/voice-tutor/whiteboard/schema";
import { cn } from "@/lib/utils";

const SUGGESTIONS = [
  "How does login work?",
  "Where does money get charged?",
  "What tables hold users?",
  "What breaks if I change the API?",
];

type Props = {
  map: VibeKnowMap;
};

export function RepoLessonPanel({ map }: Props) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<VoiceLessonPlan | null>(null);
  const [whiteboard, setWhiteboard] = useState<WhiteboardSession | null>(null);
  const [beatIndex, setBeatIndex] = useState(0);
  const [orbState, setOrbState] = useState<VoiceOrbState>("idle");
  const [paused, setPaused] = useState(false);

  const askAbortRef = useRef<AbortController | null>(null);
  const speakAbortRef = useRef<AbortController | null>(null);
  const deliveryGenRef = useRef(0);
  const planRef = useRef<VoiceLessonPlan | null>(null);
  const pausedRef = useRef(false);

  useEffect(() => {
    return () => {
      deliveryGenRef.current += 1;
      askAbortRef.current?.abort();
      speakAbortRef.current?.abort();
    };
  }, []);

  const beatSpeechMs = useMemo(() => {
    if (!plan) return [];
    // Pen pacing hint while TTS plays the real line.
    return plan.beats.map((b) =>
      Math.min(14_000, Math.max(3200, b.say.length * 60)),
    );
  }, [plan]);

  function stopSpeech() {
    speakAbortRef.current?.abort();
    speakAbortRef.current = null;
  }

  async function speakLine(text: string, gen: number): Promise<boolean> {
    stopSpeech();
    const ac = new AbortController();
    speakAbortRef.current = ac;
    setOrbState("speaking");
    try {
      await streamSpeakTutorLine(text, ac.signal);
      return gen === deliveryGenRef.current && !pausedRef.current;
    } catch (err) {
      if ((err as Error).name === "AbortError") return false;
      throw err;
    } finally {
      if (speakAbortRef.current === ac) speakAbortRef.current = null;
    }
  }

  async function deliverFrom(start: number, nextPlan: VoiceLessonPlan) {
    const gen = ++deliveryGenRef.current;
    planRef.current = nextPlan;
    pausedRef.current = false;
    setPaused(false);

    for (let i = start; i < nextPlan.beats.length; i += 1) {
      if (gen !== deliveryGenRef.current || pausedRef.current) return;
      setBeatIndex(i);
      const say = nextPlan.beats[i]?.say?.trim();
      if (!say) continue;
      try {
        const ok = await speakLine(say, gen);
        if (!ok) {
          if (gen === deliveryGenRef.current && !pausedRef.current) {
            setOrbState("idle");
          }
          return;
        }
      } catch (err) {
        if (gen !== deliveryGenRef.current) return;
        setOrbState("error");
        setError(
          toUserFacingError(err, "Couldn't play the tutor voice for this step."),
        );
        return;
      }
    }

    if (gen === deliveryGenRef.current) {
      setOrbState("idle");
    }
  }

  function togglePause() {
    if (!planRef.current) return;
    if (pausedRef.current) {
      pausedRef.current = false;
      setPaused(false);
      void deliverFrom(beatIndex, planRef.current);
      return;
    }
    pausedRef.current = true;
    setPaused(true);
    deliveryGenRef.current += 1;
    stopSpeech();
    setOrbState("idle");
  }

  async function ask(raw: string) {
    const value = raw.trim();
    if (!value || busy) return;

    askAbortRef.current?.abort();
    stopSpeech();
    deliveryGenRef.current += 1;
    pausedRef.current = false;
    setPaused(false);

    const ac = new AbortController();
    askAbortRef.current = ac;
    setBusy(true);
    setError(null);
    setPlan(null);
    planRef.current = null;
    setWhiteboard(null);
    setBeatIndex(0);
    setQuestion(value);
    setOrbState("thinking");

    try {
      const lesson = await requestVibeKnowLesson(value, map, ac.signal);
      if (ac.signal.aborted) return;
      setPlan(lesson.plan);
      planRef.current = lesson.plan;
      setWhiteboard(lesson.whiteboard);
      setBeatIndex(0);
      void deliverFrom(0, lesson.plan);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError(toUserFacingError(err, "Couldn't build that whiteboard lesson."));
      setOrbState("error");
    } finally {
      if (askAbortRef.current === ac) askAbortRef.current = null;
      if (!ac.signal.aborted) setBusy(false);
    }
  }

  const repoShort = map.fullName.split("/")[1] || map.fullName;

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-white">
      <div className="border-b border-[#e8e8e8] px-4 py-3">
        <p className="text-[13px] font-medium text-[#171717]">Whiteboard lesson</p>
        <p className="mt-0.5 text-[12px] text-[#737373]">
          Ask anything about {repoShort}. The tutor draws it and talks you through
          it in plain words.
        </p>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden bg-[#f7f7f8]">
        {whiteboard ? (
          <div className="h-full min-h-0 overflow-y-auto overscroll-contain p-3 pb-28">
            <WhiteboardBoard
              session={whiteboard}
              activeBeatIndex={beatIndex}
              beatSpeechMs={beatSpeechMs}
              halted={paused}
              preparing={busy ? "Planning a simple lesson…" : null}
              className="rounded-xl border border-[#e8e8e8] bg-white"
            />
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-6 pb-24 text-center">
            {busy ? (
              <LessonSkeleton
                label="Making a super-simple board lesson…"
                reveal
                className="mx-auto"
              />
            ) : (
              <>
                <p className="text-[15px] font-medium text-[#171717]">
                  What do you want explained simply?
                </p>
                <p className="mt-1 max-w-md text-[13px] text-[#737373]">
                  Tap the orb after it starts talking to pause or continue.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void ask(s)}
                      className="rounded-md border border-[#e8e8e8] bg-white px-2.5 py-1.5 text-[12px] text-[#525252] hover:bg-[#fafafa]"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-4">
          <VoiceOrb
            state={orbState}
            variant="dock"
            showLabel={false}
            className="pointer-events-auto"
            micOn={false}
            onPress={plan ? () => togglePause() : undefined}
            pressLabel={
              !plan
                ? undefined
                : paused
                  ? "Continue lesson"
                  : "Pause lesson"
            }
            loadingLabel={
              busy
                ? "Planning…"
                : orbState === "thinking"
                  ? "Thinking…"
                  : null
            }
          />
        </div>
      </div>

      <form
        className="flex gap-2 border-t border-[#e8e8e8] bg-white p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={busy}
          placeholder="Ask about this repo in plain English…"
          className="h-10 min-w-0 flex-1 rounded-lg border border-[#e8e8e8] bg-white px-3 text-[13px] outline-none focus:border-[#171717] disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
          className={cn(
            "inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#171717] px-3 text-[13px] font-medium text-white disabled:opacity-40",
          )}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
          Teach
        </button>
      </form>

      {error ? (
        <p
          role="alert"
          className="border-t border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] text-[#b91c1c]"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
