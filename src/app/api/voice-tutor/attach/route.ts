import { randomUUID } from "node:crypto";
import { toUserFacingError } from "@/lib/errors/userFacing";
import {
  AttachExtractError,
  buildStoredAttachment,
  extractAttachment,
  putAttachment,
  SMALL_DOC_CHARS,
  type AttachmentMeta,
} from "@/lib/voice-tutor/attach";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

/**
 * Upload a PDF / DOCX / image → extract once → chunk → store in process memory.
 * Returns metadata only (never the full text) so the client can ask questions
 * against attachmentId without re-uploading.
 */
export async function POST(request: Request) {
  let file: FormDataEntryValue | null = null;
  try {
    file = (await request.formData()).get("file");
  } catch {
    /* handled below */
  }
  if (!(file instanceof File)) {
    return Response.json(
      { error: "Attach a PDF, Word document, or image." },
      { status: 400 },
    );
  }

  try {
    const extracted = await extractAttachment(file, request.signal);
    const id = randomUUID();
    const stored = buildStoredAttachment({
      id,
      name: file.name || `attachment.${extracted.kind}`,
      kind: extracted.kind,
      text: extracted.text,
      pageCount: extracted.pageCount,
    });
    if (!stored.chunks.length) {
      return Response.json(
        { error: "That file had no readable text." },
        { status: 400 },
      );
    }
    putAttachment(stored);

    const meta: AttachmentMeta = {
      attachmentId: stored.id,
      name: stored.name,
      kind: stored.kind,
      outline: stored.outline,
      chunkCount: stored.chunks.length,
      pageCount: stored.pageCount,
      charCount: stored.charCount,
      small: stored.charCount <= SMALL_DOC_CHARS,
    };
    return Response.json(meta, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AttachExtractError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error("[voice-tutor/attach]", error);
    return Response.json(
      {
        error: toUserFacingError(
          error,
          "Couldn't read that file. Try a different PDF or Word document.",
        ),
      },
      { status: 502 },
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const body = (await request.json()) as { attachmentId?: unknown };
    const id = typeof body.attachmentId === "string" ? body.attachmentId.trim() : "";
    if (!id) {
      return Response.json({ error: "Nothing to remove." }, { status: 400 });
    }
    const { deleteAttachment } = await import("@/lib/voice-tutor/attach");
    deleteAttachment(id);
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "Couldn't remove that attachment." }, { status: 400 });
  }
}
