import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { GenerateQuizzesWorkspace } from "@/components/generate-quizzes/GenerateQuizzesWorkspace";
import { generateQuizzesMode } from "@/modules/generate-quizzes/mode";

export const metadata: Metadata = pageMetadata({
  title: generateQuizzesMode.metaTitle,
  description: generateQuizzesMode.metaDescription,
  path: "/generate-quizzes",
});

export default function GenerateQuizzesPage() {
  return <GenerateQuizzesWorkspace />;
}
