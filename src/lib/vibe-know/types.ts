/** Architecture layers shown on the Vibe Know map. */
export const VIBE_KNOW_LAYERS = [
  "frontend",
  "backend",
  "api",
  "database",
  "authentication",
  "authorization",
  "external",
  "storage",
  "infrastructure",
  "background",
  "caching",
  "configuration",
  "security",
  "communication",
] as const;

export type VibeKnowLayerId = (typeof VIBE_KNOW_LAYERS)[number];

export type VibeKnowPoint = {
  label: string;
  detail?: string;
  path?: string;
};

export type VibeKnowLayer = {
  id: VibeKnowLayerId;
  title: string;
  /** One-line caption under the box (e.g. "Next.js · 12 pages"). */
  summary: string;
  /** Accent for the overview box. */
  tone: "blue" | "purple" | "green" | "orange" | "indigo" | "teal" | "gray" | "red";
  /** Bullet facts for the detail section. */
  points: VibeKnowPoint[];
  /** True when we found evidence in the repo. */
  detected: boolean;
};

export type VibeKnowEdge = {
  from: VibeKnowLayerId;
  to: VibeKnowLayerId;
  label?: string;
};

/** Detailed inspector payload opened when a map node is clicked. */
export type VibeKnowInspector = {
  id: VibeKnowLayerId;
  /** Product-facing title (e.g. "Login"). */
  title: string;
  /** Engineering title kept for “more details”. */
  formalTitle: string;
  /** Short tech line under the title (e.g. "Next.js", "PostgreSQL"). */
  tech: string;
  /** Plain-English what this piece is. */
  what: string;
  /** What breaks if you change this wrongly. */
  breaks: string;
  /** Friendly “we noticed …” line. */
  noticed: string | null;
  /** Why this layer exists (deeper). */
  why: string;
  /** Primary responsibility label (deeper). */
  responsibility: string;
  /** Upstream / downstream friendly titles. */
  connectedTo: string[];
  /** Top files to open (3). */
  sourceFiles: string[];
  /** Full file list for more details. */
  allSourceFiles: string[];
  /** Data / payloads this layer typically handles. */
  dataHandled: string;
  /** Likely impact if this layer fails (formal). */
  failureImpact: string;
  /** Extra evidence bullets from classification. */
  evidence: VibeKnowPoint[];
  detected: boolean;
};

/** A short product story across a few nodes. */
export type VibeKnowStory = {
  id: string;
  label: string;
  hint: string;
  steps: VibeKnowLayerId[];
};

export const VIBE_KNOW_VIEWS = [
  "system",
  "dataflow",
  "database",
  "dependency",
  "security",
] as const;

export type VibeKnowViewId = (typeof VIBE_KNOW_VIEWS)[number];

export type VibeKnowView = {
  id: VibeKnowViewId;
  title: string;
  description: string;
  /** Layer ids to show in this view (order matters for layout). */
  nodeIds: VibeKnowLayerId[];
  /** Optional layout rows for stacked maps (System / Request). */
  rows?: VibeKnowLayerId[][];
};

export type VibeKnowDbField = {
  name: string;
  type: string;
  optional: boolean;
  isId: boolean;
  isUnique: boolean;
  isRelation: boolean;
};

export type VibeKnowDbTable = {
  id: string;
  name: string;
  modelName: string;
  fields: VibeKnowDbField[];
  sourcePath: string | null;
};

export type VibeKnowDbRelation = {
  id: string;
  fromTable: string;
  toTable: string;
  fromField: string;
  kind: string;
};

export type VibeKnowDatabaseSchema = {
  provider: string | null;
  origin: string;
  sourcePath: string | null;
  tables: VibeKnowDbTable[];
  relations: VibeKnowDbRelation[];
};

export type VibeKnowMap = {
  fullName: string;
  ref: string;
  private: boolean;
  framework: string;
  fileCount: number;
  truncated: boolean;
  warnings: string[];
  /** Short overview sentence. */
  overview: string;
  layers: VibeKnowLayer[];
  edges: VibeKnowEdge[];
  /** Per-layer inspector content keyed by layer id. */
  inspectors: Record<VibeKnowLayerId, VibeKnowInspector>;
  /** Switchable map views. */
  views: VibeKnowView[];
  /** Feature stories (Sign in, Pay, …). */
  stories: VibeKnowStory[];
  /** Best first node for vibe coders. */
  startHere: VibeKnowLayerId | null;
  /** Tables / relations for Database view. */
  databaseSchema: VibeKnowDatabaseSchema;
};

export const LAYER_META: Record<
  VibeKnowLayerId,
  { title: string; tone: VibeKnowLayer["tone"]; blurb: string }
> = {
  frontend: {
    title: "UI",
    tone: "blue",
    blurb: "Screens, pages, and buttons people use",
  },
  backend: {
    title: "Server logic",
    tone: "purple",
    blurb: "Decides what happens after a request",
  },
  api: {
    title: "Server API",
    tone: "purple",
    blurb: "Routes the UI calls for data and actions",
  },
  database: {
    title: "Saved data",
    tone: "green",
    blurb: "Where lasting info is stored",
  },
  authentication: {
    title: "Login",
    tone: "orange",
    blurb: "Sign-in, sessions, and identity",
  },
  authorization: {
    title: "Permissions",
    tone: "orange",
    blurb: "Who is allowed to do what",
  },
  external: {
    title: "Payments & AI",
    tone: "indigo",
    blurb: "Stripe, OpenAI, email, and other services",
  },
  storage: {
    title: "Uploads",
    tone: "gray",
    blurb: "Files, images, and documents",
  },
  infrastructure: {
    title: "Hosting",
    tone: "gray",
    blurb: "How the app is built and put online",
  },
  background: {
    title: "Background jobs",
    tone: "teal",
    blurb: "Work that runs later in the background",
  },
  caching: {
    title: "Cache",
    tone: "teal",
    blurb: "Remembers recent answers to stay fast",
  },
  configuration: {
    title: "Settings",
    tone: "gray",
    blurb: "Env vars and config that shape the app",
  },
  security: {
    title: "Safety",
    tone: "red",
    blurb: "Sensitive spots and trust edges",
  },
  communication: {
    title: "How pieces talk",
    tone: "blue",
    blurb: "Links between the pieces above",
  },
};
