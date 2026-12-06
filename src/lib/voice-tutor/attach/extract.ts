import mammoth from "mammoth";
import { extractText as extractPdfText } from "unpdf";
import { getTrackedOpenAI } from "@/lib/llm/trackedOpenAI";
import { getVisionLlmConfig, envPresence } from "@/lib/env";
import { toDataUrl } from "@/lib/image-explain/extract/types";
import { normalizeExtractedText } from "@/lib/voice-tutor/attach/chunk";
import {
  MAX_EXTRACT_CHARS,
  MAX_FILE_BYTES,
  type AttachmentKind,
} from "@/lib/voice-tutor/attach/types";

export class AttachExtractError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
  ) {
    super(message);
    this.name = "AttachExtractError";
  }
}

const PDF_TYPES = new Set(["application/pdf"]);
const DOCX_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/docx",
]);
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const LEGACY_DOC = new Set([
  "application/msword",
  "application/doc",
]);

export function kindForFile(file: File): AttachmentKind | null {
  const type = (file.type || "").toLowerCase();
  const name = file.name.toLowerCase();
  if (PDF_TYPES.has(type) || name.endsWith(".pdf")) return "pdf";
  if (DOCX_TYPES.has(type) || name.endsWith(".docx")) return "docx";
  if (IMAGE_TYPES.has(type) || /\.(jpe?g|png|webp)$/.test(name)) return "image";
  return null;
}

export function assertAttachable(file: File): AttachmentKind {
  if (!file || file.size <= 0) {
    throw new AttachExtractError("Attach a PDF, Word document, or image.");
  }
  if (file.size > MAX_FILE_BYTES) {
    const mb = Math.round(MAX_FILE_BYTES / (1024 * 1024));
    throw new AttachExtractError(`That file is too large. Keep it under ${mb} MB.`);
  }
  const type = (file.type || "").toLowerCase();
  const name = file.name.toLowerCase();
  if (LEGACY_DOC.has(type) || name.endsWith(".doc")) {
    throw new AttachExtractError(
      "Old .doc files aren't supported. Save as .docx or PDF and try again.",
    );
  }
  const kind = kindForFile(file);
  if (!kind) {
    throw new AttachExtractError("Use a PDF, .docx, or an image (JPEG, PNG, WebP).");
  }
  return kind;
}

function clipText(text: string): string {
  const clean = normalizeExtractedText(text);
  if (clean.length <= MAX_EXTRACT_CHARS) return clean;
  return `${clean.slice(0, MAX_EXTRACT_CHARS).trimEnd()}\n\n[Document truncated after ${MAX_EXTRACT_CHARS} characters.]`;
}

async function extractPdf(buffer: Buffer): Promise<{ text: string; pageCount: number | null }> {
  const result = await extractPdfText(new Uint8Array(buffer), { mergePages: true });
  // mergePages: true → text is a single string (overloads make the array branch `never`).
  const text = result.text;
  const pageCount =
    typeof result.totalPages === "number" && Number.isFinite(result.totalPages)
      ? result.totalPages
      : null;
  return { text: clipText(text), pageCount };
}

async function extractDocx(buffer: Buffer): Promise<{ text: string; pageCount: null }> {
  const result = await mammoth.extractRawText({ buffer });
  return { text: clipText(result.value || ""), pageCount: null };
}

/** Vision pass: describe the image and copy any readable text into the attachment. */
async function extractImage(
  buffer: Buffer,
  mime: string,
  signal?: AbortSignal,
): Promise<{ text: string; pageCount: null }> {
  if (!envPresence().GROQ_API_KEY && !envPresence().OPENAI_API_KEY) {
    throw new AttachExtractError("Vision is not configured, so images can't be read yet.", 503);
  }
  const config = getVisionLlmConfig();
  const client = getTrackedOpenAI({ apiKey: config.apiKey, baseURL: config.baseURL });
  const completion = await client.chat.completions.create(
    {
      model: config.model,
      temperature: 0.1,
      max_tokens: Math.min(config.maxTokens, 1200),
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `You read an image a student attached for a tutor.
Return ONLY JSON:
{
  "subject": "short name of what it shows",
  "description": "2-4 sentences of what is visible",
  "textInImage": "all readable text copied faithfully, or empty string"
}
Rules: never invent text that is not visible. Prefer exact wording for labels, equations, and paragraphs.`,
        },
        {
          role: "user",
          content: [
            { type: "text", text: "Read this image for the tutor." },
            {
              type: "image_url",
              image_url: { url: toDataUrl(buffer, mime) },
            },
          ],
        },
      ],
    },
    { signal },
  );
  const raw = JSON.parse(completion.choices[0]?.message?.content || "{}") as {
    subject?: unknown;
    description?: unknown;
    textInImage?: unknown;
  };
  const subject = typeof raw.subject === "string" ? raw.subject.trim() : "Attached image";
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  const textInImage = typeof raw.textInImage === "string" ? raw.textInImage.trim() : "";
  const parts = [
    `Image: ${subject}`,
    description ? `Description: ${description}` : "",
    textInImage ? `Text in image:\n${textInImage}` : "",
  ].filter(Boolean);
  const text = clipText(parts.join("\n\n"));
  if (!text) {
    throw new AttachExtractError("Couldn't read that image. Try another one.", 502);
  }
  return { text, pageCount: null };
}

export type ExtractResult = {
  kind: AttachmentKind;
  text: string;
  pageCount: number | null;
};

/** Extract plain text from an uploaded PDF, DOCX, or image. */
export async function extractAttachment(
  file: File,
  signal?: AbortSignal,
): Promise<ExtractResult> {
  const kind = assertAttachable(file);
  const buffer = Buffer.from(await file.arrayBuffer());
  if (kind === "pdf") {
    const out = await extractPdf(buffer);
    if (!out.text) throw new AttachExtractError("That PDF had no readable text.");
    return { kind, ...out };
  }
  if (kind === "docx") {
    const out = await extractDocx(buffer);
    if (!out.text) throw new AttachExtractError("That Word file had no readable text.");
    return { kind, ...out };
  }
  const mime = IMAGE_TYPES.has(file.type) ? file.type : "image/jpeg";
  const out = await extractImage(buffer, mime, signal);
  return { kind, ...out };
}
