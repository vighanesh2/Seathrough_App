import { z } from "zod";
import { lessonMcqSchema, type LessonMcq } from "@/lib/schemas/mcq";

export const QuizSetSchema = z.object({
  title: z.string().trim().min(2).max(120),
  intro: z.string().trim().max(280).optional(),
  items: z.array(lessonMcqSchema).min(2).max(12),
});

export type QuizSet = z.infer<typeof QuizSetSchema>;
export type QuizItem = LessonMcq;

export const DEFAULT_QUIZ_COUNT = 6;
export const MIN_QUIZ_COUNT = 3;
export const MAX_QUIZ_COUNT = 10;
