export type KgNodeKind =
  | "concept"
  | "fact"
  | "example"
  | "misconception"
  | "note";

export type KgNodeSource = "curriculum" | "session";

export type KgEdgeRelation =
  | "is_a"
  | "part_of"
  | "causes"
  | "depends_on"
  | "contrasts"
  | "mentions"
  | "example_of";

export type KgNode = {
  id: string;
  userId: string | null;
  sessionId: string | null;
  kind: KgNodeKind;
  label: string;
  summary: string;
  source: KgNodeSource;
  similarity?: number;
};

export type KgEdge = {
  id: string;
  userId: string | null;
  sessionId: string | null;
  fromNodeId: string;
  toNodeId: string;
  relation: KgEdgeRelation;
  evidence: string;
  confidence: number;
};

export type KgChunk = {
  id: string;
  sourceRef: string;
  title: string;
  topic: string;
  text: string;
  similarity?: number;
};

export type GraphRagContext = {
  nodes: KgNode[];
  edges: KgEdge[];
  chunks: KgChunk[];
  enabled: boolean;
  reason?: string;
};

export type ExtractedConcept = {
  label: string;
  kind: KgNodeKind;
  summary: string;
};

export type ExtractedRelation = {
  fromLabel: string;
  toLabel: string;
  relation: KgEdgeRelation;
  evidence: string;
  confidence: number;
};

export type GraphExtractResult = {
  concepts: ExtractedConcept[];
  relations: ExtractedRelation[];
  notes: string[];
};

export type KnowledgeGraphPayload = {
  sessionId: string | null;
  nodes: KgNode[];
  edges: KgEdge[];
  emptyReason?: string;
};
