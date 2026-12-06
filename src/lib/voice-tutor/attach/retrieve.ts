import { RETRIEVE_LIMIT, type AttachmentChunk, type StoredAttachment } from "@/lib/voice-tutor/attach/types";

const STOP = new Set([
  "a", "an", "the", "and", "or", "but", "of", "to", "in", "on", "at", "for", "with",
  "by", "from", "as", "is", "are", "was", "were", "be", "been", "it", "its", "this",
  "that", "these", "those", "what", "why", "how", "who", "when", "where", "which",
  "can", "could", "would", "should", "will", "do", "does", "did", "about", "tell",
  "explain", "describe", "please", "me", "my", "your", "you", "we", "our", "they",
  "them", "their", "document", "file", "pdf", "page", "section",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .match(/[a-z0-9][a-z0-9'+.-]*/g)
    ?.filter((t) => t.length > 1 && !STOP.has(t)) ?? [];
}

/**
 * Lexical retrieval over attachment chunks. Returns the best matches for the
 * question; empty when nothing scores. Callers should still send the outline.
 */
export function retrieveAttachmentChunks(
  attachment: StoredAttachment,
  question: string,
  limit = RETRIEVE_LIMIT,
): AttachmentChunk[] {
  const q = question.trim();
  if (!q || !attachment.chunks.length) return [];

  // Small docs: the whole text is already available via fullText.
  if (attachment.fullText) return attachment.chunks.slice(0, 1);

  const qTokens = tokenize(q);
  if (!qTokens.length) return attachment.chunks.slice(0, Math.min(3, limit));

  const qSet = new Set(qTokens);
  const scored = attachment.chunks.map((chunk) => {
    const tokens = tokenize(chunk.text);
    if (!tokens.length) return { chunk, score: 0 };
    const set = new Set(tokens);
    let hits = 0;
    for (const t of qSet) if (set.has(t)) hits += 1;
    // Prefer denser matches and earlier chunks slightly (intro / abstract).
    const density = hits / Math.max(3, qSet.size);
    const early = 1 / (1 + chunk.index * 0.05);
    return { chunk, score: hits * 2 + density * 3 + early };
  });

  scored.sort((a, b) => b.score - a.score || a.chunk.index - b.chunk.index);
  const kept = scored.filter((s) => s.score > 0.5).slice(0, limit);
  if (!kept.length) {
    // Soft fallback: first few chunks so the model still has something.
    return attachment.chunks.slice(0, Math.min(3, limit));
  }
  // Return in document order so the model reads a coherent slice.
  return kept
    .map((s) => s.chunk)
    .sort((a, b) => a.index - b.index);
}

/** Prompt-ready block for a turn that has an attachment. */
export function formatAttachmentContext(
  attachment: StoredAttachment,
  question: string,
): string {
  const header = [
    `A document is attached (${attachment.kind.toUpperCase()}, ${attachment.charCount} characters${
      attachment.pageCount ? `, ~${attachment.pageCount} pages` : ""
    }). Do not say or invent a file name.`,
    "Answer from this document. Cite a section or paraphrase the source line when you can. If the answer is not in the document, say so clearly — do not invent.",
  ];

  const outline = attachment.outline
    ? `Outline:\n${attachment.outline}`
    : "";

  if (attachment.fullText) {
    return [...header, outline, "", "Full text:", attachment.fullText].filter(Boolean).join("\n");
  }

  const chunks = retrieveAttachmentChunks(attachment, question);
  const body = chunks
    .map((c) => {
      const label = c.page != null ? `Chunk ${c.index + 1} (page ~${c.page})` : `Chunk ${c.index + 1}`;
      return `[${label}]\n${c.text}`;
    })
    .join("\n\n");

  return [...header, outline, "", "Relevant passages:", body || "(no matching passages)"].filter(Boolean).join("\n");
}
