import type {
  ExtractedConcept,
  ExtractedRelation,
  GraphExtractResult,
  KgEdgeRelation,
  KgNodeKind,
} from "@/lib/graph-rag/types";

const KINDS = new Set<KgNodeKind>([
  "concept",
  "fact",
  "example",
  "misconception",
  "note",
]);

const RELATIONS = new Set<KgEdgeRelation>([
  "is_a",
  "part_of",
  "causes",
  "depends_on",
  "contrasts",
  "mentions",
  "example_of",
]);

function asString(value: unknown, max = 400): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function parseConcepts(raw: unknown): ExtractedConcept[] {
  if (!Array.isArray(raw)) return [];
  const out: ExtractedConcept[] = [];
  for (const row of raw.slice(0, 12)) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const label = asString(r.label, 120);
    if (!label) continue;
    const kindRaw = asString(r.kind, 40).toLowerCase() as KgNodeKind;
    const kind = KINDS.has(kindRaw) ? kindRaw : "concept";
    out.push({
      label,
      kind,
      summary: asString(r.summary, 600) || label,
    });
  }
  return out;
}

function parseRelations(raw: unknown): ExtractedRelation[] {
  if (!Array.isArray(raw)) return [];
  const out: ExtractedRelation[] = [];
  for (const row of raw.slice(0, 16)) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const fromLabel = asString(r.fromLabel ?? r.from, 120);
    const toLabel = asString(r.toLabel ?? r.to, 120);
    if (!fromLabel || !toLabel || fromLabel === toLabel) continue;
    const relRaw = asString(r.relation, 40).toLowerCase() as KgEdgeRelation;
    const relation = RELATIONS.has(relRaw) ? relRaw : "mentions";
    const confidenceRaw = Number(r.confidence);
    const confidence = Number.isFinite(confidenceRaw)
      ? Math.min(1, Math.max(0, confidenceRaw))
      : 0.7;
    out.push({
      fromLabel,
      toLabel,
      relation,
      evidence: asString(r.evidence, 400),
      confidence,
    });
  }
  return out;
}

function parseNotes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((n): n is string => typeof n === "string" && n.trim().length > 0)
    .map((n) => n.trim().slice(0, 400))
    .slice(0, 6);
}

/**
 * Extract concepts + relations from a tutor turn.
 * Uses the same chat LLM as the voice tutor (completeJson).
 */
export async function extractGraphFromTurn(input: {
  userText: string;
  tutorSay: string;
  topic?: string;
  planSummary?: string;
}): Promise<GraphExtractResult> {
  const userText = input.userText.trim().slice(0, 2000);
  const tutorSay = input.tutorSay.trim().slice(0, 3000);
  if (!userText && !tutorSay) {
    return { concepts: [], relations: [], notes: [] };
  }

  try {
    // Dynamic import avoids a circular dependency with voice-tutor/brain.
    const { completeJson } = await import("@/lib/voice-tutor/brain");
    const raw = await completeJson({
      temperature: 0.2,
      system: `You extract a compact knowledge graph from a tutoring turn.
Return ONLY JSON:
{
  "concepts": [{"label": string, "kind": "concept|fact|example|misconception|note", "summary": string}],
  "relations": [{"fromLabel": string, "toLabel": string, "relation": "is_a|part_of|causes|depends_on|contrasts|mentions|example_of", "evidence": string, "confidence": number}],
  "notes": [string]
}
Rules:
- Prefer durable teaching concepts over chit-chat.
- 2-8 concepts max. Labels are short noun phrases.
- Relations must use concept labels that appear in concepts when possible.
- evidence is a short quote or paraphrase from the turn (not invented facts).
- confidence is 0-1.
- notes are optional short learner-facing reminders.`,
      user: [
        input.topic ? `Topic: ${input.topic}` : "",
        input.planSummary ? `Lesson summary: ${input.planSummary.slice(0, 1500)}` : "",
        `Student: ${userText || "(none)"}`,
        `Tutor: ${tutorSay || "(none)"}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    });

    if (!raw || typeof raw !== "object") {
      return { concepts: [], relations: [], notes: [] };
    }
    const obj = raw as Record<string, unknown>;
    return {
      concepts: parseConcepts(obj.concepts),
      relations: parseRelations(obj.relations),
      notes: parseNotes(obj.notes),
    };
  } catch (error) {
    console.warn("[graph-rag] extractGraphFromTurn failed", error);
    return { concepts: [], relations: [], notes: [] };
  }
}
