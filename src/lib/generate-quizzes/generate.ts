import { z } from "zod";
import { completeJson } from "@/lib/voice-tutor/brain";
import {
  formatAttachmentContext,
  getAttachment,
} from "@/lib/voice-tutor/attach";
import { lessonMcqSchema } from "@/lib/schemas/mcq";
import {
  DEFAULT_QUIZ_COUNT,
  MAX_QUIZ_COUNT,
  MIN_QUIZ_COUNT,
  QuizSetSchema,
  type QuizSet,
} from "@/lib/generate-quizzes/types";

function clampCount(n: unknown): number {
  const raw = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(raw)) return DEFAULT_QUIZ_COUNT;
  return Math.max(MIN_QUIZ_COUNT, Math.min(MAX_QUIZ_COUNT, Math.round(raw)));
}

const SYSTEM = `You write a practice multiple-choice quiz for a student on SeeThrough.

Return ONLY JSON:
{
  "title": "short quiz title (subject, never a filename)",
  "intro": "one short encouraging line",
  "items": [
    {
      "question": string,
      "options": ["A","B","C","D"],
      "correctIndex": 0,
      "explanation": "why the correct answer is right"
    }
  ]
}

Rules:
- Exactly 4 options per item. correctIndex is 0-3.
- Questions test understanding, not trivia or wording tricks.
- Wrong options should be plausible misconceptions.
- Keep language clear and short. No markdown.
- Never mention filenames, PDFs, DOCX, attachments, chunks, or retrieval.
- If a document is provided, ground every question in that document. If a focus prompt is also given, prioritize that focus within the document.
- If only a topic is given, write a solid starter quiz on that topic.`;

export async function generateQuizSet(input: {
  prompt?: string;
  attachmentId?: string;
  count?: number;
}): Promise<QuizSet> {
  const prompt = (input.prompt ?? "").trim();
  const attachmentId = (input.attachmentId ?? "").trim();
  const count = clampCount(input.count);

  let docBlock = "";
  if (attachmentId) {
    const attachment = getAttachment(attachmentId);
    if (!attachment) {
      throw new Error("That attachment expired. Upload the file again.");
    }
    docBlock = formatAttachmentContext(
      attachment,
      prompt || "Generate a practice quiz covering the main ideas",
    );
  }

  if (!prompt && !docBlock) {
    throw new Error("Type a topic, speak one, or attach notes to quiz from.");
  }

  const raw = await completeJson({
    temperature: 0.45,
    system: SYSTEM,
    user: [
      `Write exactly ${count} multiple-choice questions.`,
      prompt ? `Student focus / topic:\n${prompt}` : "",
      docBlock ? `\nSource material:\n${docBlock}` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
  });

  const loose = z
    .object({
      title: z.string().optional(),
      intro: z.string().optional(),
      items: z.array(z.unknown()).min(1).max(14),
    })
    .parse(raw);

  const items = loose.items
    .map((item) => lessonMcqSchema.safeParse(item))
    .filter((r) => r.success)
    .map((r) => r.data)
    .slice(0, count);

  if (items.length < MIN_QUIZ_COUNT) {
    throw new Error("Couldn't build enough quiz questions. Try again.");
  }

  const title =
    loose.title?.trim() ||
    (prompt ? prompt.slice(0, 80) : "Practice quiz");

  return QuizSetSchema.parse({
    title: title.replace(/\.(pdf|docx?|png|jpe?g|webp)$/i, "").trim() || "Practice quiz",
    intro: loose.intro?.trim() || undefined,
    items,
  });
}
