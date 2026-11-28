import type { EventEnvelope } from "@skillpass/event-contracts";
import { logger } from "@skillpass/shared";
import type { Pool } from "pg";

export type EventHandler = (event: EventEnvelope) => Promise<void>;

export interface EventBus {
  publish(topic: string, event: EventEnvelope, key?: string): Promise<void>;
  subscribe(topic: string, group: string, handler: EventHandler): Promise<void>;
  close(): Promise<void>;
}

/**
 * Durable bus backed by public.event_log.
 * Outbox relays publish here; consumer groups poll with offsets.
 * Survives process restarts and large payloads (unlike LISTEN/NOTIFY).
 */
export class PostgresEventBus implements EventBus {
  private handlers = new Map<string, Array<{ group: string; handler: EventHandler }>>();
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(private pool: Pool) {}

  async publish(topic: string, event: EventEnvelope, key = event.aggregateId): Promise<void> {
    await this.pool.query(
      `INSERT INTO public.event_log (topic, partition_key, event_id, payload)
       VALUES ($1,$2,$3,$4::jsonb)
       ON CONFLICT (event_id) DO NOTHING`,
      [topic, key, event.eventId, JSON.stringify(event)],
    );
  }

  async subscribe(topic: string, group: string, handler: EventHandler): Promise<void> {
    if (!this.handlers.has(topic)) this.handlers.set(topic, []);
    this.handlers.get(topic)!.push({ group, handler });
    const timerKey = `${topic}::${group}`;
    if (this.timers.has(timerKey)) return;
    const timer = setInterval(() => void this.poll(topic, group), 500);
    this.timers.set(timerKey, timer);
    await this.pool.query(
      `INSERT INTO public.consumer_offsets (consumer_group, last_seq)
       VALUES ($1, 0) ON CONFLICT DO NOTHING`,
      [`${group}:${topic}`],
    );
  }

  private async poll(topic: string, group: string) {
    const consumerGroup = `${group}:${topic}`;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const offset = await client.query<{ last_seq: string }>(
        `SELECT last_seq FROM public.consumer_offsets WHERE consumer_group = $1 FOR UPDATE`,
        [consumerGroup],
      );
      const lastSeq = Number(offset.rows[0]?.last_seq ?? 0);
      const rows = await client.query<{ seq: string; payload: EventEnvelope }>(
        `SELECT seq, payload FROM public.event_log
         WHERE topic = $1 AND seq > $2
         ORDER BY seq ASC LIMIT 50`,
        [topic, lastSeq],
      );
      let maxSeq = lastSeq;
      for (const row of rows.rows) {
        const handlers = (this.handlers.get(topic) ?? []).filter((h) => h.group === group);
        for (const h of handlers) {
          try {
            await h.handler(row.payload);
          } catch (err) {
            logger.error("event_handler_failed", {
              topic,
              group,
              eventId: row.payload.eventId,
              err: err instanceof Error ? err.message : String(err),
            });
            await client.query("ROLLBACK");
            return;
          }
        }
        maxSeq = Number(row.seq);
      }
      if (maxSeq > lastSeq) {
        await client.query(
          `UPDATE public.consumer_offsets SET last_seq = $2, updated_at = NOW() WHERE consumer_group = $1`,
          [consumerGroup, maxSeq],
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      logger.error("event_poll_failed", {
        topic,
        group,
        err: err instanceof Error ? err.message : String(err),
      });
    } finally {
      client.release();
    }
  }

  async close() {
    for (const t of this.timers.values()) clearInterval(t);
    this.timers.clear();
  }
}

export class InMemoryEventBus implements EventBus {
  private handlers = new Map<string, EventHandler[]>();
  private log: EventEnvelope[] = [];

  get published() {
    return this.log;
  }

  async publish(topic: string, event: EventEnvelope): Promise<void> {
    this.log.push(event);
    for (const h of this.handlers.get(topic) ?? []) await h(event);
    for (const h of this.handlers.get("*") ?? []) await h(event);
  }

  async subscribe(topic: string, _group: string, handler: EventHandler): Promise<void> {
    if (!this.handlers.has(topic)) this.handlers.set(topic, []);
    this.handlers.get(topic)!.push(handler);
  }

  async close() {}
}
