export {
  isGraphRagEnabled,
  graphRagUnavailableReason,
} from "@/lib/graph-rag/config";
export {
  formatGraphRagContextBlock,
  buildGraphRagPromptBlock,
} from "@/lib/graph-rag/context";
export { embedText, embedTexts } from "@/lib/graph-rag/embed";
export { extractGraphFromTurn } from "@/lib/graph-rag/extract";
export { retrieveGraphContext } from "@/lib/graph-rag/retrieve";
export {
  loadSessionGraph,
  upsertExtractedGraph,
  matchKgNodes,
  matchKgChunks,
} from "@/lib/graph-rag/store";
export { seedPhysicsGraphRag } from "@/lib/graph-rag/seed-physics";
export { ingestTurnIntoKnowledgeGraph } from "@/lib/graph-rag/ingestTurn";
export type {
  GraphRagContext,
  GraphExtractResult,
  KnowledgeGraphPayload,
  KgNode,
  KgEdge,
  KgChunk,
} from "@/lib/graph-rag/types";
