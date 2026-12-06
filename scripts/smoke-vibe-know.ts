import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { indexRepo } from "../src/lib/data-flow/indexRepo";
import { filterArchitectureFiles } from "../src/lib/vibe-know/appFiles";
import { classifyArchitecture } from "../src/lib/vibe-know/classify";
import { friendlyOverview, pickStartHere } from "../src/lib/vibe-know/friendly";
import { buildInspectors } from "../src/lib/vibe-know/inspectors";
import { buildStories } from "../src/lib/vibe-know/stories";
import { buildViews } from "../src/lib/vibe-know/views";

function walk(dir: string, acc: { path: string; content: string; size: number }[] = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git" || name === ".next") continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      walk(p, acc);
      continue;
    }
    if (
      !/\.(tsx?|jsx?|json|mjs|cjs|py|yml|yaml|toml)$/i.test(name) &&
      name !== "Dockerfile" &&
      !name.startsWith(".env")
    ) {
      continue;
    }
    try {
      const content = readFileSync(p, "utf8");
      if (content.length >= 96_000) continue;
      acc.push({
        path: p.replace(`${process.cwd()}/`, ""),
        content,
        size: content.length,
      });
    } catch {
      /* skip */
    }
  }
  return acc;
}

const all = walk(".");
const files = filterArchitectureFiles(all);
const index = indexRepo(files);
const out = classifyArchitecture({
  files,
  index,
  fullName: "vighanesh2/Seathrough_App",
});

const inspectors = buildInspectors({
  layers: out.layers,
  edges: out.edges,
  framework: out.framework,
});
const views = buildViews(out.layers);
const stories = buildStories(out.layers);
const startHere = pickStartHere(out.layers);
const pieceCount = out.layers.filter((l) => l.detected).length;

console.log(friendlyOverview("vighanesh2/Seathrough_App", out.framework, pieceCount));
console.log("startHere", startHere);
console.log("stories", stories.map((s) => s.label).join(", "));
console.log("views", views.map((v) => v.title).join(" | "));
console.log(
  "login card:",
  inspectors.authentication.what.slice(0, 60),
  "…",
  inspectors.authentication.breaks.slice(0, 50),
);
console.log("fixtures leaked:", files.some((f) => f.path.includes("fixtures/")));
