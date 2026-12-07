import type { ModeDefinition } from "@/modes/types";

/** Check your code: public repo → feature checks in plain English. */
export const vibeKnowMode: ModeDefinition = {
  id: "vibe-know",
  href: "/vibe-know",
  navLabel: "Check your code",
  title: "Check your code",
  description:
    "Paste a public GitHub repo and run checks on each feature.",
  kind: "tool",
  group: "studio",
  order: 2.1,
  enabled: true,
  badge: "new",
  usesWhiteboard: false,
  metaTitle: "Check your code",
  metaDescription:
    "Paste a public GitHub repo and run plain-English checks on each feature.",
};
