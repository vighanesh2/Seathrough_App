export type JobKind = "lesson" | "repository";

export type JobStatus = "queued" | "running" | "retrying" | "succeeded" | "failed" | "cancelled";

export const TERMINAL_STATUSES: ReadonlySet<JobStatus> = new Set(["succeeded", "failed", "cancelled"]);

/** Broker queues. Kind → queue is fixed on the server; clients never name a queue or task. */
export type QueueName = "ai_generation" | "repository_analysis";

export const QUEUE_FOR_KIND: Record<JobKind, QueueName> = {
  lesson: "ai_generation",
  repository: "repository_analysis",
};

export const KINDS_FOR_QUEUE: Record<QueueName, JobKind[]> = {
  ai_generation: ["lesson"],
  repository_analysis: ["repository"],
};

/** Stages each kind may report, with the progress floor shown for that stage. */
export const STAGES: Record<JobKind, Record<string, number>> = {
  lesson: {
    validating_context: 5,
    generating_lesson: 15,
    generating_whiteboard: 60,
    saving_result: 95,
  },
  repository: {
    validating_input: 5,
    fetching_repository: 15,
    analyzing_repository: 50,
    saving_result: 95,
  },
};

/** Safe, user-facing error codes. Raw exceptions never leave the worker. */
export type JobErrorCode =
  | "invalid_input"
  | "repository_private"
  | "repository_unavailable"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "timeout"
  | "worker_lost"
  | "attempts_exhausted"
  | "internal_error";

export type JobView = {
  job_id: string;
  kind: JobKind;
  status: JobStatus;
  stage: string | null;
  progress: number;
  attempt: number;
  max_attempts: number;
  error_code: string | null;
  next_retry_at: string | null;
  cancel_requested: boolean;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
  result: unknown;
};
