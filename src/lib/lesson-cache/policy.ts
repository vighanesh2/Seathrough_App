import type { CachePolicy } from "@/lib/lesson-cache/withLessonCache";

/**
 * Conservative, backend-only rules for what may go in the SHARED public cache.
 * When unsure, bypass. Nothing here trusts a client-supplied "public" flag.
 */

const MAX_QUESTION_CHARS = 200;
const MAX_SAID_CHARS = 300;

/** Personal data / secrets: never share lessons generated from these. */
const PERSONAL = [
  /[\w.+-]+@[\w-]+\.[\w.-]+/, // email
  /(?:\+?\d[\s().-]?){9,}/, // phone-ish / long id numbers
  /https?:\/\/|www\./i, // links (private docs, tokens in URLs)
  /\b(?:sk|pk|rk|ghp|gho|xox[abp])[-_][A-Za-z0-9]{8,}/, // API-key shapes
  /\b(?:password|passcode|api[ _-]?key|secret|token|ssn|social security|credit card)\b/i,
  /\bmy name(?:'s| is)\b/i,
  /\b(?:i am|i'm)\s+[A-Z][a-z]+\b/, // "I'm Priya" (capitalised name after I am)
  /\bmy (?:teacher|professor|prof|school|college|university|class|course|syllabus|lecture|notes|homework|assignment|exam|test|quiz|grade|grades|score|marks|essay|project|code|repo|company|boss|doctor|diagnosis)\b/i,
];

/** Live / time-sensitive asks go stale; skip them. */
const TIME_SENSITIVE =
  /\b(?:today|tonight|yesterday|tomorrow|this (?:week|month|year|morning)|right now|currently|latest|recent(?:ly)?|breaking|news|headline|live|price|prices|stock|stocks|share price|crypto|bitcoin|weather|forecast|score|scores|election|poll|polls|trending|upcoming|20[2-9]\d)\b/i;

/** The student explicitly wants something fresh. */
const WANTS_NEW =
  /\b(?:another|different|new|fresh|alternative|alternate|other) (?:example|explanation|way|approach|solution|version|one|lesson)\b|\b(?:again|regenerate|redo|re-?explain|one more)\b/i;

/** Pronoun-led asks lean on earlier context ("explain it", "what about that"). */
const REFERS_BACK = /^(?:and |but |so )?(?:it|that|this|those|these|they|them|he|she)\b|\b(?:what you (?:said|just said)|the (?:last|previous) (?:one|lesson|answer))\b/i;

export function screenText(text: string): string | null {
  if (PERSONAL.some((re) => re.test(text))) return "personal_data";
  if (TIME_SENSITIVE.test(text)) return "time_sensitive";
  if (WANTS_NEW.test(text)) return "wants_new";
  return null;
}


/**
 * A fresh topic is planned from the topic alone (no chat history), so the same
 * topic shares one cached lesson. Stable key: trimmed, single-spaced, no
 * trailing punctuation, lower case.
 */
export function topicOnly(topic: string): string {
  return topic.replace(/\s+/g, " ").trim().replace(/[.?!…]+$/u, "").trim().toLowerCase();
}

/** Same selection brain.ts uses for its learner block (last 4 user lines). */
export function studentSaidFor(messages: Array<{ role: string; text: string }>): string[] {
  return messages
    .filter((m) => m.role === "user")
    .slice(-4)
    .map((m) => m.text.trim())
    .filter(Boolean);
}

export function voicePlanCachePolicy(input: {
  question: string;
  messages: Array<{ role: string; text: string }>;
  diagrams: boolean;
  style: string;
  attachmentId?: string;
  priorLesson?: unknown;
  /** Model/prompt identity — every input that changes generation. */
  generation: Record<string, unknown> | null;
}): CachePolicy {
  if (input.attachmentId) return { eligible: false, reason: "attachment" };
  if (input.priorLesson) return { eligible: false, reason: "follow_up" };
  if (input.style !== "default") return { eligible: false, reason: "live_style" };
  if (!input.generation) return { eligible: false, reason: "no_model_config" };

  const question = input.question.trim();
  if (question.length < 2 || question.length > MAX_QUESTION_CHARS) {
    return { eligible: false, reason: "question_length" };
  }
  if (REFERS_BACK.test(question)) return { eligible: false, reason: "refers_back" };

  // brain.ts feeds these lines into the plan prompt, so they are part of the key
  // verbatim (no normalisation) and screened like the question.
  const said = studentSaidFor(input.messages);
  if (said.some((t) => t.length > MAX_SAID_CHARS)) return { eligible: false, reason: "said_length" };
  for (const text of [question, ...said]) {
    const why = screenText(text);
    if (why) return { eligible: false, reason: why };
  }

  return {
    eligible: true,
    context: {
      scope: "public",
      // Exact text, only outer whitespace trimmed: code, math and case stay intact.
      question,
      studentSaid: said,
      diagrams: input.diagrams,
      style: input.style,
      generation: input.generation,
    },
  };
}

/**
 * Whiteboards are a function of (plan, style, model, prompt). The key contains
 * the full plan hash, so a hit is only possible for a caller who already holds
 * the identical plan — content-addressed, nothing new is disclosed. Live news
 * boards are still skipped.
 */
export function whiteboardCachePolicy(input: {
  plan: unknown;
  style: string;
  generation: Record<string, unknown> | null;
}): CachePolicy {
  if (input.style !== "default") return { eligible: false, reason: "live_style" };
  if (!input.generation) return { eligible: false, reason: "no_model_config" };
  return {
    eligible: true,
    context: {
      scope: "content_addressed",
      plan: input.plan,
      style: input.style,
      generation: input.generation,
    },
  };
}
