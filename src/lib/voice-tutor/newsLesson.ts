import { jaccard, overlap, tokenize } from "@/lib/news/text";
import { normalizeBoardAnnotations } from "@/lib/voice-tutor/boardAnnotations";
import { cleanTopicLabel } from "@/lib/voice-tutor/intakeShared";
import { isMetaPedagogyText, pickHighlight } from "@/lib/voice-tutor/pickHighlight";
import type { TeachBeat, VoiceLessonPlan } from "@/lib/voice-tutor/sessionTypes";

/**
 * A news lesson is not a definition. The generic tutor shape (definition → key
 * concepts → example) made news restate one headline three times. A news
 * lesson walks the story instead:
 *
 *   What happened → How we got here → The details → Why it matters → What to watch
 *
 * Each section carries facts the others don't; `dropRepeats` enforces that.
 */

export type NewsLessonDraft = {
  topic?: string;
  objective?: string;
  whatHappened?: string;
  background?: string;
  details?: string[] | string;
  whyItMatters?: string;
  outlook?: string;
  highlight?: string;
  rememberTip?: string;
  whyTip?: string;
  checkAsk?: string;
  checkHint?: string;
  checkSuccess?: string;
};

/** Fewest characters a section needs to be worth a beat of its own. */
const MIN_SECTION_CHARS = 40;
/** Two sentences this similar (token overlap) are the same fact. */
const REPEAT_THRESHOLD = 0.55;
/** A sentence whose content words are this contained in another adds nothing new. */
const CONTAINED_THRESHOLD = 0.7;

/** System prompt for the news lesson draft. `research` is the prompt-ready notes block. */
export function newsLessonSystem(research: string, priorBlock = ""): string {
  return `You are explaining a news story to a curious student, like a good explainer: real substance, not a restated headline.
Use ONLY the research block below. Lines starting "Text:" hold the real details; use them. Stories that are headline-only give you the headline and nothing more.

Return ONLY JSON (no markdown, no tool calls):
{
  "topic": "short story label, at most 6 words",
  "objective": "one sentence",
  "whatHappened": "5-6 sentences. Lead with the single most important fact. Then who is involved (name and role), what exactly happened, when, and where, and the headline admission, decision or number. Concrete, not vague.",
  "background": "3-4 sentences: how this came about, the earlier events that led to it, in order, with dates where the research gives them. Empty string if the research gives none.",
  "details": ["5 to 6 items. Each is ONE sentence carrying a DIFFERENT concrete fact that is NOT in whatHappened or background: a name and role, a number, a date, a decision, an admission, a specific exchange, or a short attributed quote. Skip filler such as 'faced questions' or 'the hearing was tense' — if you have no new concrete fact, write fewer items."],
  "whyItMatters": "4-5 sentences of explanation: the stakes, who is affected, what it could change, and why a student should care. This is reasoning, not a restatement of the facts above.",
  "outlook": "2-3 sentences: what the reporting leaves unresolved, where outlets differ or are silent, and anything the research says is expected next. Do NOT predict or speculate beyond the research. If it does not say what comes next, say plainly that it is not yet clear.",
  "highlight": "exact 5-14 word phrase copied word for word from whatHappened",
  "rememberTip": "one short line that fixes the core development in memory",
  "whyTip": "one short line capturing why it matters",
  "checkAsk": "a spoken question asking what happened and why it matters, in the student's own words",
  "checkHint": "a short hint pointing at the main fact",
  "checkSuccess": "short praise"
}

Rules:
- Every fact appears ONCE. If a fact is in whatHappened it must not come back in details, whyItMatters or outlook.
- Be specific: prefer names, roles, numbers, dates and sequence from the Text lines over general words like "contentious", "intense" or "sparked concern".
- Every number, date and name MUST appear in the research. Never invent a quote, figure, cause or motive.
- Never attach a year to an event unless the research states that year for that event. "This year", "in October" or "that same year" are fine when that is all the research says.
- whyItMatters may reason beyond the facts, but mark inference with "could", "may" or "would" and never present a prediction as something that happened.
- Attribute plainly ("NPR reports…", "according to NBC News…"). Match confidence to each story's label: CONFIRMED can be stated as fact; CORROBORATED as "reported by A and B"; SINGLE SOURCE as "X reports…" and not yet confirmed elsewhere.
- If outlets give different figures, say "about" and give the range.
- Say how fresh it is ("as of about 3 hours ago"), using the times in the research.
- For a headline-only story, say only what the headline supports.
- Plain spoken English a student can follow; explain any term the first time it appears.
- Never say "here's what X is about", "let's unpack", "the marked line", "research", "search results", or that you looked anything up.
${research}${priorBlock}`;
}

/** Tighter prompt for the one retry after an unusable draft. */
export function newsLessonRetrySystem(research: string): string {
  return `Return JSON only: { "topic", "whatHappened", "background", "details", "whyItMatters", "outlook", "highlight", "rememberTip", "checkAsk" }.
whatHappened = 5-6 sentences, the most important fact first, then who, what, when, where. background = 3-4 sentences on how it came about ("" if unknown). details = 5 one-sentence items, each a DIFFERENT concrete fact not already in whatHappened. whyItMatters = 4-5 sentences of reasoning. outlook = 2-3 sentences on what is unresolved; do not predict.
Use only the research below, attribute by outlet name, and never invent a quote or number. No fact may appear twice.
${research}`;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** Ends in an abbreviation or an initial, so the period does not end the sentence. */
const ABBREVIATION_END =
  /(?:\b[A-Z]|\b(?:Mr|Mrs|Ms|Dr|Prof|Sen|Rep|Gov|Gen|Col|Lt|Sgt|St|Mt|Jr|Sr|vs|etc|Inc|Corp|Co|Ltd|No|Fig|approx)|\b[ap]\.m)\.$/;

/** Split into sentences without breaking at "U.S.", "Sen.", "D. Gukesh" or "a.m.". */
export function sentencesOf(text: string): string[] {
  const pieces = text.split(/(?<=[.!?]["”’)]?)\s+(?=["“‘(]?[A-Z0-9])/).map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  for (const piece of pieces) {
    const last = out[out.length - 1];
    if (last && ABBREVIATION_END.test(last)) out[out.length - 1] = `${last} ${piece}`;
    else out.push(piece);
  }
  return out;
}

function asDetails(raw: unknown): string[] {
  const out: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const text = asText(item);
      if (text) out.push(text);
    }
  } else if (typeof raw === "string") {
    for (const part of raw.split(/\n+|•|;|\d+[.)]\s+/)) {
      const text = asText(part);
      if (text) out.push(text);
    }
  }
  return out;
}

function finish(text: string): string {
  const t = text.trim();
  return !t || /[.!?"”’)]$/.test(t) ? t : `${t}.`;
}

/**
 * The same fact, worded differently: most of the shorter sentence's content
 * words already appear in the other one (or the two overlap heavily).
 */
function isRepeat(a: Set<string>, b: Set<string>): boolean {
  if (jaccard(a, b) >= REPEAT_THRESHOLD) return true;
  return Math.min(a.size, b.size) >= 4 && overlap(a, b) >= CONTAINED_THRESHOLD;
}

/**
 * Remove sentences that restate something already taught. `seen` holds the
 * token sets of every earlier sentence; kept sentences are added to it.
 */
export function dropRepeats(text: string, seen: Set<string>[]): string {
  const kept: string[] = [];
  for (const sentence of sentencesOf(text)) {
    const tokens = new Set(tokenize(sentence));
    if (tokens.size >= 3 && seen.some((s) => isRepeat(tokens, s))) continue;
    kept.push(sentence);
    seen.push(tokens);
  }
  return kept.join(" ").trim();
}

export type NewsSections = {
  what: string;
  background: string;
  details: string[];
  why: string;
  outlook: string;
};

/** Clean the draft into sections with no fact taught twice. */
export function newsSectionsFrom(draft: NewsLessonDraft): NewsSections {
  const seen: Set<string>[] = [];
  const what = dropRepeats(asText(draft.whatHappened), seen);
  const background = dropRepeats(asText(draft.background), seen);
  const details: string[] = [];
  for (const item of asDetails(draft.details)) {
    const kept = dropRepeats(item, seen);
    if (kept.length >= 20) details.push(finish(kept));
  }
  const why = dropRepeats(asText(draft.whyItMatters), seen);
  const outlook = dropRepeats(asText(draft.outlook), seen);
  return { what, background, details: details.slice(0, 5), why, outlook };
}

/** True when the model returned enough real story to build a lesson from. */
export function newsDraftIsUsable(draft: NewsLessonDraft): boolean {
  const s = newsSectionsFrom(draft);
  return (
    s.what.length >= 80 &&
    !isMetaPedagogyText(s.what) &&
    (s.details.length >= 2 || s.why.length >= MIN_SECTION_CHARS)
  );
}

function rubricWords(topic: string, ...texts: string[]): string[] {
  const words = [
    ...topic.toLowerCase().split(/\s+/).filter((w) => w.length > 2),
    ...texts.flatMap((t) => t.toLowerCase().match(/[a-z]{5,}/g) ?? []),
  ];
  return [...new Set(words)].slice(0, 8);
}

/** Build the lesson plan: one beat per section, each with its own board content. */
export function planFromNewsDraft(draft: NewsLessonDraft): VoiceLessonPlan {
  const topic = cleanTopicLabel(asText(draft.topic) || "this story");
  const s = newsSectionsFrom(draft);
  const detailsText = s.details.join(" ");
  const quiet = { kind: "none" as const, highlightIds: [] as string[] };

  const highlight = pickHighlight(s.what, topic, asText(draft.highlight));
  const whatTip = asText(draft.rememberTip) || "Hold the main fact in one sentence.";
  const whyTip = asText(draft.whyTip) || "Say what changes because of this.";
  const ask =
    asText(draft.checkAsk) || `In your own words, what happened with ${topic}, and why does it matter?`;

  const beats: TeachBeat[] = [];
  const teach = (
    id: string,
    label: string,
    say: string,
    extra: Partial<NonNullable<TeachBeat["board"]>> = {},
  ) => {
    beats.push({
      id,
      say,
      expectAnswer: false,
      rubricKeywords: [],
      board: {
        formalStatement: topic,
        sectionLabel: label,
        sourceText: say,
        pointer: "both",
        keyPoints: [],
        ...extra,
      },
      draw: { ...quiet },
    });
  };

  teach("news_what", "What happened", s.what, {
    highlight,
    rememberTip: whatTip,
    annotations: normalizeBoardAnnotations(s.what, { highlight, rememberTip: whatTip, pointer: "both" }),
  });
  if (s.background.length >= MIN_SECTION_CHARS) {
    teach("news_background", "How we got here", s.background);
  }
  if (s.details.length) {
    teach("news_details", "The details", detailsText, { keyPoints: s.details });
  }
  if (s.why.length >= MIN_SECTION_CHARS) {
    const whyHighlight = pickHighlight(s.why, topic);
    teach("news_why", "Why it matters", s.why, {
      highlight: whyHighlight,
      rememberTip: whyTip,
      annotations: normalizeBoardAnnotations(s.why, { highlight: whyHighlight, rememberTip: whyTip, pointer: "both" }),
    });
  }
  if (s.outlook.length >= MIN_SECTION_CHARS) {
    teach("news_next", "What to watch", s.outlook);
  }

  beats.push({
    id: "news_check",
    say: ask,
    expectAnswer: true,
    rubricKeywords: rubricWords(topic, s.what, s.why),
    hintSay: asText(draft.checkHint) || "Start with the main fact, then say why it matters.",
    successSay: asText(draft.checkSuccess) || "Good — you named what happened and why it matters.",
    board: {
      formalStatement: topic,
      sectionLabel: "Check",
      sourceText: s.why || s.what,
      pointer: "circle",
      keyPoints: [],
    },
    draw: { ...quiet },
  });

  return {
    topic,
    label: topic.slice(0, 48),
    objective: asText(draft.objective) || `Understand ${topic}`,
    beats,
  };
}
