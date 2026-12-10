import { readFile } from "node:fs/promises";
import path from "node:path";

/** Serve the designed Studio HTML page as-is (interactive demo + copy). */
export async function GET() {
  const file = path.join(process.cwd(), "public", "studio.html");
  const html = await readFile(file, "utf8");
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=0, must-revalidate",
    },
  });
}
