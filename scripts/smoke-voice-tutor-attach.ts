/**
 * Offline smoke: attachment extract/chunk/retrieve/store + edge cases.
 * Covers small doc (full text), large doc (retrieve), bad type, empty, clear.
 */
import assert from "node:assert/strict";
import {
  assertAttachable,
  AttachExtractError,
  buildStoredAttachment,
  clearAttachmentStore,
  deleteAttachment,
  formatAttachmentContext,
  getAttachment,
  kindForFile,
  putAttachment,
  retrieveAttachmentChunks,
  SMALL_DOC_CHARS,
} from "../src/lib/voice-tutor/attach";

function fakeFile(name: string, type: string, size = 100): File {
  const bytes = new Uint8Array(Math.max(0, size));
  return new File([bytes], name, { type });
}

function main() {
  clearAttachmentStore();

  // --- kind / assert edge cases ---
  assert.equal(kindForFile(fakeFile("notes.pdf", "application/pdf")), "pdf");
  assert.equal(
    kindForFile(
      fakeFile(
        "essay.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ),
    "docx",
  );
  assert.equal(kindForFile(fakeFile("shot.png", "image/png")), "image");
  assert.equal(kindForFile(fakeFile("weird.bin", "application/octet-stream")), null);

  assert.throws(
    () => assertAttachable(fakeFile("empty.pdf", "application/pdf", 0)),
    (err: unknown) =>
      err instanceof AttachExtractError && /Attach a PDF/i.test(err.message),
  );
  assert.throws(
    () => assertAttachable(fakeFile("legacy.doc", "application/msword", 200)),
    (err: unknown) =>
      err instanceof AttachExtractError && /save as \.docx/i.test(err.message),
  );
  assert.throws(
    () => assertAttachable(fakeFile("notes.txt", "text/plain", 200)),
    (err: unknown) =>
      err instanceof AttachExtractError && /PDF, \.docx, or an image/i.test(err.message),
  );

  // --- small doc: full text path (no retrieval dump) ---
  const smallText = [
    "Photosynthesis Overview",
    "",
    "Plants convert light energy into chemical energy.",
    "Chlorophyll absorbs mostly blue and red light.",
    "The Calvin cycle fixes carbon dioxide into sugars.",
  ].join("\n");
  assert.ok(smallText.length < SMALL_DOC_CHARS);
  const small = buildStoredAttachment({
    id: "att-small",
    name: "photosynthesis.pdf",
    kind: "pdf",
    text: smallText,
    pageCount: 1,
  });
  assert.ok(small.fullText.length > 0, "small docs keep fullText");
  assert.equal(small.chunks.length, 1);
  putAttachment(small);
  assert.equal(getAttachment("att-small")?.id, "att-small");

  const smallCtx = formatAttachmentContext(small, "What does chlorophyll absorb?");
  assert.match(smallCtx, /Full text:/);
  assert.match(smallCtx, /Chlorophyll absorbs/);
  assert.doesNotMatch(smallCtx, /Relevant passages:/);
  // retrieve returns the single chunk for small docs
  assert.equal(retrieveAttachmentChunks(small, "chlorophyll").length, 1);

  // --- large doc: retrieve top chunks only ---
  const sections = [
    {
      title: "Chapter 1: Introduction to Waves",
      body: "Waves transfer energy without transferring matter. Amplitude is the maximum displacement from equilibrium.",
    },
    {
      title: "Chapter 2: Sound Waves",
      body: "Sound needs a medium. Frequency determines pitch. Loudness relates to amplitude of the pressure wave.",
    },
    {
      title: "Chapter 3: Light and Optics",
      body: "Light can refract when entering glass. Snell's law relates angles of incidence and refraction using indices of refraction.",
    },
    {
      title: "Chapter 4: Electromagnetic Spectrum",
      body: "Radio waves have long wavelengths. Gamma rays are high energy. Visible light sits between infrared and ultraviolet.",
    },
    {
      title: "Chapter 5: Interference",
      body: "Constructive interference increases amplitude. Destructive interference can cancel waves when they meet out of phase.",
    },
    {
      title: "Chapter 6: Diffraction",
      body: "Diffraction is bending around obstacles. Single-slit patterns show intensity minima at predictable angles.",
    },
  ];
  // Repeat sections enough to exceed SMALL_DOC_CHARS.
  const largeParts: string[] = [];
  while (largeParts.join("\n\n").length < SMALL_DOC_CHARS + 4_000) {
    for (const s of sections) {
      largeParts.push(`${s.title}\n\n${s.body}\n\n${s.body}\n\n${s.body}`);
    }
  }
  const largeText = largeParts.join("\n\n");
  assert.ok(largeText.length > SMALL_DOC_CHARS);
  const large = buildStoredAttachment({
    id: "att-large",
    name: "waves-textbook.pdf",
    kind: "pdf",
    text: largeText,
    pageCount: 40,
  });
  assert.equal(large.fullText, "", "large docs must not dump fullText");
  assert.ok(large.chunks.length > 3, `expected many chunks, got ${large.chunks.length}`);
  putAttachment(large);

  const hits = retrieveAttachmentChunks(large, "What is Snell's law for refraction?");
  assert.ok(hits.length >= 1 && hits.length <= 8);
  assert.ok(
    hits.some((c) => /Snell|refraction|optics/i.test(c.text)),
    "retrieval should prefer optics / Snell chunks",
  );
  const largeCtx = formatAttachmentContext(large, "Explain Snell's law");
  assert.match(largeCtx, /Relevant passages:/);
  assert.doesNotMatch(largeCtx, /Full text:/);
  assert.ok(
    largeCtx.length < largeText.length / 2,
    "context must be much smaller than the whole document",
  );
  assert.match(largeCtx, /Outline:/);

  // --- clear attachment ---
  deleteAttachment("att-small");
  assert.equal(getAttachment("att-small"), null);
  assert.ok(getAttachment("att-large"));
  clearAttachmentStore();
  assert.equal(getAttachment("att-large"), null);

  console.log("smoke-voice-tutor-attach: ok");
  console.log(
    `  small chars=${small.charCount} chunks=${small.chunks.length}; ` +
      `large chars=${large.charCount} chunks=${large.chunks.length} retrieved=${hits.length}`,
  );
}

main();
