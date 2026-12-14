import type { Pool } from "pg";
import { getJobsConfig } from "@/lib/jobs/config";
import { getServiceSupabase } from "@/lib/supabase/server";

/**
 * All job state lives behind the Postgres functions in
 * docs/supabase/012_async_jobs.sql. This is the only thing the app needs:
 * call a function with named arguments, get rows back.
 */
export type JobsDb = {
  rpc<T = Record<string, unknown>>(fn: string, args: Record<string, unknown>): Promise<T[]>;
};

/** Function not deployed yet — the migration hasn't been run. */
export class JobsStoreMissing extends Error {
  constructor() {
    super("Background job storage is not set up in the database yet (run docs/supabase/012_async_jobs.sql).");
    this.name = "JobsStoreMissing";
  }
}

const FN_NAME = /^job_[a-z_]+$/;

/** Supabase (PostgREST) RPC — what the Next.js API routes use. */
export function supabaseJobsDb(): JobsDb {
  return {
    async rpc<T>(fn: string, args: Record<string, unknown>) {
      if (!FN_NAME.test(fn)) throw new Error("bad job function name");
      const { data, error } = await getServiceSupabase().rpc(fn, args);
      if (error) {
        if (error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(error.message)) {
          throw new JobsStoreMissing();
        }
        throw new Error(`job db ${fn} failed: ${error.code ?? ""} ${error.message}`.trim());
      }
      if (data == null) return [];
      return (Array.isArray(data) ? data : [data]) as T[];
    },
  };
}

/** Direct Postgres — workers (lower latency) and tests against a real database. */
export function pgJobsDb(pool: Pool): JobsDb {
  return {
    async rpc<T>(fn: string, args: Record<string, unknown>) {
      if (!FN_NAME.test(fn)) throw new Error("bad job function name");
      const names = Object.keys(args);
      for (const n of names) if (!/^p_[a-z_]+$/.test(n)) throw new Error("bad job argument name");
      const sql = `select * from public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")})`;
      const res = await pool.query(sql, names.map((n) => args[n]));
      // Scalar-returning functions come back as one column named after the function.
      return res.rows as T[];
    },
  };
}

let shared: JobsDb | null = null;
let sharedPool: Pool | null = null;

/** Worker default: JOBS_DATABASE_URL if set, else Supabase RPC. */
export async function getWorkerJobsDb(): Promise<JobsDb> {
  if (shared) return shared;
  const url = getJobsConfig().databaseUrl;
  if (url) {
    const { Pool } = await import("pg");
    sharedPool = new Pool({ connectionString: url, max: 10, idleTimeoutMillis: 30_000 });
    sharedPool.on("error", (e) => console.warn("[jobs] pg pool error", e.message));
    shared = pgJobsDb(sharedPool);
  } else {
    shared = supabaseJobsDb();
  }
  return shared;
}

export async function closeWorkerJobsDb(): Promise<void> {
  shared = null;
  const pool = sharedPool;
  sharedPool = null;
  if (pool) await pool.end();
}
