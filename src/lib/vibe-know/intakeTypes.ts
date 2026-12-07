/** Product surface we think the repo is for. */
export type VibeKnowAppKind =
  | "web"
  | "mobile"
  | "desktop"
  | "api"
  | "other";

/** AI draft shown in the questionnaire (user can edit). */
export type VibeKnowIntakeDraft = {
  fullName: string;
  ref: string;
  title: string;
  appKind: VibeKnowAppKind;
  /** Short plain-English “what this app is for”. */
  summary: string;
  features: string[];
};

/** Final answers after the user confirms the questionnaire. */
export type VibeKnowIntakeAnswers = {
  repoUrl: string;
  fullName: string;
  ref: string;
  title: string;
  appKind: VibeKnowAppKind;
  summary: string;
  expectedUsers: number;
  features: string[];
};

export const VIBE_KNOW_APP_KIND_LABEL: Record<VibeKnowAppKind, string> = {
  web: "Web app",
  mobile: "Mobile app",
  desktop: "Desktop app",
  api: "API / backend",
  other: "Other",
};
