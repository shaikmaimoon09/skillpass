import type { Pool } from "pg";
import type { EventEnvelope } from "@skillpass/event-contracts";
import { logger } from "@skillpass/shared";
import type { EventBus } from "./bus.js";

export class OutboxRelay {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private pool: Pool,
    private schema: string,
    private bus: EventBus,
    private intervalMs = 500,
  ) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const rows = await client.query<{
        id: string;
        topic: string;
        partition_key: string;
        payload: EventEnvelope;
      }>(
        `SELECT id, topic, partition_key, payload
         FROM ${this.schema}.outbox
         WHERE published_at IS NULL
         ORDER BY created_at
         FOR UPDATE SKIP LOCKED
         LIMIT 50`,
      );
      for (const row of rows.rows) {
        await this.bus.publish(row.topic, row.payload, row.partition_key);
        await client.query(`UPDATE ${this.schema}.outbox SET published_at = NOW() WHERE id = $1`, [row.id]);
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      logger.error("outbox_relay_failed", {
        schema: this.schema,
        err: err instanceof Error ? err.message : String(err),
      });
    } finally {
      client.release();
      this.running = false;
    }
  }
}
