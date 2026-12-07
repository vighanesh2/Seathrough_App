/** Outcome of one feature check against the repo. */
export type VibeKnowCheckStatus = "pass" | "partial" | "fail";

export type VibeKnowSuggestedCheck = {
  id: string;
  label: string;
};

export type VibeKnowCheckResult = {
  id: string;
  label: string;
  status: VibeKnowCheckStatus;
  /** One short plain sentence of evidence. */
  note: string;
};

export type VibeKnowCheckSnippet = {
  path: string;
  language?: string;
  code: string;
  why?: string;
};

/** Tiny before→after diagram generated for this specific check. */
export type VibeKnowCheckPictureRow = {
  left: string;
  right: string;
  tone: "neutral" | "good" | "bad";
};

export type VibeKnowCheckPicture = {
  /** One plain sentence under the diagram. */
  caption: string;
  /** 1–3 concrete examples for THIS check (not generic templates). */
  rows: VibeKnowCheckPictureRow[];
};

/** Deep dive after the user opens a finished check. */
export type VibeKnowCheckDetail = {
  checkId: string;
  label: string;
  status: VibeKnowCheckStatus;
  /** Beginner-friendly plain English. */
  explanation: string;
  /** Present when fail/partial — what still needs to be done, simple words. */
  whatsNeeded?: string;
  /** Generated mini-diagram for this check. */
  picture: VibeKnowCheckPicture;
  /** Paste into Cursor / Codex / Claude Code. */
  agentPrompt: string;
  /** Code that exists today (from the repo). */
  currentSnippets: VibeKnowCheckSnippet[];
  /** Code that should be added or changed. */
  proposedSnippets: VibeKnowCheckSnippet[];
};
