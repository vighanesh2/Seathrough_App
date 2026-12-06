import { z } from "zod";
import { completeJson } from "@/lib/voice-tutor/brain";
import { VoiceLessonPlanSchema, type VoiceLessonPlan } from "@/lib/voice-tutor/sessionTypes";
import { generateWhiteboard } from "@/lib/voice-tutor/whiteboard/generate";
import type { WhiteboardSession } from "@/lib/voice-tutor/whiteboard/schema";
import { formatRepoDigest } from "@/lib/vibe-know/repoDigest";
import type { VibeKnowMap } from "@/lib/vibe-know/types";

const PlanDraftSchema = z.object({
  topic: z.string(),
  label: z.string(),
  objective: z.string(),
  beats: z
    .array(
      z.object({
        id: z.string().optional(),
        say: z.string().min(1),
        expectAnswer: z.boolean().optional(),
        board: z
          .object({
            sectionLabel: z.string().optional(),
            formalStatement: z.string().optional(),
            plainExplain: z.string().optional(),
            keyPoints: z.array(z.string()).optional(),
          })
          .optional(),
      }),
    )
    .min(3)
    .max(8),
});

const SYSTEM = `You are SeeThrough's whiteboard tutor for vibe coders.
Teach ONLY from REPO CONTEXT. Never invent files, tables, APIs, or services.

Audience: someone who built this with AI help. Explain like you're talking to a smart friend who is new to software — the simplest true words.

Return JSON:
{
  "topic": string,
  "label": string,
  "objective": string,
  "beats": [
    {
      "id": "b1",
      "say": "what you say out loud (1 short sentence, maybe 2)",
      "expectAnswer": false,
      "board": {
        "sectionLabel": "Big picture|How it works|Where to look|Watch out",
        "formalStatement": "optional tiny label",
        "plainExplain": "one plain sentence",
        "keyPoints": ["tiny everyday words", "…"]
      }
    }
  ]
}

Rules:
- Answer the USER QUESTION about this repo.
- 4 to 5 beats: what it is → how it flows → point at real pieces → what breaks if you poke it.
- "say" must be spoken-friendly: short, warm, no jargon. If you must use a tech word, instantly explain it in kid-simple terms ("auth means checking who you are").
- Prefer analogies over architecture jargon (door lock, mailbox, kitchen ticket, etc.) when they stay accurate.
- Board text even simpler than "say". keyPoints max 4 words each when possible.
- Use real layer names, paths, and table names from REPO CONTEXT — but say what they do in plain English.
- expectAnswer must always be false.
- No markdown. JSON only.`;

function coercePlan(raw: z.infer<typeof PlanDraftSchema>): VoiceLessonPlan {
  const beats = raw.beats.map((b, i) => ({
    id: b.id?.trim() || `b${i + 1}`,
    say: b.say.trim(),
    expectAnswer: false,
    rubricKeywords: [] as string[],
    board: b.board
      ? {
          sectionLabel: b.board.sectionLabel,
          formalStatement: b.board.formalStatement,
          plainExplain: b.board.plainExplain,
          keyPoints: b.board.keyPoints ?? [],
        }
      : { keyPoints: [] as string[] },
  }));
  return VoiceLessonPlanSchema.parse({
    topic: raw.topic,
    label: raw.label,
    objective: raw.objective,
    beats,
  });
}

export type RepoLessonResult = {
  plan: VoiceLessonPlan;
  whiteboard: WhiteboardSession;
};

/** Plan + lay out a whiteboard lesson grounded in the mapped repo. */
export async function planRepoWhiteboardLesson(input: {
  question: string;
  map: VibeKnowMap;
}): Promise<RepoLessonResult> {
  const question = input.question.trim();
  if (!question) throw new Error("Ask a question about this repo.");

  const raw = await completeJson({
    system: SYSTEM,
    user: [
      `USER QUESTION: ${question}`,
      "",
      "REPO CONTEXT:",
      formatRepoDigest(input.map),
    ].join("\n"),
    temperature: 0.35,
  });
  const draft = PlanDraftSchema.parse(raw);
  const plan = coercePlan(draft);
  const whiteboard = await generateWhiteboard(plan, "default");
  return { plan, whiteboard };
}
