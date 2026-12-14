/** A real worker process running fake handlers — the integration test kills it with SIGKILL. */
import { Pool } from "pg";
import { JobBroker } from "@/lib/jobs/broker";
import { getJobsConfig } from "@/lib/jobs/config";
import { pgJobsDb } from "@/lib/jobs/db";
import { startWorker } from "@/lib/jobs/runtime";
import type { QueueName } from "@/lib/jobs/types";
import { fakeHandlers } from "./fakeHandlers";

const cfg = { ...getJobsConfig(), leaseSeconds: Number(process.env.TEST_LEASE_SECONDS ?? 2) };
const pool = new Pool({ connectionString: process.env.JOBS_DATABASE_URL, max: 4 });
const broker = new JobBroker(process.env.JOBS_BROKER_URL!, process.env.JOBS_BROKER_NAMESPACE!);
startWorker({
  db: pgJobsDb(pool),
  broker,
  cfg,
  handlers: fakeHandlers(),
  queues: (process.env.TEST_QUEUES ?? "ai_generation").split(",") as QueueName[],
  concurrency: 1,
  name: `child-${process.pid}`,
});
console.log("CHILD_READY");
