import { z } from "zod";
import { parseGithubRepoInput } from "@/lib/data-flow/parseRepoUrl";
import { topicOnly } from "@/lib/lesson-cache/policy";

/**
 * Job inputs as stored in async_jobs.input_ref: minimal, JSON-only, no
 * credentials. Validated on submit AND again in the worker.
 */

export const LessonJobInputSchema = z.object({
  question: z.string().trim().min(1).max(500),
  messages: z
    .array(
      z.object({
        id: z.string().max(100),
        role: z.enum(["user", "tutor"]),
        text: z.string().max(2000),
      }),
    )
    .max(40),
  diagrams: z.boolean(),
  style: z.enum(["default", "news"]),
});
export type LessonJobInput = z.infer<typeof LessonJobInputSchema>;

/** Stored lines → the planner's ChatMessage shape (timestamps aren't used for planning). */
export function toChatMessages(messages: LessonJobInput["messages"]) {
  return messages.map((m) => ({ ...m, at: 0 }));
}

export const RepositoryJobInputSchema = z.object({
  fullName: z.string().regex(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/),
  ref: z.string().regex(/^[A-Za-z0-9_./-]{1,200}$/).optional(),
});
export type RepositoryJobInput = z.infer<typeof RepositoryJobInputSchema>;

/** Raw API body → normalised repository input (github.com only). */
export function repositoryInputFromBody(body: unknown): RepositoryJobInput | null {
  const repoUrl = (body as { repoUrl?: unknown })?.repoUrl;
  if (typeof repoUrl !== "string" || repoUrl.length > 300) return null;
  const parsed = parseGithubRepoInput(repoUrl);
  if (!parsed) return null;
  const out = RepositoryJobInputSchema.safeParse({ fullName: parsed.fullName, ...(parsed.ref ? { ref: parsed.ref } : {}) });
  return out.success ? out.data : null;
}

/** Raw API body → lesson input, keeping only the user lines the planner reads. */
export function lessonInputFromBody(body: unknown): { input: LessonJobInput } | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.attachmentId === "string" && b.attachmentId.trim()) {
    // Attachments live in the web process's memory; workers can't see them.
    return { error: "attachment_not_supported" };
  }
  if (b.priorLesson) return { error: "follow_up_not_supported" };
  // Same keying as /api/voice-tutor/turn: a named topic is planned from the
  // topic alone, so jobs and direct requests share one cached lesson.
  const hasTopic = typeof b.topic === "string" && b.topic.trim().length > 0;
  const question = hasTopic
    ? topicOnly(b.topic as string)
    : typeof b.userText === "string"
      ? b.userText
      : "";
  const messages = !hasTopic && Array.isArray(b.messages)
    ? (b.messages as Array<Record<string, unknown>>)
        .filter((m) => m && m.role === "user" && typeof m.text === "string" && typeof m.id === "string")
        .slice(-4)
        .map((m) => ({ id: String(m.id).slice(0, 100), role: "user" as const, text: String(m.text).slice(0, 2000) }))
    : [];
  const parsed = LessonJobInputSchema.safeParse({
    question,
    messages,
    diagrams: b.diagrams !== false,
    style: b.style === "news" ? "news" : "default",
  });
  return parsed.success ? { input: parsed.data } : { error: "invalid_input" };
}
