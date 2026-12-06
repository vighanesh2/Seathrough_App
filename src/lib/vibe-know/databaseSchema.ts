import type { RepoSourceFile } from "@/lib/data-flow/repoFiles";
import { parseSchemaFiles } from "@/lib/schema-guide/parseSchema";
import type {
  VibeKnowDatabaseSchema,
  VibeKnowDbField,
  VibeKnowDbRelation,
  VibeKnowDbTable,
} from "@/lib/vibe-know/types";

function mapField(f: {
  name: string;
  type: string;
  optional: boolean;
  isId: boolean;
  isUnique: boolean;
  isRelation: boolean;
}): VibeKnowDbField {
  return {
    name: f.name,
    type: f.type,
    optional: f.optional,
    isId: f.isId,
    isUnique: f.isUnique,
    isRelation: f.isRelation,
  };
}

/** Build an ERD-ready schema from SQL/Prisma/etc. found in the repo. */
export function extractDatabaseSchema(
  files: RepoSourceFile[],
): VibeKnowDatabaseSchema {
  const parsed = parseSchemaFiles(
    files.map((f) => ({ path: f.path, content: f.content })),
  );

  const tables: VibeKnowDbTable[] = parsed.models.map((m) => ({
    id: m.modelName,
    name: m.tableName || m.modelName,
    modelName: m.modelName,
    fields: m.fields
      .filter((f) => !f.isRelation)
      .map(mapField)
      .slice(0, 24),
    sourcePath: parsed.sourcePath,
  }));

  const known = new Set(tables.map((t) => t.id));
  const relations: VibeKnowDbRelation[] = parsed.relations
    .filter((r) => known.has(r.fromTable) && known.has(r.toTable))
    .map((r) => ({
      id: r.id,
      fromTable: r.fromTable,
      toTable: r.toTable,
      fromField: r.fromField,
      kind: r.kind,
    }));

  return {
    provider: parsed.provider,
    origin: parsed.origin,
    sourcePath: parsed.sourcePath,
    tables,
    relations,
  };
}
