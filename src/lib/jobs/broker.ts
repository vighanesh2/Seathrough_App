import { createClient } from "redis";
import type { QueueName } from "@/lib/jobs/types";

/**
 * Minimal Redis list broker. It only carries job ids: Postgres is the source of
 * truth, the outbox guarantees publication, and reconciliation recovers lost
 * messages — so the broker needs at-least-once-ish delivery, nothing more.
 * Use a dedicated Redis (noeviction, persistence on), not the lesson cache.
 */

/** `t` = publish time (ms), only used for queue-wait metrics. */
export type BrokerMessage = { v: 1; job_id: string; kind: string; t?: number };

type RedisClient = ReturnType<typeof createClient>;

export class JobBroker {
  private publisher: RedisClient;
  private consumers: RedisClient[] = [];

  constructor(
    private readonly url: string,
    private readonly namespace: string,
  ) {
    this.publisher = this.makeClient();
  }

  private makeClient(): RedisClient {
    const client = createClient({
      url: this.url,
      disableOfflineQueue: true,
      socket: {
        connectTimeout: 2_000,
        reconnectStrategy: (retries: number) => Math.min(200 * 2 ** retries, 5_000),
      },
    });
    client.on("error", (e: unknown) => {
      // Must be handled or the process crashes; the loops retry on their own.
      const msg = e instanceof Error ? e.message : String(e);
      if (!/ECONNREFUSED|Socket closed/.test(msg)) console.warn("[jobs/broker]", msg);
    });
    return client;
  }

  queueKey(queue: QueueName): string {
    return `${this.namespace}:queue:${queue}`;
  }

  async connect(): Promise<void> {
    if (!this.publisher.isOpen) await this.publisher.connect();
  }

  async publish(queue: QueueName, msg: BrokerMessage): Promise<void> {
    await this.connect();
    await this.publisher.lPush(this.queueKey(queue), JSON.stringify(msg));
  }

  /** One dedicated connection per consumer slot (BRPOP blocks its connection). */
  async consumer(): Promise<(queues: QueueName[], timeoutSeconds: number) => Promise<BrokerMessage | null>> {
    const client = this.makeClient();
    this.consumers.push(client);
    await client.connect();
    return async (queues, timeoutSeconds) => {
      const res = await client.brPop(queues.map((q) => this.queueKey(q)), timeoutSeconds);
      if (!res) return null;
      try {
        const msg = JSON.parse(res.element) as BrokerMessage;
        if (msg?.v !== 1 || typeof msg.job_id !== "string") return null;
        return msg;
      } catch {
        return null; // poison message: drop it; the job itself is recovered from Postgres
      }
    };
  }

  async depth(queue: QueueName): Promise<number> {
    await this.connect();
    return this.publisher.lLen(this.queueKey(queue));
  }

  async close(): Promise<void> {
    for (const c of [this.publisher, ...this.consumers]) {
      try {
        if (c.isOpen) await c.close();
      } catch {
        c.destroy();
      }
    }
    this.consumers = [];
  }
}
