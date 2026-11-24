import {
  GRAPH_RAG_EMBEDDING_DIM,
  getEmbeddingModel,
} from "@/lib/graph-rag/config";

type FeatureExtractionPipeline = (
  texts: string | string[],
  options?: { pooling?: string; normalize?: boolean },
) => Promise<{ data: Float32Array | number[]; dims: number[] }>;

let pipelinePromise: Promise<FeatureExtractionPipeline> | null = null;

async function getEmbedder(): Promise<FeatureExtractionPipeline> {
  if (!pipelinePromise) {
    pipelinePromise = (async () => {
      // Dynamic import keeps Next edge/client bundles from pulling ONNX by default.
      const { pipeline, env } = await import("@xenova/transformers");
      // Cache models under the project (avoid homedir permission issues in some hosts).
      env.cacheDir = `${process.cwd()}/.cache/transformers`;
      env.allowLocalModels = true;
      return (await pipeline(
        "feature-extraction",
        getEmbeddingModel(),
      )) as FeatureExtractionPipeline;
    })().catch((error) => {
      pipelinePromise = null;
      throw error;
    });
  }
  return pipelinePromise;
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 8000);
}

function toVector(data: Float32Array | number[]): number[] {
  const arr = Array.from(data);
  if (arr.length === GRAPH_RAG_EMBEDDING_DIM) return arr;
  // Some pipeline outputs are [1, dim] flattened already; truncate/pad defensively.
  if (arr.length > GRAPH_RAG_EMBEDDING_DIM) {
    return arr.slice(0, GRAPH_RAG_EMBEDDING_DIM);
  }
  return [...arr, ...Array(GRAPH_RAG_EMBEDDING_DIM - arr.length).fill(0)];
}

/** Embed one or more texts locally (MiniLM). Returns null on failure. */
export async function embedTexts(
  texts: string[],
): Promise<number[][] | null> {
  if (texts.length === 0) return null;
  const inputs = texts.map(normalizeText).filter(Boolean);
  if (inputs.length === 0) return null;

  try {
    const embedder = await getEmbedder();
    const out: number[][] = [];
    // Batch one-by-one for stable memory on long seed runs.
    for (const text of inputs) {
      const result = await embedder(text, {
        pooling: "mean",
        normalize: true,
      });
      out.push(toVector(result.data));
    }
    return out;
  } catch (error) {
    console.warn("[graph-rag] embedTexts failed", error);
    return null;
  }
}

export async function embedText(text: string): Promise<number[] | null> {
  const batch = await embedTexts([text]);
  return batch?.[0] ?? null;
}

export function embeddingToPgvector(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}
