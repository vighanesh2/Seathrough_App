import {
  CHUNK_CHARS,
  CHUNK_OVERLAP,
  SMALL_DOC_CHARS,
  type AttachmentChunk,
  type AttachmentKind,
  type StoredAttachment,
} from "@/lib/voice-tutor/attach/types";

/** Collapse whitespace; keep paragraph breaks lightly. */
export function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * Short outline so the model knows the doc's shape even when only a few
 * chunks are retrieved. Prefer heading-like lines; fall back to lead sentences.
 */
export function buildOutline(text: string, maxLines = 24): string {
  if (!text) return "";
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const headings = lines.filter(
    (l) =>
      l.length >= 3 &&
      l.length <= 90 &&
      (/^[A-Z0-9][\w\s:/&,'-]{2,}$/.test(l) ||
        /^\d+(\.\d+)*\s+\S/.test(l) ||
        /^#{1,3}\s+\S/.test(l) ||
        /^[A-Z][A-Z0-9\s]{4,}$/.test(l)),
  );
  const picks = (headings.length >= 3 ? headings : lines)
    .map((l) => l.replace(/^#+\s+/, ""))
    .slice(0, maxLines);
  if (picks.length) return picks.map((l) => `- ${l.slice(0, 100)}`).join("\n");

  const sentences =
    text.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g)?.map((s) => s.trim()) ?? [];
  return sentences
    .slice(0, 8)
    .map((s) => `- ${s.slice(0, 120)}`)
    .join("\n");
}

/** Split into overlapping chunks near sentence boundaries when possible. */
export function chunkText(text: string): AttachmentChunk[] {
  const clean = normalizeExtractedText(text);
  if (!clean) return [];
  if (clean.length <= CHUNK_CHARS) {
    return [{ id: "c0", index: 0, text: clean, page: null }];
  }

  const chunks: AttachmentChunk[] = [];
  let start = 0;
  let index = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + CHUNK_CHARS);
    if (end < clean.length) {
      const window = clean.slice(start, end);
      const breakAt = Math.max(
        window.lastIndexOf(". "),
        window.lastIndexOf("? "),
        window.lastIndexOf("! "),
        window.lastIndexOf("\n"),
      );
      if (breakAt > CHUNK_CHARS * 0.45) end = start + breakAt + 1;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) {
      chunks.push({ id: `c${index}`, index, text: piece, page: null });
      index += 1;
    }
    if (end >= clean.length) break;
    start = Math.max(0, end - CHUNK_OVERLAP);
  }
  return chunks;
}

export function buildStoredAttachment(input: {
  id: string;
  name: string;
  kind: AttachmentKind;
  text: string;
  pageCount?: number | null;
}): StoredAttachment {
  const text = normalizeExtractedText(input.text);
  const chunks = chunkText(text);
  const small = text.length > 0 && text.length <= SMALL_DOC_CHARS;
  return {
    id: input.id,
    name: input.name,
    kind: input.kind,
    outline: buildOutline(text),
    chunks,
    fullText: small ? text : "",
    pageCount: input.pageCount ?? null,
    charCount: text.length,
    createdAt: Date.now(),
  };
}
