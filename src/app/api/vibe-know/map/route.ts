import { toUserFacingError } from "@/lib/errors/userFacing";
import { buildVibeKnowMap } from "@/lib/vibe-know/buildMap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { repoUrl?: unknown };
    const repoUrl = typeof body.repoUrl === "string" ? body.repoUrl.trim() : "";
    if (!repoUrl) {
      return Response.json(
        { error: "Paste a public GitHub URL or owner/repo." },
        { status: 400 },
      );
    }

    const map = await buildVibeKnowMap({ repoUrl });
    return Response.json(map, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[vibe-know/map]", error);
    const message = toUserFacingError(
      error,
      "Couldn't map that repository. Check the URL and try a public repo.",
    );
    const status = /private|Invalid|Paste a public/i.test(message) ? 400 : 502;
    return Response.json({ error: message }, { status });
  }
}
