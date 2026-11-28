import type { Pool } from "pg";
import { createEnvelope, EventTypes, type EventEnvelope } from "@skillpass/event-contracts";
import { claimInbox, writeOutbox } from "@skillpass/messaging";
import { createId, generateCertificateNumber, HttpError, logger } from "@skillpass/shared";
import { withTx, getPool } from "../db.js";
import { renderCertificatePdf } from "./pdf.js";

export async function handleFinalApproved(event: EventEnvelope) {
  const pool = getPool();
  await withTx(async (client) => {
    const claimed = await claimInbox(client, "cert", "certificate-issuer", event.eventId);
    if (!claimed) return;

    const data = event.data as {
      courseId: string;
      courseCode: string;
      qualifyingCandidates: Array<{
        batchCandidateId: string;
        candidateId: string;
        fullName: string;
        phone: string;
      }>;
    };

    for (const c of data.qualifyingCandidates) {
      await client.query(
        `INSERT INTO cert.issuance_jobs (id, batch_id, batch_candidate_id, status)
         VALUES ($1,$2,$3,'PENDING')
         ON CONFLICT (batch_id, batch_candidate_id) DO NOTHING`,
        [createId(), event.aggregateId, c.batchCandidateId],
      );
    }

    const requested = createEnvelope({
      eventType: EventTypes.CERTIFICATE_ISSUE_REQUESTED,
      aggregateType: "batch",
      aggregateId: event.aggregateId,
      aggregateVersion: event.aggregateVersion,
      producer: "certificate-service",
      correlationId: event.correlationId,
      causationId: event.eventId,
      actor: event.actor,
      data: { jobCount: data.qualifyingCandidates.length },
    });
    await writeOutbox(client, "cert", "certificate.events", requested, event.aggregateId);
  });

  // Persist candidate snapshot for workers
  const data = event.data as any;
  for (const c of data.qualifyingCandidates ?? []) {
    await pool.query(
      `UPDATE cert.issuance_jobs SET last_error = NULL WHERE batch_id = $1 AND batch_candidate_id = $2`,
      [event.aggregateId, c.batchCandidateId],
    );
    // stash payload in a side table via job row comment field isn't available — store in last_error json? Better: certificate draft
    await ensureCertificateDraft(pool, {
      batchId: event.aggregateId,
      batchCandidateId: c.batchCandidateId,
      candidateId: c.candidateId,
      fullName: c.fullName,
      phone: c.phone,
      courseId: data.courseId,
      courseCode: data.courseCode,
      correlationId: event.correlationId,
    });
  }
}

async function ensureCertificateDraft(
  pool: Pool,
  input: {
    batchId: string;
    batchCandidateId: string;
    candidateId: string;
    fullName: string;
    phone: string;
    courseId: string;
    courseCode: string;
    correlationId: string;
  },
) {
  await withTx(async (client) => {
    const existing = await client.query(
      `SELECT id FROM cert.certificates WHERE batch_id = $1 AND batch_candidate_id = $2`,
      [input.batchId, input.batchCandidateId],
    );
    if (existing.rowCount) return;

    const certId = createId();
    const number = generateCertificateNumber();
    const opaque = createId().replace(/-/g, "");
    try {
      await client.query(
        `INSERT INTO cert.certificates
         (id, certificate_number, opaque_reference, batch_id, batch_candidate_id, candidate_id, course_id, course_code,
          candidate_name, phone, status, issuer)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'PENDING','Navodaya Skills Mission')`,
        [
          certId,
          number,
          opaque,
          input.batchId,
          input.batchCandidateId,
          input.candidateId,
          input.courseId,
          input.courseCode,
          input.fullName,
          input.phone,
        ],
      );
    } catch (err: any) {
      if (err?.code === "23505") return;
      throw err;
    }
    await client.query(`UPDATE cert.issuance_jobs SET certificate_id = $3 WHERE batch_id = $1 AND batch_candidate_id = $2`, [
      input.batchId,
      input.batchCandidateId,
      certId,
    ]);
  });
}

export async function processIssuanceJobs(workerId = createId(), limit = 10) {
  const pool = getPool();
  const claimed = await withTx(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM cert.issuance_jobs
       WHERE status IN ('PENDING','FAILED')
          OR (status = 'CLAIMED' AND (lease_until IS NULL OR lease_until < NOW()))
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT $1`,
      [limit],
    );
    const leaseUntil = new Date(Date.now() + 60_000);
    for (const job of rows) {
      await client.query(
        `UPDATE cert.issuance_jobs
         SET status = 'CLAIMED', worker_id = $2, lease_until = $3, attempts = attempts + 1, updated_at = NOW()
         WHERE id = $1`,
        [job.id, workerId, leaseUntil],
      );
    }
    return rows;
  });

  for (const job of claimed) {
    try {
      await completeJob(pool, job);
    } catch (err) {
      logger.error("issuance_job_failed", {
        jobId: job.id,
        err: err instanceof Error ? err.message : String(err),
      });
      await pool.query(
        `UPDATE cert.issuance_jobs SET status = 'FAILED', last_error = $2, updated_at = NOW() WHERE id = $1`,
        [job.id, err instanceof Error ? err.message : String(err)],
      );
    }
  }
  return claimed.length;
}

async function completeJob(pool: Pool, job: any) {
  await withTx(async (client) => {
    let certId = job.certificate_id as string | null;
    if (!certId) {
      const found = await client.query(
        `SELECT id FROM cert.certificates WHERE batch_id = $1 AND batch_candidate_id = $2`,
        [job.batch_id, job.batch_candidate_id],
      );
      certId = found.rows[0]?.id;
      if (!certId) throw new Error("certificate draft missing");
    }

    const { rows } = await client.query(`SELECT * FROM cert.certificates WHERE id = $1 FOR UPDATE`, [certId]);
    const cert = rows[0];
    if (!cert) throw new Error("certificate missing");

    const objectKey = `${cert.id}/v${cert.aggregate_version}.pdf`;
    const base = process.env.PUBLIC_BASE_URL ?? "http://localhost:8080";
    const verifyUrl = `${base}/verify/${cert.opaque_reference}`;
    const issueDate = new Date().toISOString().slice(0, 10);

    // Render outside long locks ideally; for demo we do it here then update
    await renderCertificatePdf({
      certificateNumber: cert.certificate_number,
      candidateName: cert.candidate_name,
      courseCode: cert.course_code,
      issueDate,
      issuer: cert.issuer,
      verifyUrl,
      objectKey,
    });

    if (cert.status === "PENDING") {
      await client.query(
        `UPDATE cert.certificates
         SET status = 'VALID', issue_date = $2::date, object_key = $3, updated_at = NOW()
         WHERE id = $1`,
        [cert.id, issueDate, objectKey],
      );
      await client.query(
        `INSERT INTO cert.status_history (id, certificate_id, from_status, to_status, reason, actor_id)
         VALUES ($1,$2,'PENDING','VALID','issued',NULL)`,
        [createId(), cert.id],
      );

      const issued = createEnvelope({
        eventType: EventTypes.CERTIFICATE_ISSUED,
        aggregateType: "certificate",
        aggregateId: cert.id,
        aggregateVersion: cert.aggregate_version,
        producer: "certificate-service",
        correlationId: createId(),
        actor: { type: "SYSTEM", id: "certificate-worker" },
        data: {
          certificateNumber: cert.certificate_number,
          opaqueReference: cert.opaque_reference,
          candidateDisplayName: cert.candidate_name,
          courseCode: cert.course_code,
          issueDate,
          issuer: cert.issuer,
          status: "VALID",
          phone: cert.phone,
          batchId: cert.batch_id,
        },
      });
      await writeOutbox(client, "cert", "certificate.events", issued, cert.id);
    }

    const pdfReady = createEnvelope({
      eventType: EventTypes.CERTIFICATE_PDF_READY,
      aggregateType: "certificate",
      aggregateId: cert.id,
      aggregateVersion: cert.aggregate_version,
      producer: "certificate-service",
      correlationId: createId(),
      actor: { type: "SYSTEM", id: "certificate-worker" },
      data: {
        objectKey,
        phone: cert.phone,
        certificateNumber: cert.certificate_number,
        opaqueReference: cert.opaque_reference,
      },
    });
    await writeOutbox(client, "cert", "certificate.events", pdfReady, cert.id);

    await client.query(
      `UPDATE cert.issuance_jobs SET status = 'DONE', certificate_id = $2, lease_until = NULL, updated_at = NOW() WHERE id = $1`,
      [job.id, cert.id],
    );
  });
}

export async function cancelCertificate(
  pool: Pool,
  certificateId: string,
  actorId: string,
  reason: string,
  correlationId: string,
) {
  if (!reason?.trim()) throw new HttpError(400, "reason required", { code: "VALIDATION" });
  return withTx(async (client) => {
    const { rows } = await client.query(`SELECT * FROM cert.certificates WHERE id = $1 FOR UPDATE`, [certificateId]);
    const cert = rows[0];
    if (!cert) throw new HttpError(404, "Certificate not found", { code: "NOT_FOUND" });
    if (cert.status !== "VALID") throw new HttpError(409, "Only VALID certificates can be cancelled", { code: "INVALID_STATE" });

    const nextVersion = cert.aggregate_version + 1;
    await client.query(
      `UPDATE cert.certificates
       SET status = 'CANCELLED', cancel_reason = $2, aggregate_version = $3, updated_at = NOW()
       WHERE id = $1`,
      [certificateId, reason, nextVersion],
    );
    await client.query(
      `INSERT INTO cert.status_history (id, certificate_id, from_status, to_status, reason, actor_id)
       VALUES ($1,$2,'VALID','CANCELLED',$3,$4)`,
      [createId(), certificateId, reason, actorId],
    );
    const event = createEnvelope({
      eventType: EventTypes.CERTIFICATE_CANCELLED,
      aggregateType: "certificate",
      aggregateId: certificateId,
      aggregateVersion: nextVersion,
      producer: "certificate-service",
      correlationId,
      actor: { type: "USER", id: actorId },
      data: {
        certificateNumber: cert.certificate_number,
        opaqueReference: cert.opaque_reference,
        candidateDisplayName: cert.candidate_name,
        courseCode: cert.course_code,
        issueDate: cert.issue_date,
        issuer: cert.issuer,
        status: "CANCELLED",
        reason,
      },
    });
    await writeOutbox(client, "cert", "certificate.events", event, certificateId);
    return { id: certificateId, status: "CANCELLED" };
  });
}

export async function approveCorrection(
  pool: Pool,
  requestId: string,
  actorId: string,
  reason: string,
  correlationId: string,
) {
  return withTx(async (client) => {
    const { rows } = await client.query(`SELECT * FROM cert.correction_requests WHERE id = $1 FOR UPDATE`, [requestId]);
    const req = rows[0];
    if (!req) throw new HttpError(404, "Correction request not found", { code: "NOT_FOUND" });
    if (req.status !== "PENDING") throw new HttpError(409, "Already decided", { code: "INVALID_STATE" });

    const { rows: certRows } = await client.query(`SELECT * FROM cert.certificates WHERE id = $1 FOR UPDATE`, [
      req.certificate_id,
    ]);
    const oldCert = certRows[0];
    if (!oldCert || oldCert.status !== "VALID") {
      throw new HttpError(409, "Source certificate not VALID", { code: "INVALID_STATE" });
    }

    const newId = createId();
    const number = generateCertificateNumber();
    const opaque = createId().replace(/-/g, "");
    const nextOldVersion = oldCert.aggregate_version + 1;

    await client.query(
      `UPDATE cert.certificates
       SET status = 'REPLACED', replaced_by_certificate_id = $2, aggregate_version = $3, updated_at = NOW()
       WHERE id = $1`,
      [oldCert.id, newId, nextOldVersion],
    );

    await client.query(
      `INSERT INTO cert.certificates
       (id, certificate_number, opaque_reference, batch_id, batch_candidate_id, candidate_id, course_id, course_code,
        candidate_name, phone, status, issue_date, issuer, replaces_certificate_id, aggregate_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'VALID',CURRENT_DATE,'Navodaya Skills Mission',$11,1)`,
      [
        newId,
        number,
        opaque,
        oldCert.batch_id,
        createId(), // new idempotency for replacement
        oldCert.candidate_id,
        oldCert.course_id,
        oldCert.course_code,
        req.requested_name,
        oldCert.phone,
        oldCert.id,
      ],
    );

    // Unique (batch_id, batch_candidate_id) — use synthetic candidate row id
    // Actually we used createId() for batch_candidate_id which is fine for replacements

    await client.query(
      `UPDATE cert.correction_requests
       SET status = 'APPROVED', decided_by = $2, decision_reason = $3, decided_at = NOW()
       WHERE id = $1`,
      [requestId, actorId, reason],
    );

    const replaced = createEnvelope({
      eventType: EventTypes.CERTIFICATE_REPLACED,
      aggregateType: "certificate",
      aggregateId: oldCert.id,
      aggregateVersion: nextOldVersion,
      producer: "certificate-service",
      correlationId,
      actor: { type: "USER", id: actorId },
      data: {
        oldCertificateId: oldCert.id,
        oldOpaqueReference: oldCert.opaque_reference,
        oldCertificateNumber: oldCert.certificate_number,
        newCertificateId: newId,
        newOpaqueReference: opaque,
        newCertificateNumber: number,
        candidateDisplayName: req.requested_name,
        courseCode: oldCert.course_code,
        issueDate: new Date().toISOString().slice(0, 10),
        issuer: oldCert.issuer,
        status: "REPLACED",
        replacementStatus: "VALID",
      },
    });
    await writeOutbox(client, "cert", "certificate.events", replaced, oldCert.id);

    const issued = createEnvelope({
      eventType: EventTypes.CERTIFICATE_ISSUED,
      aggregateType: "certificate",
      aggregateId: newId,
      aggregateVersion: 1,
      producer: "certificate-service",
      correlationId,
      causationId: replaced.eventId,
      actor: { type: "USER", id: actorId },
      data: {
        certificateNumber: number,
        opaqueReference: opaque,
        candidateDisplayName: req.requested_name,
        courseCode: oldCert.course_code,
        issueDate: new Date().toISOString().slice(0, 10),
        issuer: oldCert.issuer,
        status: "VALID",
        phone: oldCert.phone,
        batchId: oldCert.batch_id,
        replacesCertificateId: oldCert.id,
      },
    });
    await writeOutbox(client, "cert", "certificate.events", issued, newId);

    return { oldCertificateId: oldCert.id, newCertificateId: newId, opaqueReference: opaque };
  });
}

export async function createCorrectionRequest(
  pool: Pool,
  input: { certificateId: string; requestedName: string; reason: string },
) {
  const id = createId();
  await pool.query(
    `INSERT INTO cert.correction_requests (id, certificate_id, requested_name, reason, status)
     VALUES ($1,$2,$3,$4,'PENDING')`,
    [id, input.certificateId, input.requestedName, input.reason],
  );
  return { id };
}
