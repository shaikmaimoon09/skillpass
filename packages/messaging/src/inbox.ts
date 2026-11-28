import type { PoolClient } from "pg";

/** Returns true if newly claimed; false if duplicate */
export async function claimInbox(client: PoolClient, schema: string, consumer: string, eventId: string) {
  const result = await client.query(
    `INSERT INTO ${schema}.inbox (consumer, event_id, processed_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (consumer, event_id) DO NOTHING
     RETURNING event_id`,
    [consumer, eventId],
  );
  return (result.rowCount ?? 0) > 0;
}
