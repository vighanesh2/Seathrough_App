/** Kinds the tutor attachment pipeline can read. */
export type AttachmentKind = "pdf" | "docx" | "image";

export type AttachmentChunk = {
  id: string;
  /** 0-based index in the document. */
  index: number;
  text: string;
  /** Rough page hint when the extractor knew one; else null. */
  page: number | null;
};

export type StoredAttachment = {
  id: string;
  name: string;
  kind: AttachmentKind;
  /** Short shape of the doc (headings / lead sentences). */
  outline: string;
  chunks: AttachmentChunk[];
  /** Full text when small enough to send whole; else "". */
  fullText: string;
  pageCount: number | null;
  charCount: number;
  createdAt: number;
};

export type AttachmentMeta = {
  attachmentId: string;
  name: string;
  kind: AttachmentKind;
  outline: string;
  chunkCount: number;
  pageCount: number | null;
  charCount: number;
  /** True when the whole text fits in one prompt (no retrieval needed). */
  small: boolean;
};

/** Below this, skip retrieval and send the whole extracted text. */
export const SMALL_DOC_CHARS = 12_000;
/** Hard cap on extracted characters kept in memory. */
export const MAX_EXTRACT_CHARS = 500_000;
/** Hard cap on uploaded file size (bytes). Real textbooks often exceed 2 MB. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** Chunk body size and overlap for large docs. */
export const CHUNK_CHARS = 1_000;
export const CHUNK_OVERLAP = 150;
/** Chunks injected into a turn. */
export const RETRIEVE_LIMIT = 8;
