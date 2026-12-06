import type { QuizSet } from "@/lib/generate-quizzes/types";

export type QuizHistorySession = {
  id: string;
  label: string;
  topic: string;
  prompt: string;
  attachmentName?: string;
  createdAt: number;
  updatedAt: number;
  ended?: boolean;
  score?: number;
  total?: number;
  quiz: QuizSet;
};

const KEY = "seethrough.generateQuizzes.history.v1";
const FREE_USED_KEY = "seethrough.generateQuizzes.freeUsed.v1";
const MAX = 40;

function canUseStorage(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

export function listQuizHistory(): QuizHistorySession[] {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QuizHistorySession[];
    if (!Array.isArray(parsed)) return [];
    return parsed.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export function saveQuizHistory(session: QuizHistorySession): void {
  if (!canUseStorage()) return;
  const all = listQuizHistory().filter((item) => item.id !== session.id);
  all.unshift(session);
  window.localStorage.setItem(KEY, JSON.stringify(all.slice(0, MAX)));
}

export function getQuizHistory(id: string): QuizHistorySession | null {
  return listQuizHistory().find((item) => item.id === id) ?? null;
}

export function deleteQuizHistory(id: string): void {
  if (!canUseStorage()) return;
  const next = listQuizHistory().filter((item) => item.id !== id);
  window.localStorage.setItem(KEY, JSON.stringify(next));
}

/** Anonymous users get one free quiz; further generates require sign-in. */
export function hasUsedAnonymousQuiz(): boolean {
  if (!canUseStorage()) return false;
  return window.localStorage.getItem(FREE_USED_KEY) === "1";
}

export function markAnonymousQuizUsed(): void {
  if (!canUseStorage()) return;
  window.localStorage.setItem(FREE_USED_KEY, "1");
}
