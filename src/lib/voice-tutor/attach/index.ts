export {
  buildOutline,
  buildStoredAttachment,
  chunkText,
  normalizeExtractedText,
} from "@/lib/voice-tutor/attach/chunk";
export {
  AttachExtractError,
  assertAttachable,
  extractAttachment,
  kindForFile,
} from "@/lib/voice-tutor/attach/extract";
export {
  formatAttachmentContext,
  retrieveAttachmentChunks,
} from "@/lib/voice-tutor/attach/retrieve";
export {
  clearAttachmentStore,
  deleteAttachment,
  getAttachment,
  putAttachment,
} from "@/lib/voice-tutor/attach/store";
export type {
  AttachmentChunk,
  AttachmentKind,
  AttachmentMeta,
  StoredAttachment,
} from "@/lib/voice-tutor/attach/types";
export {
  CHUNK_CHARS,
  MAX_EXTRACT_CHARS,
  MAX_FILE_BYTES,
  RETRIEVE_LIMIT,
  SMALL_DOC_CHARS,
} from "@/lib/voice-tutor/attach/types";
