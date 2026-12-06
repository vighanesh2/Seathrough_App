import { completeJson } from "@/lib/voice-tutor/brain";
import type { VoiceTutorStyle } from "@/lib/voice-tutor/lessonStyle";
import type { VoiceLessonPlan } from "@/lib/voice-tutor/sessionTypes";
import {
  newsTodayIso,
  vetNewsImages,
} from "@/lib/voice-tutor/images/newsFreshness";
import {
  findNewsImageCandidates,
  findTeachingImage,
  wikipediaLeadImage,
} from "@/lib/voice-tutor/images/sources";
import type { BeatFigure, TeachingImage } from "@/lib/voice-tutor/images/types";

const MAX_IMAGES = 2;
/** News boards should feel reported, not text-only — several photos across sections. */
const MAX_NEWS_IMAGES = 4;

const SYSTEM = `You decide whether a real picture would help a student understand a lesson.
Pictures help for: anatomy and organisms, cells and organelles, places and maps, historical people,
artefacts and events, machines and structures, space objects, materials, labelled scientific diagrams.
Pictures do NOT help for: abstract math, definitions of words, grammar, pure logic, opinions, code.

Return JSON: { "images": [ { "beatId": string, "wikiTitle": string, "query": string, "caption": string } ] }
- 0 to ${MAX_IMAGES} items. Return an empty list when a picture would not genuinely help.
- Pick only teaching beats, never a beat that asks the student a question.
- wikiTitle: the exact English Wikipedia article whose main image shows this (e.g. "Chloroplast", "Battle of Hastings").
- query: 2–5 words to search Wikimedia Commons for a clear, labelled image (e.g. "chloroplast structure diagram").
- caption: under 8 words, what the student is looking at.
- Never pick the same subject twice.`;

function newsSystem(today: string): string {
  return `You decide which CURRENT news photos help explain today's story on a whiteboard.
Today is ${today}.
Pictures that help: people in the story, places, meeting/hearing rooms, maps of the region, charts labeled with today's or this week's move from a news outlet.
Pictures that do NOT help — never request these:
- Historical index charts (e.g. "1971 to 2021", multi-decade Nasdaq/S&P history)
- Wikimedia / textbook / archival dumps when a current photo exists
- Generic "stock market chart" queries that surface old Commons images
- Beats that only ask the student a question

Return JSON: { "images": [ { "beatId": string, "query": string, "caption": string, "personWikiTitle"?: string } ] }
- 1 to ${MAX_NEWS_IMAGES} items when the story has people, places, or a scene. Empty list only when nothing visual exists.
- Prefer putting a photo on "What happened" and at least one later section (How we got here / The details / Why it matters).
- query MUST include freshness words like "${today}", "today", or "this week", plus the concrete story nouns (person, place, hearing, summit).
- personWikiTitle (optional): English Wikipedia article for a named person in the story (e.g. "Jensen Huang", "Emmanuel Macron") when a portrait would help and no better current photo is likely.
- caption: under 10 words, what the student is looking at right now.
- Never invent a wikiTitle for a place or chart. Never pick the same subject twice.`;
}

type ImagePick = {
  beatId: string;
  wikiTitle?: string;
  query: string;
  caption: string;
  personWikiTitle?: string;
};

/**
 * Decide which beats deserve a real picture and fetch one from a credible
 * source for each. Returns [] when no picture helps or nothing was found.
 */
export async function pickLessonImages(
  plan: VoiceLessonPlan,
  style: VoiceTutorStyle = "default",
): Promise<BeatFigure[]> {
  const teachingBeats = plan.beats.filter((b) => !b.expectAnswer);
  if (!teachingBeats.length) return [];
  const beatIds = new Set(teachingBeats.map((b) => b.id));
  const maxImages = style === "news" ? MAX_NEWS_IMAGES : MAX_IMAGES;
  const today = newsTodayIso();

  let picks: ImagePick[] = [];
  try {
    const raw = (await completeJson({
      system: style === "news" ? newsSystem(today) : SYSTEM,
      user: `Topic: ${plan.topic}\nToday: ${today}\n\n${teachingBeats
        .map((b) => {
          const section = b.board?.sectionLabel ? `Section: ${b.board.sectionLabel}\n` : "";
          return `Beat id: ${b.id}\n${section}SAY: ${b.say}`;
        })
        .join("\n\n")}`,
      temperature: 0.2,
    })) as { images?: unknown };
    const list = Array.isArray(raw?.images) ? raw.images : [];
    for (const entry of list) {
      const e = entry as Record<string, unknown>;
      const beatId = typeof e.beatId === "string" ? e.beatId : "";
      const query = typeof e.query === "string" ? e.query.trim() : "";
      if (!beatIds.has(beatId) || !query) continue;
      if (picks.some((p) => p.beatId === beatId)) continue;
      picks.push({
        beatId,
        query,
        wikiTitle:
          style === "news"
            ? undefined
            : typeof e.wikiTitle === "string" && e.wikiTitle.trim()
              ? e.wikiTitle.trim()
              : undefined,
        personWikiTitle:
          style === "news" && typeof e.personWikiTitle === "string" && e.personWikiTitle.trim()
            ? e.personWikiTitle.trim()
            : undefined,
        caption: typeof e.caption === "string" && e.caption.trim() ? e.caption.trim() : query,
      });
    }
  } catch (error) {
    console.warn("[voice-tutor/images] picker failed", error);
    if (style !== "news") return [];
  }

  if (style === "news") {
    return pickNewsFigures(plan, today, teachingBeats.map((b) => b.id), picks, maxImages);
  }

  picks = picks.slice(0, maxImages);
  if (!picks.length) return [];

  const found = await Promise.all(
    picks.map(async (pick) => {
      const image = await findTeachingImage(pick, style);
      return image ? { beatId: pick.beatId, image } : null;
    }),
  );
  const seen = new Set<string>();
  return found.filter((f): f is BeatFigure => {
    if (!f || seen.has(f.image.url)) return false;
    seen.add(f.image.url);
    return true;
  });
}

/** Hero photos already on the research sources — the most on-story pictures we have. */
function figuresFromSources(
  plan: VoiceLessonPlan,
  beatIds: string[],
  limit: number,
): BeatFigure[] {
  const out: BeatFigure[] = [];
  const seen = new Set<string>();
  for (const source of plan.sources ?? []) {
    if (!source.imageUrl || seen.has(source.imageUrl)) continue;
    const beatId = beatIds[out.length];
    if (!beatId) break;
    seen.add(source.imageUrl);
    out.push({
      beatId,
      image: {
        url: source.imageUrl,
        width: 960,
        height: 640,
        caption: source.title.slice(0, 72) || plan.topic,
        alt: source.title || plan.topic,
        credit: source.publisher,
        license: "",
        sourceUrl: source.url,
        sourceName: source.publisher,
      },
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** When the model returns nothing, still try to put photos on the first beats. */
function fallbackNewsPicks(
  plan: VoiceLessonPlan,
  beatIds: string[],
  today: string,
): ImagePick[] {
  const topic = plan.topic.trim();
  if (!topic || !beatIds.length) return [];
  const picks: ImagePick[] = [
    {
      beatId: beatIds[0]!,
      query: `${topic} today ${today}`,
      caption: topic.slice(0, 48),
    },
  ];
  if (beatIds[1]) {
    picks.push({
      beatId: beatIds[1],
      query: `${topic} photo ${today}`,
      caption: "From the reporting",
    });
  }
  // Named people in the first teaching beat → optional portrait fallback.
  const say = plan.beats.find((b) => b.id === beatIds[0])?.say ?? "";
  const person = say.match(
    /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\b(?:\s*,?\s*(?:CEO|president|senator|minister|prime minister|governor))?/,
  )?.[1];
  if (person && beatIds[0] && !/^(The|This|That|When|After|During|United|Senate)\b/.test(person)) {
    picks[0] = { ...picks[0]!, personWikiTitle: person };
  }
  return picks;
}

async function pickNewsFigures(
  plan: VoiceLessonPlan,
  today: string,
  beatIds: string[],
  modelPicks: ImagePick[],
  maxImages: number,
): Promise<BeatFigure[]> {
  // 1) Photos already on the articles we read — skip Tavily when they cover the board.
  const fromSources = figuresFromSources(plan, beatIds, maxImages);

  // 2) Model picks (or a topic fallback) fill any remaining slots / beats.
  let picks = modelPicks.filter((p) => beatIds.includes(p.beatId));
  if (!picks.length) picks = fallbackNewsPicks(plan, beatIds, today);
  // Prefer beats that do not already have a source photo.
  const covered = new Set(fromSources.map((f) => f.beatId));
  picks = picks
    .filter((p) => !covered.has(p.beatId))
    .slice(0, Math.max(0, maxImages - fromSources.length));

  const pools = await Promise.all(
    picks.map(async (pick) => {
      const candidates = await findNewsImageCandidates(pick);
      let portrait: TeachingImage | null = null;
      // Portrait fallback for a named person when search returns nothing usable.
      // Portraits are intentional who-shots — they skip the "stale Commons" reject.
      if (!candidates.length && pick.personWikiTitle) {
        portrait = await wikipediaLeadImage(
          pick.personWikiTitle,
          pick.caption || pick.personWikiTitle,
        );
      }
      return { beatId: pick.beatId, candidates, portrait };
    }),
  );

  const flat: TeachingImage[] = [];
  const seen = new Set<string>(fromSources.map((f) => f.image.url));
  for (const pool of pools) {
    for (const image of pool.candidates) {
      if (seen.has(image.url)) continue;
      seen.add(image.url);
      flat.push(image);
    }
  }

  // Source-article heroes are already on-story — do not let the vet drop them.
  // Only vet the Tavily pool. Portraits skip the vet (see above).
  const kept = flat.length ? await vetNewsImages({ topic: plan.topic, today, candidates: flat }) : [];
  // If the vet is empty but we had candidates, keep the first heuristic-fresh ones
  // so a news board is not left blank after a strict empty keepUrls.
  const poolKeep =
    kept.length > 0
      ? kept
      : flat.slice(0, Math.max(0, maxImages - fromSources.length));
  const keptUrls = new Set(poolKeep.map((image) => image.url));

  const figures: BeatFigure[] = [...fromSources];
  const used = new Set(fromSources.map((f) => f.image.url));
  for (const pool of pools) {
    if (figures.length >= maxImages) break;
    if (figures.some((f) => f.beatId === pool.beatId)) continue;
    const image =
      pool.candidates.find(
        (candidate) => keptUrls.has(candidate.url) && !used.has(candidate.url),
      ) ??
      (pool.portrait && !used.has(pool.portrait.url) ? pool.portrait : null);
    if (!image) continue;
    used.add(image.url);
    figures.push({ beatId: pool.beatId, image });
  }
  return figures.slice(0, maxImages);
}
