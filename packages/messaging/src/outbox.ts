import type { EventEnvelope } from "@skillpass/event-contracts";
import type { PoolClient } from "pg";

export async function writeOutbox(
  client: PoolClient,
  schema: string,
  topic: string,
  event: EventEnvelope,
  partitionKey: string,
) {
  await client.query(
    `INSERT INTO ${schema}.outbox (id, topic, partition_key, payload, created_at)
     VALUES ($1, $2, $3, $4::jsonb, NOW())`,
    [event.eventId, topic, partitionKey, JSON.stringify(event)],
  );
}
