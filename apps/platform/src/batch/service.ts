import type { Pool } from "pg";
import { createEnvelope, EventTypes } from "@skillpass/event-contracts";
import { writeOutbox } from "@skillpass/messaging";
import { createId, getClock, HttpError } from "@skillpass/shared";
import { withTx } from "../db.js";
import { hasDistrictAuthority } from "../identity/service.js";
import { getActiveRule, getRuleById, qualifyCandidate } from "../rules/service.js";
import type { RuleDefinition } from "../rules/engine.js";
import { parseSpreadsheet, type RowError } from "./import.js";

const QUALITY_THRESHOLD = Number(process.env.QUALITY_BATCH_THRESHOLD ?? 50);

export type BatchState =
  | "DRAFT"
  | "SUBMITTED"
  | "DISTRICT_REVIEW"
  | "QUALITY_REVIEW"
  | "STATE_REVIEW"
  | "APPROVED"
  | "ISSUING"
  | "ISSUED"
  | "RETURNED"
  | "REJECTED";

export async function validateImport(buffer: Buffer) {
  const parsed = await parseSpreadsheet(buffer);
  return {
    valid: parsed.errors.length === 0,
    rowCount: parsed.rows.length,
    errors: parsed.errors,
    contentHash: parsed.contentHash,
  };
}

export async function createBatchFromImport(
  pool: Pool,
  input: {
    buffer: Buffer;
    centreId: string;
    districtId: string;
    courseId: string;
    courseCode: string;
    createdBy: string;
    idempotencyKey?: string;
    correlationId: string;
  },
) {
  const parsed = await parseSpreadsheet(input.buffer);
  if (parsed.errors.length) {
    throw new HttpError(400, "Import validation failed", { code: "IMPORT_INVALID", errors: parsed.errors });
  }
  if (parsed.rows.length === 0) {
    throw new HttpError(400, "Spreadsheet has no data rows", { code: "IMPORT_EMPTY" });
  }
  if (parsed.rows.length > 5000) {
    throw new HttpError(400, "Too many rows (max 5000)", { code: "IMPORT_TOO_LARGE" });
  }

  const importHash = input.idempotencyKey ?? parsed.contentHash;
  const rule = await getActiveRule(pool, input.courseId);
  const definition = rule.definition as RuleDefinition;

  return withTx(async (client) => {
    const existing = await client.query(`SELECT id FROM batch.batches WHERE centre_id = $1 AND import_hash = $2`, [
      input.centreId,
      importHash,
    ]);
    if (existing.rows[0]) {
      const { rows } = await client.query(`SELECT * FROM batch.batches WHERE id = $1`, [existing.rows[0].id]);
      return { batch: rows[0], reused: true };
    }

    const batchId = createId();
    let qualifying = 0;
    const evaluations = parsed.rows.map((row) => {
      const result = qualifyCandidate(definition, {
        attendancePercent: row.attendancePercent,
        theoryMarks: row.theoryMarks,
        practicalMarks: row.practicalMarks,
      });
      if (result.qualifies) qualifying += 1;
      return { row, result };
    });

    await client.query(
      `INSERT INTO batch.batches
       (id, centre_id, district_id, course_id, course_code, state, pinned_rule_version_id, pinned_rule_version,
        import_hash, candidate_count, qualifying_count, requires_quality, created_by)
       VALUES ($1,$2,$3,$4,$5,'DRAFT',$6,$7,$8,$9,$10,$11,$12)`,
      [
        batchId,
        input.centreId,
        input.districtId,
        input.courseId,
        input.courseCode,
        rule.id,
        rule.version,
        importHash,
        parsed.rows.length,
        qualifying,
        parsed.rows.length >= QUALITY_THRESHOLD,
        input.createdBy,
      ],
    );

    for (const { row, result } of evaluations) {
      await client.query(
        `INSERT INTO batch.batch_candidates
         (id, batch_id, row_number, candidate_id, full_name, phone, attendance_percent, theory_marks, practical_marks, qualifies, evaluation)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
        [
          createId(),
          batchId,
          row.rowNumber,
          row.candidateId,
          row.fullName,
          row.phone,
          row.attendancePercent,
          row.theoryMarks,
          row.practicalMarks,
          result.qualifies,
          JSON.stringify({
            ruleVersionId: rule.id,
            ruleVersion: rule.version,
            qualifies: result.qualifies,
            explanations: result.explanations,
            facts: {
              attendancePercent: row.attendancePercent,
              theoryMarks: row.theoryMarks,
              practicalMarks: row.practicalMarks,
            },
          }),
        ],
      );
    }

    const event = createEnvelope({
      eventType: EventTypes.BATCH_EVALUATED,
      aggregateType: "batch",
      aggregateId: batchId,
      aggregateVersion: 1,
      producer: "batch-service",
      correlationId: input.correlationId,
      actor: { type: "USER", id: input.createdBy },
      data: {
        courseId: input.courseId,
        ruleVersionId: rule.id,
        ruleVersion: rule.version,
        candidateCount: parsed.rows.length,
        qualifyingCount: qualifying,
      },
    });
    await writeOutbox(client, "batch", "batch.events", event, batchId);

    const { rows } = await client.query(`SELECT * FROM batch.batches WHERE id = $1`, [batchId]);
    return { batch: rows[0], reused: false };
  });
}

export async function submitBatch(pool: Pool, batchId: string, actorId: string, correlationId: string) {
  return withTx(async (client) => {
    const { rows } = await client.query(`SELECT * FROM batch.batches WHERE id = $1 FOR UPDATE`, [batchId]);
    const batch = rows[0];
    if (!batch) throw new HttpError(404, "Batch not found", { code: "NOT_FOUND" });
    if (!["DRAFT", "RETURNED"].includes(batch.state)) {
      throw new HttpError(409, `Cannot submit from ${batch.state}`, { code: "INVALID_STATE" });
    }

    const nextVersion = batch.version + 1;
    const due = new Date(getClock().now().getTime() + 48 * 3600_000);
    const updated = await client.query(
      `UPDATE batch.batches
       SET state = 'DISTRICT_REVIEW', version = $2, submitted_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND version = $3 AND state = ANY($4::text[])
       RETURNING *`,
      [batchId, nextVersion, batch.version, ["DRAFT", "RETURNED"]],
    );
    if (!updated.rowCount) throw new HttpError(409, "Concurrent update", { code: "CONFLICT" });

    await client.query(
      `INSERT INTO batch.assignments (id, batch_id, stage, district_id, due_at, status)
       VALUES ($1,$2,'DISTRICT_REVIEW',$3,$4,'OPEN')`,
      [createId(), batchId, batch.district_id, due],
    );

    const event = createEnvelope({
      eventType: EventTypes.BATCH_SUBMITTED,
      aggregateType: "batch",
      aggregateId: batchId,
      aggregateVersion: nextVersion,
      producer: "batch-service",
      correlationId,
      actor: { type: "USER", id: actorId },
      data: { districtId: batch.district_id, centreId: batch.centre_id, courseId: batch.course_id },
    });
    await writeOutbox(client, "batch", "batch.events", event, batchId);
    return updated.rows[0];
  });
}

export async function recordDecision(
  pool: Pool,
  input: {
    batchId: string;
    actorId: string;
    decision: "APPROVE" | "REJECT" | "RETURN";
    reason: string;
    correlationId: string;
  },
) {
  if (!input.reason?.trim()) throw new HttpError(400, "reason is required", { code: "VALIDATION" });

  return withTx(async (client) => {
    const { rows } = await client.query(`SELECT * FROM batch.batches WHERE id = $1 FOR UPDATE`, [input.batchId]);
    const batch = rows[0];
    if (!batch) throw new HttpError(404, "Batch not found", { code: "NOT_FOUND" });

    const stage = batch.state as BatchState;
    if (!["DISTRICT_REVIEW", "QUALITY_REVIEW", "STATE_REVIEW"].includes(stage)) {
      throw new HttpError(409, `No decisions in state ${stage}`, { code: "INVALID_STATE" });
    }

    const actor = await client.query(`SELECT roles FROM iam.users WHERE id = $1`, [input.actorId]);
    const roles: string[] = actor.rows[0]?.roles ?? [];

    if (stage === "DISTRICT_REVIEW") {
      const ok = await hasDistrictAuthority(pool, input.actorId, batch.district_id);
      if (!ok) throw new HttpError(403, "Not authorized for district", { code: "FORBIDDEN" });
      if (input.actorId === batch.created_by) {
        throw new HttpError(403, "Submitter cannot approve", { code: "FORBIDDEN" });
      }
    } else if (stage === "QUALITY_REVIEW") {
      if (!roles.includes("QUALITY_OFFICER") && !roles.includes("STATE_OFFICER")) {
        throw new HttpError(403, "Quality review requires quality officer", { code: "FORBIDDEN" });
      }
    } else if (stage === "STATE_REVIEW") {
      if (!roles.includes("STATE_OFFICER")) {
        throw new HttpError(403, "Final approval requires state officer", { code: "FORBIDDEN" });
      }
    }

    try {
      await client.query(
        `INSERT INTO batch.approvals (id, batch_id, stage, actor_id, decision, reason)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [createId(), input.batchId, stage, input.actorId, input.decision, input.reason],
      );
    } catch (err: any) {
      if (err?.code === "23505") {
        throw new HttpError(409, "Duplicate decision by same officer", { code: "DUPLICATE_APPROVAL" });
      }
      throw err;
    }

    const approvalEvent = createEnvelope({
      eventType: EventTypes.BATCH_APPROVAL_RECORDED,
      aggregateType: "batch",
      aggregateId: input.batchId,
      aggregateVersion: batch.version,
      producer: "batch-service",
      correlationId: input.correlationId,
      actor: { type: "USER", id: input.actorId },
      data: { stage, decision: input.decision, reason: input.reason },
    });
    await writeOutbox(client, "batch", "batch.events", approvalEvent, input.batchId);

    if (input.decision === "REJECT" || input.decision === "RETURN") {
      const nextState = input.decision === "REJECT" ? "REJECTED" : "RETURNED";
      const updated = await client.query(
        `UPDATE batch.batches SET state = $2, version = version + 1, updated_at = NOW()
         WHERE id = $1 AND version = $3 AND state = $4 RETURNING *`,
        [input.batchId, nextState, batch.version, stage],
      );
      if (!updated.rowCount) throw new HttpError(409, "Concurrent update", { code: "CONFLICT" });
      const ev = createEnvelope({
        eventType: input.decision === "REJECT" ? EventTypes.BATCH_REJECTED : EventTypes.BATCH_RETURNED,
        aggregateType: "batch",
        aggregateId: input.batchId,
        aggregateVersion: batch.version + 1,
        producer: "batch-service",
        correlationId: input.correlationId,
        actor: { type: "USER", id: input.actorId },
        data: { reason: input.reason, fromStage: stage },
      });
      await writeOutbox(client, "batch", "batch.events", ev, input.batchId);
      return updated.rows[0];
    }

    // APPROVE path
    if (stage === "DISTRICT_REVIEW") {
      const votes = await client.query(
        `SELECT COUNT(*)::int AS c FROM batch.approvals
         WHERE batch_id = $1 AND stage = 'DISTRICT_REVIEW' AND decision = 'APPROVE'`,
        [input.batchId],
      );
      if (votes.rows[0].c < 2) {
        return batch;
      }
      const nextState = batch.requires_quality ? "QUALITY_REVIEW" : "STATE_REVIEW";
      const updated = await client.query(
        `UPDATE batch.batches SET state = $2, version = version + 1, updated_at = NOW()
         WHERE id = $1 AND version = $3 AND state = 'DISTRICT_REVIEW' RETURNING *`,
        [input.batchId, nextState, batch.version],
      );
      if (!updated.rowCount) {
        // Losing concurrent transaction — reload
        const reload = await client.query(`SELECT * FROM batch.batches WHERE id = $1`, [input.batchId]);
        return reload.rows[0];
      }
      await client.query(
        `INSERT INTO batch.assignments (id, batch_id, stage, district_id, due_at, status)
         VALUES ($1,$2,$3,$4,$5,'OPEN')`,
        [createId(), input.batchId, nextState, batch.district_id, new Date(getClock().now().getTime() + 48 * 3600_000)],
      );
      return updated.rows[0];
    }

    if (stage === "QUALITY_REVIEW") {
      const updated = await client.query(
        `UPDATE batch.batches SET state = 'STATE_REVIEW', version = version + 1, updated_at = NOW()
         WHERE id = $1 AND version = $2 AND state = 'QUALITY_REVIEW' RETURNING *`,
        [input.batchId, batch.version],
      );
      if (!updated.rowCount) throw new HttpError(409, "Concurrent update", { code: "CONFLICT" });
      return updated.rows[0];
    }

    // STATE_REVIEW final approval
    const updated = await client.query(
      `UPDATE batch.batches
       SET state = 'APPROVED', version = version + 1, approved_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND version = $2 AND state = 'STATE_REVIEW' RETURNING *`,
      [input.batchId, batch.version],
    );
    if (!updated.rowCount) throw new HttpError(409, "Concurrent update", { code: "CONFLICT" });

    const candidates = await client.query(
      `SELECT * FROM batch.batch_candidates WHERE batch_id = $1 AND qualifies = TRUE`,
      [input.batchId],
    );
    const finalEvent = createEnvelope({
      eventType: EventTypes.BATCH_FINAL_APPROVED,
      aggregateType: "batch",
      aggregateId: input.batchId,
      aggregateVersion: batch.version + 1,
      producer: "batch-service",
      correlationId: input.correlationId,
      actor: { type: "USER", id: input.actorId },
      data: {
        courseId: batch.course_id,
        courseCode: batch.course_code,
        centreId: batch.centre_id,
        qualifyingCandidates: candidates.rows.map((c) => ({
          batchCandidateId: c.id,
          candidateId: c.candidate_id,
          fullName: c.full_name,
          phone: c.phone,
        })),
      },
    });
    await writeOutbox(client, "batch", "batch.events", finalEvent, input.batchId);
    return updated.rows[0];
  });
}

export async function getBatch(pool: Pool, id: string) {
  const { rows } = await pool.query(`SELECT * FROM batch.batches WHERE id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, "Batch not found", { code: "NOT_FOUND" });
  const candidates = await pool.query(
    `SELECT id, row_number, candidate_id, full_name, attendance_percent, theory_marks, practical_marks, qualifies, evaluation, override_reason
     FROM batch.batch_candidates WHERE batch_id = $1 ORDER BY row_number`,
    [id],
  );
  const approvals = await pool.query(
    `SELECT stage, actor_id, decision, reason, created_at FROM batch.approvals WHERE batch_id = $1 ORDER BY created_at`,
    [id],
  );
  return { ...rows[0], candidates: candidates.rows, approvals: approvals.rows };
}

export async function listWorkQueue(pool: Pool, user: { sub: string; roles: string[]; districtId?: string }) {
  let sql = `SELECT b.*,
                    EXISTS (
                      SELECT 1
                      FROM batch.approvals a
                      WHERE a.batch_id = b.id
                        AND a.stage = b.state
                        AND a.actor_id = $2
                    ) AS current_user_decided
             FROM batch.batches b
             WHERE b.state = ANY($1::text[])`;
  const params: unknown[] = [["DISTRICT_REVIEW", "QUALITY_REVIEW", "STATE_REVIEW"], user.sub];
  if (user.roles.includes("DISTRICT_OFFICER") && user.districtId) {
    sql += ` AND b.district_id = $3 AND b.state = 'DISTRICT_REVIEW'`;
    params.push(user.districtId);
  } else if (user.roles.includes("QUALITY_OFFICER")) {
    sql += ` AND b.state = 'QUALITY_REVIEW'`;
  } else if (user.roles.includes("STATE_OFFICER")) {
    sql += ` AND b.state = 'STATE_REVIEW'`;
  }
  sql += ` ORDER BY b.submitted_at NULLS LAST, b.created_at`;
  const { rows } = await pool.query(sql, params);
  return rows;
}

export async function escalateOverdue(pool: Pool) {
  const now = getClock().now();
  return withTx(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM batch.assignments
       WHERE status = 'OPEN' AND due_at < $1
       FOR UPDATE SKIP LOCKED`,
      [now],
    );
    const results = [];
    for (const a of rows) {
      const level = a.escalation_level + 1;
      const inserted = await client.query(
        `INSERT INTO batch.escalations (assignment_id, escalation_level)
         VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING assignment_id`,
        [a.id, level],
      );
      if (!inserted.rowCount) continue;
      await client.query(`UPDATE batch.assignments SET escalation_level = $2 WHERE id = $1`, [a.id, level]);
      const event = createEnvelope({
        eventType: EventTypes.BATCH_SLA_BREACHED,
        aggregateType: "batch",
        aggregateId: a.batch_id,
        aggregateVersion: level,
        producer: "batch-service",
        correlationId: createId(),
        actor: { type: "SYSTEM", id: "sla-worker" },
        data: { assignmentId: a.id, escalationLevel: level, stage: a.stage },
      });
      await writeOutbox(client, "batch", "batch.events", event, a.batch_id);
      results.push({ assignmentId: a.id, level });
    }
    return results;
  });
}

export type { RowError };
