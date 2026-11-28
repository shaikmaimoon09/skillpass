import { createHmac, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";
import { createEnvelope, EventTypes, type EventEnvelope } from "@skillpass/event-contracts";
import { claimInbox, writeOutbox } from "@skillpass/messaging";
import { createId, HttpError, MemoryRateLimiter } from "@skillpass/shared";
import { withTx, getPool } from "../db.js";

const rateLimiter = new MemoryRateLimiter();

export async function applyCertificateEvent(event: EventEnvelope) {
  await withTx(async (client) => {
    const claimed = await claimInbox(client, "verify", "verification-projection", event.eventId);
    if (!claimed) return;

    const data = event.data as any;

    if (event.eventType === EventTypes.CERTIFICATE_ISSUED) {
      const existing = await client.query(
        `SELECT aggregate_version FROM verify.certificate_projection WHERE certificate_id = $1`,
        [event.aggregateId],
      );
      if (existing.rows[0] && existing.rows[0].aggregate_version >= event.aggregateVersion) return;

      await client.query(
        `INSERT INTO verify.certificate_projection
         (certificate_id, certificate_number, opaque_reference, candidate_display_name, course_code, issue_date, issuer, status, aggregate_version, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6::date,$7,$8,$9,NOW())
         ON CONFLICT (certificate_id) DO UPDATE SET
           candidate_display_name = EXCLUDED.candidate_display_name,
           status = EXCLUDED.status,
           issue_date = EXCLUDED.issue_date,
           aggregate_version = EXCLUDED.aggregate_version,
           updated_at = NOW()
         WHERE verify.certificate_projection.aggregate_version < EXCLUDED.aggregate_version`,
        [
          event.aggregateId,
          data.certificateNumber,
          data.opaqueReference,
          data.candidateDisplayName,
          data.courseCode,
          data.issueDate,
          data.issuer,
          data.status ?? "VALID",
          event.aggregateVersion,
        ],
      );
      return;
    }

    if (event.eventType === EventTypes.CERTIFICATE_CANCELLED) {
      await client.query(
        `UPDATE verify.certificate_projection
         SET status = 'CANCELLED', aggregate_version = $2, updated_at = NOW()
         WHERE certificate_id = $1 AND aggregate_version < $2`,
        [event.aggregateId, event.aggregateVersion],
      );
      await enqueueWebhooks(client, event, data);
      return;
    }

    if (event.eventType === EventTypes.CERTIFICATE_REPLACED) {
      await client.query(
        `UPDATE verify.certificate_projection
         SET status = 'REPLACED', replaced_by_opaque_reference = $2, aggregate_version = $3, updated_at = NOW()
         WHERE certificate_id = $1 AND aggregate_version < $3`,
        [event.aggregateId, data.newOpaqueReference, event.aggregateVersion],
      );
      await client.query(
        `INSERT INTO verify.certificate_projection
         (certificate_id, certificate_number, opaque_reference, candidate_display_name, course_code, issue_date, issuer, status, aggregate_version, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6::date,$7,'VALID',1,NOW())
         ON CONFLICT (certificate_id) DO NOTHING`,
        [
          data.newCertificateId,
          data.newCertificateNumber,
          data.newOpaqueReference,
          data.candidateDisplayName,
          data.courseCode,
          data.issueDate,
          data.issuer,
        ],
      );
      await enqueueWebhooks(client, event, data);
    }
  });
}

async function enqueueWebhooks(client: import("pg").PoolClient, event: EventEnvelope, data: any) {
  const lookups = await client.query(
    `SELECT DISTINCT partner_id FROM verify.partner_lookups WHERE certificate_id = $1`,
    [event.aggregateId],
  );
  for (const row of lookups.rows) {
    const subs = await client.query(
      `SELECT * FROM verify.webhook_subscriptions WHERE partner_id = $1 AND active = TRUE`,
      [row.partner_id],
    );
    for (const sub of subs.rows) {
      const payload = {
        eventId: event.eventId,
        eventType: event.eventType,
        occurredAt: event.occurredAt,
        certificate: {
          opaqueReference: data.opaqueReference ?? data.oldOpaqueReference,
          certificateNumber: data.certificateNumber ?? data.oldCertificateNumber,
          status: data.status,
          replacedBy: data.newOpaqueReference,
        },
      };
      await client.query(
        `INSERT INTO verify.webhook_jobs (id, partner_id, event_id, subscription_id, payload, status)
         VALUES ($1,$2,$3,$4,$5::jsonb,'PENDING')
         ON CONFLICT (partner_id, event_id) DO NOTHING`,
        [createId(), row.partner_id, event.eventId, sub.id, JSON.stringify(payload)],
      );
    }
  }
}

export async function verifyOpaque(pool: Pool, opaqueReference: string) {
  const { rows } = await pool.query(
    `SELECT certificate_number, opaque_reference, candidate_display_name, course_code, issue_date, issuer, status, replaced_by_opaque_reference
     FROM verify.certificate_projection WHERE opaque_reference = $1`,
    [opaqueReference],
  );
  if (!rows[0]) {
    return { status: "NOT_FOUND" as const };
  }
  const r = rows[0];
  return {
    status: r.status as string,
    certificateNumber: r.certificate_number,
    candidateDisplayName: r.candidate_display_name,
    course: r.course_code,
    issueDate: r.issue_date,
    issuer: r.issuer,
    replacedBy: r.replaced_by_opaque_reference,
  };
}

export async function bulkVerify(
  pool: Pool,
  partner: { partner_id: string; rate_per_minute: number; rate_per_day: number },
  references: string[],
) {
  if (!Array.isArray(references) || references.length === 0) {
    throw new HttpError(400, "references required", { code: "VALIDATION" });
  }
  if (references.length > 1000) {
    throw new HttpError(400, "Maximum 1000 references", { code: "BULK_LIMIT" });
  }

  const minute = await rateLimiter.take(`partner:${partner.partner_id}:m`, partner.rate_per_minute, 60_000);
  if (!minute.allowed) throw new HttpError(429, "Rate limit exceeded", { code: "RATE_LIMIT" });

  const results = [];
  for (const ref of references) {
    const result = await verifyOpaque(pool, ref);
    results.push({ reference: ref, ...result });
    if (result.status !== "NOT_FOUND") {
      const cert = await pool.query(
        `SELECT certificate_id FROM verify.certificate_projection WHERE opaque_reference = $1`,
        [ref],
      );
      if (cert.rows[0]) {
        await pool.query(
          `INSERT INTO verify.partner_lookups (id, partner_id, certificate_id, opaque_reference)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (partner_id, certificate_id) DO UPDATE SET checked_at = NOW()`,
          [createId(), partner.partner_id, cert.rows[0].certificate_id, ref],
        );
      }
    }
  }
  return results;
}

export function signWebhookBody(secret: string, timestamp: string, rawBody: string) {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

export function verifyWebhookSignature(secret: string, timestamp: string, rawBody: string, signature: string) {
  const expected = signWebhookBody(secret, timestamp, rawBody);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function processWebhookJobs() {
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT j.*, s.url, s.secret_encrypted
     FROM verify.webhook_jobs j
     JOIN verify.webhook_subscriptions s ON s.id = j.subscription_id
     WHERE j.status IN ('PENDING','FAILED') AND j.next_attempt_at <= NOW()
     ORDER BY j.created_at
     LIMIT 20`,
  );

  for (const job of rows) {
    const rawBody = JSON.stringify(job.payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = signWebhookBody(job.secret_encrypted, timestamp, rawBody);
    try {
      const res = await fetch(job.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-skillpass-timestamp": timestamp,
          "x-skillpass-event-id": String(job.payload.eventId ?? job.event_id),
          "x-skillpass-signature": signature,
          "x-skillpass-signature-version": "v1",
        },
        body: rawBody,
      });
      if (res.ok) {
        await pool.query(`UPDATE verify.webhook_jobs SET status = 'DELIVERED', attempts = attempts + 1 WHERE id = $1`, [
          job.id,
        ]);
      } else {
        const retryAfter = Number(res.headers.get("retry-after") ?? 0);
        const delay = Math.max(retryAfter * 1000, Math.min(3600_000, 2 ** job.attempts * 1000));
        await pool.query(
          `UPDATE verify.webhook_jobs
           SET status = 'FAILED', attempts = attempts + 1, next_attempt_at = NOW() + ($2 || ' milliseconds')::interval, last_error = $3
           WHERE id = $1`,
          [job.id, String(delay), `HTTP ${res.status}`],
        );
      }
    } catch (err) {
      await pool.query(
        `UPDATE verify.webhook_jobs
         SET status = 'FAILED', attempts = attempts + 1, next_attempt_at = NOW() + INTERVAL '30 seconds', last_error = $2
         WHERE id = $1`,
        [job.id, err instanceof Error ? err.message : String(err)],
      );
    }
  }
  return rows.length;
}

export async function rebuildProjectionFromEvents(events: EventEnvelope[]) {
  const pool = getPool();
  await pool.query(`TRUNCATE verify.certificate_projection`);
  for (const event of events.sort((a, b) => a.aggregateVersion - b.aggregateVersion || a.occurredAt.localeCompare(b.occurredAt))) {
    // Bypass inbox for rebuild by clearing inbox for projection consumer then applying
    await pool.query(`DELETE FROM verify.inbox WHERE consumer = 'verification-projection' AND event_id = $1`, [
      event.eventId,
    ]);
    await applyCertificateEvent(event);
  }
}

export async function createWebhookSubscription(
  pool: Pool,
  partnerId: string,
  url: string,
  secret: string,
) {
  const id = createId();
  await pool.query(
    `INSERT INTO verify.webhook_subscriptions (id, partner_id, url, secret_hash, secret_encrypted)
     VALUES ($1,$2,$3,$4,$5)`,
    [id, partnerId, url, createId(), secret],
  );
  return { id, secret };
}
