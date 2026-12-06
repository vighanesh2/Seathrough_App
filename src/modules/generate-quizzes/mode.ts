import type { ModeDefinition } from "@/modes/types";

/** Generate Quizzes: topic or notes → multiple-choice practice cards. */
export const generateQuizzesMode: ModeDefinition = {
  id: "generate-quizzes",
  href: "/generate-quizzes",
  navLabel: "Generate Quizzes",
  title: "Generate Quizzes",
  description:
    "Say or type a topic, or attach notes — get big multiple-choice cards to practice.",
  kind: "learning",
  group: "studio",
  order: 1.5,
  enabled: true,
  badge: "new",
  usesWhiteboard: false,
  metaTitle: "Generate Quizzes from Topics or Notes",
  metaDescription:
    "Turn a topic, voice prompt, or attached notes into multiple-choice practice quizzes on SeeThrough.",
};
