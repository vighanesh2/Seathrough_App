import { indexRepo, primaryFramework } from "@/lib/data-flow/indexRepo";
import { parseGithubRepoInput } from "@/lib/data-flow/parseRepoUrl";
import { fetchRepoSourceFiles } from "@/lib/data-flow/repoFiles";
import {
  collectSchemaFiles,
  filterArchitectureFiles,
} from "@/lib/vibe-know/appFiles";
import { classifyArchitecture } from "@/lib/vibe-know/classify";
import { extractDatabaseSchema } from "@/lib/vibe-know/databaseSchema";
import { friendlyOverview, pickStartHere } from "@/lib/vibe-know/friendly";
import { buildInspectors } from "@/lib/vibe-know/inspectors";
import { buildStories } from "@/lib/vibe-know/stories";
import type { VibeKnowMap } from "@/lib/vibe-know/types";
import { buildViews } from "@/lib/vibe-know/views";

export async function buildVibeKnowMap(input: {
  repoUrl: string;
  token?: string;
}): Promise<VibeKnowMap> {
  const parsed = parseGithubRepoInput(input.repoUrl);
  if (!parsed) {
    throw new Error("Paste a public GitHub URL or owner/repo.");
  }

  const fetched = await fetchRepoSourceFiles({
    token: input.token,
    fullName: parsed.fullName,
    ref: parsed.ref,
    maxFiles: 280,
  });

  if (fetched.private && !input.token) {
    throw new Error("That repository looks private. This tool works on public repos.");
  }

  if (!fetched.files.length) {
    throw new Error("Couldn't download source files from that repo.");
  }

  const appFiles = filterArchitectureFiles(fetched.files);
  const filesForIndex = appFiles.length >= 8 ? appFiles : fetched.files;
  const usedFilter = filesForIndex === appFiles;

  const index = indexRepo(filesForIndex);
  const classified = classifyArchitecture({
    files: filesForIndex,
    index,
    fullName: fetched.fullName,
  });

  const warnings = [
    ...index.warnings,
    ...(fetched.truncatedTree
      ? ["GitHub returned a truncated file tree; some paths may be missing."]
      : []),
    ...(usedFilter
      ? [
          `Mapped ${filesForIndex.length} app files (excluded fixtures/tests/datasets from ${fetched.files.length} downloaded).`,
        ]
      : []),
  ];

  const framework = classified.framework || primaryFramework(index);
  const pieceCount = classified.layers.filter((l) => l.detected).length;
  const schemaFiles = collectSchemaFiles(fetched.files);
  const databaseSchema = extractDatabaseSchema(
    schemaFiles.length ? schemaFiles : filesForIndex,
  );

  return {
    fullName: fetched.fullName,
    ref: fetched.ref,
    private: fetched.private,
    framework,
    fileCount: filesForIndex.length,
    truncated: fetched.truncatedTree,
    warnings,
    overview: friendlyOverview(fetched.fullName, framework, pieceCount),
    layers: classified.layers,
    edges: classified.edges,
    inspectors: buildInspectors({
      layers: classified.layers,
      edges: classified.edges,
      framework,
    }),
    views: buildViews(classified.layers),
    stories: buildStories(classified.layers),
    startHere: pickStartHere(classified.layers),
    databaseSchema,
  };
}
