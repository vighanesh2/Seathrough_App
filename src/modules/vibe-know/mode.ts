import type { ModeDefinition } from "@/modes/types";

/** Vibe Know: public repo URL → plain-English map of how the app fits together. */
export const vibeKnowMode: ModeDefinition = {
  id: "vibe-know",
  href: "/vibe-know",
  navLabel: "Vibe Know",
  title: "Vibe Know",
  description:
    "Paste a public GitHub repo. See how the pieces fit together in plain English.",
  kind: "tool",
  group: "studio",
  order: 2.1,
  enabled: true,
  badge: "new",
  usesWhiteboard: false,
  metaTitle: "Vibe Know – How Your App Fits Together",
  metaDescription:
    "Paste a public GitHub repo and get a simple map: UI, login, server, saved data, payments & AI — plus what breaks if you change each piece.",
};
