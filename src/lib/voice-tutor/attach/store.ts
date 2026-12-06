import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StoredAttachment } from "@/lib/voice-tutor/attach/types";

/**
 * Attachment store shared across Next.js HMR reloads and sibling workers on
 * the same machine. Memory Map for speed + /tmp JSON so attach → turn still
 * finds the doc after a module reload or a different Node process.
 */
const TTL_MS = 2 * 60 * 60_000;
const MAX_ENTRIES = 80;
const GLOBAL_KEY = "__seethrough_voice_attachments__";
const DISK_DIR = join(tmpdir(), "seethrough-voice-attach");

type Store = Map<string, StoredAttachment>;

function memoryStore(): Store {
  const g = globalThis as typeof globalThis & { [GLOBAL_KEY]?: Store };
  if (!g[GLOBAL_KEY]) g[GLOBAL_KEY] = new Map();
  return g[GLOBAL_KEY];
}

function safeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "");
}

function diskPath(id: string): string {
  return join(DISK_DIR, `${safeId(id)}.json`);
}

function writeDisk(attachment: StoredAttachment): void {
  try {
    mkdirSync(DISK_DIR, { recursive: true });
    writeFileSync(diskPath(attachment.id), JSON.stringify(attachment), "utf8");
  } catch (error) {
    console.warn("[attach/store] disk write failed", error);
  }
}

function readDisk(id: string): StoredAttachment | null {
  const key = safeId(id);
  if (!key || key !== id) return null;
  try {
    const raw = readFileSync(diskPath(id), "utf8");
    const parsed = JSON.parse(raw) as StoredAttachment;
    if (!parsed?.id || !Array.isArray(parsed.chunks)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function removeDisk(id: string): void {
  try {
    unlinkSync(diskPath(id));
  } catch {
    /* already gone */
  }
}

function prune(now = Date.now()) {
  const store = memoryStore();
  for (const [id, entry] of store) {
    if (now - entry.createdAt > TTL_MS) {
      store.delete(id);
      removeDisk(id);
    }
  }
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (!oldest) break;
    store.delete(oldest);
    removeDisk(oldest);
  }
}

export function putAttachment(attachment: StoredAttachment): void {
  prune();
  memoryStore().set(attachment.id, attachment);
  writeDisk(attachment);
}

export function getAttachment(id: string): StoredAttachment | null {
  const key = id.trim();
  if (!key) return null;
  prune();
  const store = memoryStore();
  let hit = store.get(key) ?? null;
  if (!hit) {
    hit = readDisk(key);
    if (hit) store.set(key, hit);
  }
  if (!hit) return null;
  if (Date.now() - hit.createdAt > TTL_MS) {
    store.delete(key);
    removeDisk(key);
    return null;
  }
  return hit;
}

export function deleteAttachment(id: string): void {
  const key = id.trim();
  if (!key) return;
  memoryStore().delete(key);
  removeDisk(key);
}

/** Test helper — clears memory + matching disk files for known ids. */
export function clearAttachmentStore(): void {
  const store = memoryStore();
  for (const id of store.keys()) removeDisk(id);
  store.clear();
}
