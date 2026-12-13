import { completeJson } from "@/lib/voice-tutor/brain";
import { pickLessonImages } from "@/lib/voice-tutor/images/pick";
import type { BeatFigure } from "@/lib/voice-tutor/images/types";
import type { VoiceTutorStyle } from "@/lib/voice-tutor/lessonStyle";
import type { VoiceLessonPlan } from "@/lib/voice-tutor/sessionTypes";
import { draftsFromBeats } from "@/lib/voice-tutor/whiteboard/fromBeats";
import { layoutWhiteboard } from "@/lib/voice-tutor/whiteboard/layout";
import {
  WhiteboardDraftItemSchema,
  type WhiteboardDraftItem,
  type WhiteboardSession,
} from "@/lib/voice-tutor/whiteboard/schema";

const SYSTEM = `You are a teacher on a Zoom call writing on a whiteboard while you talk.
You get the lesson as numbered beats; each beat has the line you SAY out loud.
Write what goes on the board during each beat — short, board-style, like real teacher notes.

Return JSON: { "items": [ ... ] } where each item is
{ "id": string, "kind": "title"|"heading"|"note"|"explanation"|"formula"|"callout",
  "text": string, "beatId": string, "reveal"?: "write"|"wipe",
  "place"?: { "near"?: string, "side"?: "below"|"right" } }

Rules:
- Exactly one "title" first, on the first beat.
- Every beat gets 1–4 items. beatId must be one of the given beat ids.
- ids are short and unique ("t1", "h2", "n3"...).
- note: under 10 words, start with "• ". explanation: 1–2 plain sentences, under 30 words.
- formula: only real equations or key expressions (e.g. "F = m × a"). Plain text, no LaTeX.
- callout: one "remember this" line, under 14 words.
- Do NOT give coordinates. Use "place" only to say an item belongs next to an earlier one
  (e.g. a callout to the "right" of the explanation it sums up). "near" must be an earlier id.
- Never copy the spoken line verbatim; the board summarises what is said.`;

const NEWS_SYSTEM = `You are explaining TODAY's news on a whiteboard while you talk, like a reporter walking a student through the story.
Each beat is one section of the story (What happened, How we got here, The details, Why it matters, What to watch). Write short reporter-style board notes for it.
Only use names, figures and dates that appear in the beats or the sources block. Never invent a level, number, quote or name.

Return JSON: { "items": [ ... ] } where each item is
{ "id": string, "kind": "title"|"heading"|"note"|"explanation"|"formula"|"callout",
  "text": string, "beatId": string, "reveal"?: "write"|"wipe",
  "place"?: { "near"?: string, "side"?: "below"|"right" } }

Rules:
- Exactly one "title" first: a short news headline for the CURRENT story.
- A beat that has a Section gets one "heading" with that section's name, then 2-4 items. The final check beat gets ONE callout only ("Your turn: ..."), no heading.
- The board must match the speech. Every teaching beat gets at least one "explanation" or two "note" items that capture what is SAID in that beat, including a beat that says something is unclear or unresolved ("• Not yet clear whether ..."). A callout is an extra, never the only item in a beat.
- ids are short and unique ("t1", "h2", "n3"...). beatId must be one of the given beat ids.
- Be specific. Prefer a name and role, a number, a date, an admission or an attributed quote over general words like "contentious" or "raised concerns".
- note: under 12 words, starts with "• ". Each note is a different concrete fact.
- explanation: 1-2 plain sentences under 40 words that carry the section's most important specifics.
- callout: an attributed quote or paraphrase under 22 words, e.g. 'NPR: "..."' or 'NBC News reports ...'. Use 1-2 across the whole board, only when the sources give a usable line, and put it in the beat whose facts it supports. Never invent quotes or outlet names.
- formula: only a figure that appears in the sources (e.g. "+2.1%"). Skip if unsure.
- Never write a fact on the board that an earlier beat already put there. Each beat adds something new.
- Do NOT write multi-year history or "1971-2021" style notes unless the beat itself says it.
- Do NOT give coordinates. Use "place" only next to an earlier id.
- Never copy the spoken line verbatim; the board summarises the reporting.
- Leave visual room: keep notes short. Photos are added beside the title and sections automatically — do not write "see photo" or describe a picture that is not on the board.
- Prefer concrete nouns a student can picture (who, where, the room, the decision) over abstract adjectives.`;

function beatsBlock(plan: VoiceLessonPlan): string {
  return plan.beats
    .map((beat, i) => {
      const bits = [`Beat ${i + 1} (id: ${beat.id})`, `SAY: ${beat.say}`];
      if (beat.board?.sectionLabel) bits.push(`Section: ${beat.board.sectionLabel}`);
      if (beat.board?.formalStatement) bits.push(`Statement: ${beat.board.formalStatement}`);
      if (beat.board?.keyPoints?.length) bits.push(`Key points: ${beat.board.keyPoints.join("; ")}`);
      if (beat.expectAnswer) bits.push("(This beat asks the student a question.)");
      return bits.join("\n");
    })
    .join("\n\n");
}

function sourcesBlock(plan: VoiceLessonPlan): string {
  if (!plan.sources?.length) return "";
  return `\nCredible sources (use for callout attribution; do not invent):\n${plan.sources
    .slice(0, 5)
    .map((s) => `- ${s.publisher}: ${s.title}${s.excerpt ? ` — ${s.excerpt}` : ""}`)
    .join("\n")}`;
}

function parseDrafts(raw: unknown, plan: VoiceLessonPlan): WhiteboardDraftItem[] {
  const beatIds = new Set(plan.beats.map((b) => b.id));
  const list =
    raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items)
      ? ((raw as { items: unknown[] }).items)
      : [];
  const drafts: WhiteboardDraftItem[] = [];
  const ids = new Set<string>();
  for (const entry of list) {
    const parsed = WhiteboardDraftItemSchema.safeParse(entry);
    if (!parsed.success) continue;
    const item = parsed.data;
    if (!beatIds.has(item.beatId)) continue;
    // Pictures come from the image lookup, never from the model's imagination.
    if (item.kind === "image") continue;
    // A "near" that points forward (or nowhere) would break reading order.
    if (item.place?.near && !ids.has(item.place.near)) {
      item.place = { side: item.place.side };
    }
    ids.add(item.id);
    drafts.push(item);
  }
  return drafts;
}

/**
 * Put each picture right after the first item written in its beat, asking to
 * sit to the right of it — the layout engine moves it if that spot is taken.
 */
function withFigures(drafts: WhiteboardDraftItem[], figures: BeatFigure[]): WhiteboardDraftItem[] {
  const out = [...drafts];
  const title = out.find((d) => d.kind === "title");
  figures.forEach((figure, i) => {
    const at = out.findIndex((d) => d.beatId === figure.beatId);
    // First photo sits beside the headline so the board opens with a visual.
    // Later photos sit beside the first item of their own beat.
    const anchor =
      i === 0 && title
        ? title
        : at >= 0
          ? out[at]
          : undefined;
    const item: WhiteboardDraftItem = {
      id: `img${i + 1}`,
      kind: "image",
      text: figure.image.caption,
      beatId: figure.beatId,
      reveal: "wipe",
      image: figure.image,
      place: anchor ? { near: anchor.id, side: "right" } : undefined,
    };
    if (i === 0 && title) {
      const titleAt = out.findIndex((d) => d.id === title.id);
      out.splice(titleAt + 1, 0, item);
    } else if (at >= 0) {
      // After the first photo was inserted, later "at" indexes may have shifted.
      const beatAt = out.findIndex((d) => d.beatId === figure.beatId && d.kind !== "image");
      out.splice((beatAt >= 0 ? beatAt : at) + 1, 0, item);
    } else {
      out.push(item);
    }
  });
  return out;
}

/** Bump when board prompts / layout change (lesson cache key input). */
export const WHITEBOARD_CACHE_VERSION = "2026-12-13.1";

/** Boards built after the model or picture lookup failed — never cached. */
const degradedBoards = new WeakSet<object>();

export function isDegradedWhiteboard(session: unknown): boolean {
  return typeof session === "object" && session !== null && degradedBoards.has(session);
}

/** Prompt text is part of the cache key, so prompt edits change keys automatically. */
export function whiteboardPromptText(style: VoiceTutorStyle): string {
  return style === "news" ? NEWS_SYSTEM : SYSTEM;
}

/** Turn a lesson plan into a laid-out whiteboard session (exact coordinates). */
export async function generateWhiteboard(
  plan: VoiceLessonPlan,
  style: VoiceTutorStyle = "default",
): Promise<WhiteboardSession> {
  const beatOrder = plan.beats.map((b) => b.id);
  let drafts: WhiteboardDraftItem[] = [];
  // Pictures are looked up alongside the board draft, not after it.
  let degraded = false;
  const figuresPromise = pickLessonImages(plan, style).catch(() => {
    degraded = true;
    return [] as BeatFigure[];
  });
  try {
    const raw = await completeJson({
      system: style === "news" ? NEWS_SYSTEM : SYSTEM,
      user: `Topic: ${plan.topic}\nObjective: ${plan.objective}\n\n${beatsBlock(plan)}${sourcesBlock(plan)}`,
      temperature: 0.3,
    });
    drafts = parseDrafts(raw, plan);
  } catch (error) {
    console.warn("[whiteboard] model draft failed, using lesson board content", error);
    degraded = true;
  }

  // Too thin to teach from (e.g. most beats empty) → deterministic fallback.
  const coveredBeats = new Set(drafts.map((d) => d.beatId));
  if (drafts.length < 3 || coveredBeats.size < Math.ceil(beatOrder.length / 2)) {
    drafts = draftsFromBeats(plan);
    degraded = true;
  }

  drafts = withFigures(drafts, await figuresPromise);
  const session = layoutWhiteboard({ topic: plan.topic, drafts, beatOrder });
  if (degraded) degradedBoards.add(session);
  return session;
}
