import type { Pool } from "pg";
import { createEnvelope, EventTypes, type EventEnvelope } from "@skillpass/event-contracts";
import { claimInbox, writeOutbox } from "@skillpass/messaging";
import { createId, logger } from "@skillpass/shared";
import { withTx, getPool } from "../db.js";

const MAX_WA = Number(process.env.WHATSAPP_MAX_ATTEMPTS ?? 3);
const SIMULATOR = process.env.SIMULATOR_URL ?? "http://localhost:3007";

export async function handlePdfReady(event: EventEnvelope) {
  await withTx(async (client) => {
    const claimed = await claimInbox(client, "delivery", "delivery-service", event.eventId);
    if (!claimed) return;
    const data = event.data as { phone: string };
    const jobId = createId();
    await client.query(
      `INSERT INTO delivery.jobs (id, certificate_id, phone, status)
       VALUES ($1,$2,$3,'PENDING')`,
      [jobId, event.aggregateId, data.phone],
    );
    const requested = createEnvelope({
      eventType: EventTypes.DELIVERY_REQUESTED,
      aggregateType: "delivery_job",
      aggregateId: jobId,
      aggregateVersion: 1,
      producer: "delivery-service",
      correlationId: event.correlationId,
      causationId: event.eventId,
      actor: { type: "SYSTEM", id: "delivery-service" },
      data: { certificateId: event.aggregateId, channel: "WHATSAPP" },
    });
    await writeOutbox(client, "delivery", "delivery.events", requested, jobId);
  });
}

async function providerSend(channel: "WHATSAPP" | "SMS", phone: string, idempotencyKey: string) {
  const res = await fetch(`${SIMULATOR}/${channel.toLowerCase()}/send`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify({ phone, idempotencyKey }),
  });
  const body = (await res.json().catch(() => ({}))) as any;
  return { status: res.status, body };
}

export async function processDeliveryJobs(limit = 20) {
  const pool = getPool();
  const { rows: jobs } = await pool.query(
    `SELECT * FROM delivery.jobs WHERE status IN ('PENDING','WA_RETRY','SMS_PENDING') ORDER BY created_at LIMIT $1`,
    [limit],
  );

  for (const job of jobs) {
    try {
      if (job.status === "PENDING" || job.status === "WA_RETRY") {
        await attemptWhatsApp(pool, job);
      } else if (job.status === "SMS_PENDING") {
        await attemptSms(pool, job);
      }
    } catch (err) {
      logger.error("delivery_job_error", {
        jobId: job.id,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return jobs.length;
}

async function attemptWhatsApp(pool: Pool, job: any) {
  const attempts = await pool.query(
    `SELECT COUNT(*)::int AS c FROM delivery.attempts WHERE job_id = $1 AND channel = 'WHATSAPP'`,
    [job.id],
  );
  const count = attempts.rows[0].c as number;
  if (count >= MAX_WA) {
    await pool.query(`UPDATE delivery.jobs SET status = 'SMS_PENDING', updated_at = NOW() WHERE id = $1`, [job.id]);
    return;
  }

  const idempotencyKey = `wa:${job.id}:${count + 1}`;
  const attemptId = createId();
  await pool.query(
    `INSERT INTO delivery.attempts (id, job_id, channel, idempotency_key, status)
     VALUES ($1,$2,'WHATSAPP',$3,'SENDING')`,
    [attemptId, job.id, idempotencyKey],
  );

  let result: { status: number; body: any };
  try {
    result = await providerSend("WHATSAPP", job.phone, idempotencyKey);
  } catch {
    await pool.query(`UPDATE delivery.attempts SET status = 'TRANSIENT_FAILURE', error_code = 'NETWORK' WHERE id = $1`, [
      attemptId,
    ]);
    await pool.query(`UPDATE delivery.jobs SET status = 'WA_RETRY', updated_at = NOW() WHERE id = $1`, [job.id]);
    return;
  }

  if (result.status >= 500 || result.body?.outcome === "timeout") {
    await pool.query(`UPDATE delivery.attempts SET status = 'TRANSIENT_FAILURE', error_code = 'TIMEOUT' WHERE id = $1`, [
      attemptId,
    ]);
    await pool.query(`UPDATE delivery.jobs SET status = 'WA_RETRY', updated_at = NOW() WHERE id = $1`, [job.id]);
    return;
  }
  if (result.status >= 400 || result.body?.outcome === "permanent_failure") {
    await pool.query(`UPDATE delivery.attempts SET status = 'PERMANENT_FAILURE', error_code = 'PERM' WHERE id = $1`, [
      attemptId,
    ]);
    await pool.query(`UPDATE delivery.jobs SET status = 'SMS_PENDING', updated_at = NOW() WHERE id = $1`, [job.id]);
    return;
  }

  const providerMessageId = result.body?.messageId ?? createId();
  await pool.query(
    `UPDATE delivery.attempts SET status = 'ACCEPTED', provider_message_id = $2 WHERE id = $1`,
    [attemptId, providerMessageId],
  );
  await pool.query(`UPDATE delivery.jobs SET status = 'AWAITING_CALLBACK', updated_at = NOW() WHERE id = $1`, [job.id]);
}

async function attemptSms(pool: Pool, job: any) {
  const existingSms = await pool.query(
    `SELECT 1 FROM delivery.attempts WHERE job_id = $1 AND channel = 'SMS' LIMIT 1`,
    [job.id],
  );
  if (existingSms.rowCount) return;

  const idempotencyKey = `sms:${job.id}:1`;
  const attemptId = createId();
  await pool.query(
    `INSERT INTO delivery.attempts (id, job_id, channel, idempotency_key, status)
     VALUES ($1,$2,'SMS',$3,'SENDING')`,
    [attemptId, job.id, idempotencyKey],
  );
  const result = await providerSend("SMS", job.phone, idempotencyKey);
  const providerMessageId = result.body?.messageId ?? createId();
  await pool.query(
    `UPDATE delivery.attempts SET status = 'ACCEPTED', provider_message_id = $2 WHERE id = $1`,
    [attemptId, providerMessageId],
  );
  await pool.query(`UPDATE delivery.jobs SET status = 'AWAITING_CALLBACK', updated_at = NOW() WHERE id = $1`, [job.id]);
}

export async function handleProviderCallback(
  pool: Pool,
  input: { provider: string; messageId: string; status: string; signature?: string; payload: unknown },
) {
  return withTx(async (client) => {
    try {
      await client.query(
        `INSERT INTO delivery.callback_inbox (id, provider, provider_message_id, payload)
         VALUES ($1,$2,$3,$4::jsonb)`,
        [createId(), input.provider, input.messageId, JSON.stringify(input.payload)],
      );
    } catch (err: any) {
      if (err?.code === "23505") return { duplicate: true };
      throw err;
    }

    const attempt = await client.query(
      `SELECT a.*, j.certificate_id FROM delivery.attempts a
       JOIN delivery.jobs j ON j.id = a.job_id
       WHERE a.provider_message_id = $1 FOR UPDATE`,
      [input.messageId],
    );
    const row = attempt.rows[0];
    if (!row) return { ignored: true };

    if (input.status === "delivered") {
      await client.query(`UPDATE delivery.attempts SET status = 'DELIVERED' WHERE id = $1`, [row.id]);
      await client.query(`UPDATE delivery.jobs SET status = 'DELIVERED', updated_at = NOW() WHERE id = $1`, [row.job_id]);
      const event = createEnvelope({
        eventType: EventTypes.DELIVERY_DELIVERED,
        aggregateType: "delivery_job",
        aggregateId: row.job_id,
        aggregateVersion: 2,
        producer: "delivery-service",
        correlationId: createId(),
        actor: { type: "SYSTEM", id: "provider-callback" },
        data: { certificateId: row.certificate_id, channel: row.channel, providerMessageId: input.messageId },
      });
      await writeOutbox(client, "delivery", "delivery.events", event, row.job_id);
    } else {
      await client.query(`UPDATE delivery.attempts SET status = 'FAILED', error_code = $2 WHERE id = $1`, [
        row.id,
        input.status,
      ]);
      if (row.channel === "WHATSAPP") {
        await client.query(`UPDATE delivery.jobs SET status = 'SMS_PENDING', updated_at = NOW() WHERE id = $1`, [
          row.job_id,
        ]);
      } else {
        await client.query(`UPDATE delivery.jobs SET status = 'EXHAUSTED', updated_at = NOW() WHERE id = $1`, [row.job_id]);
      }
    }
    return { ok: true };
  });
}
