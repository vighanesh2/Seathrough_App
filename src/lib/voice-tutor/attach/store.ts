import type { StoredAttachment } from "@/lib/voice-tutor/attach/types";

/**
 * Process-local attachment store. Fine for a single Node server / dev process.
 * Entries expire so a long-lived process does not keep every upload forever.
 */
const TTL_MS = 2 * 60 * 60_000;
const MAX_ENTRIES = 80;

const store = new Map<string, StoredAttachment>();

function prune(now = Date.now()) {
  for (const [id, entry] of store) {
    if (now - entry.createdAt > TTL_MS) store.delete(id);
  }
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (!oldest) break;
    store.delete(oldest);
  }
}

export function putAttachment(attachment: StoredAttachment): void {
  prune();
  store.set(attachment.id, attachment);
}

export function getAttachment(id: string): StoredAttachment | null {
  prune();
  const hit = store.get(id);
  if (!hit) return null;
  if (Date.now() - hit.createdAt > TTL_MS) {
    store.delete(id);
    return null;
  }
  return hit;
}

export function deleteAttachment(id: string): void {
  store.delete(id);
}

/** Test helper — clears the store. */
export function clearAttachmentStore(): void {
  store.clear();
}
