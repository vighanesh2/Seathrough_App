/**
 * SeeThrough background worker: a long-running Node process (never a
 * serverless function). Runs any mix of: queue consumers, the outbox
 * dispatcher, and the reconciler.
 *
 *   npm run worker                                   # everything, both queues
 *   npm run worker -- --queues ai_generation --concurrency 2 --no-dispatcher --no-reconciler
 *   npm run worker -- --queues repository_analysis --concurrency 1 --no-dispatcher --no-reconciler
 *   npm run worker -- --queues none                  # dispatcher + reconciler only
 *
 * Needs JOBS_BROKER_URL and either JOBS_DATABASE_URL or the Supabase service env.
 */
import { JobBroker } from "@/lib/jobs/broker";
import { getJobsConfig } from "@/lib/jobs/config";
import { closeWorkerJobsDb, getWorkerJobsDb } from "@/lib/jobs/db";
import { DEFAULT_HANDLERS } from "@/lib/jobs/handlers";
import { startDispatcher, startReconciler, startWorker } from "@/lib/jobs/runtime";
import type { QueueName } from "@/lib/jobs/types";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const cfg = getJobsConfig();
  if (!cfg.brokerUrl) {
    console.error("[worker] JOBS_BROKER_URL is not set.");
    process.exit(2);
  }
  const queuesArg = arg("queues") ?? "ai_generation,repository_analysis";
  const queues = (queuesArg === "none" ? [] : queuesArg.split(",").map((q) => q.trim())) as QueueName[];
  for (const q of queues) {
    if (q !== "ai_generation" && q !== "repository_analysis") {
      console.error(`[worker] unknown queue ${q}`);
      process.exit(2);
    }
  }
  const concurrency = Math.max(1, Math.min(16, Number(arg("concurrency") ?? 2) || 2));

  const db = await getWorkerJobsDb();
  const broker = new JobBroker(cfg.brokerUrl, cfg.brokerNamespace);
  const loops: Array<{ stop(): Promise<void> }> = [];
  if (!flag("no-dispatcher")) loops.push(startDispatcher({ db, broker, cfg }));
  if (!flag("no-reconciler")) loops.push(startReconciler({ db, cfg }));
  if (queues.length) loops.push(startWorker({ db, broker, cfg, handlers: DEFAULT_HANDLERS, queues, concurrency }));

  console.info(
    "[worker] started",
    JSON.stringify({ queues, concurrency, dispatcher: !flag("no-dispatcher"), reconciler: !flag("no-reconciler"), db: cfg.databaseUrl ? "postgres" : "supabase" }),
  );

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.info(`[worker] ${signal}: finishing in-flight jobs…`);
    // In-flight jobs finish; anything cut off by a hard kill is recovered via its lease.
    const force = setTimeout(() => process.exit(1), 30_000);
    await Promise.allSettled(loops.map((l) => l.stop()));
    await broker.close();
    await closeWorkerJobsDb();
    clearTimeout(force);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((e) => {
  console.error("[worker] fatal", e);
  process.exit(1);
});
