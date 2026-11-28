import { describe, expect, it, beforeAll } from "vitest";
import { getPool } from "../db.js";
import { createBatchFromImport, listWorkQueue, recordDecision, submitBatch } from "../batch/service.js";
import { seedIdentity } from "../identity/service.js";
import { seedRules } from "../rules/service.js";
import ExcelJS from "exceljs";
import { createId } from "@skillpass/shared";

async function sampleXlsx() {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Batch");
  sheet.addRow(["candidateId", "fullName", "phone", "attendancePercent", "theoryMarks", "practicalMarks"]);
  sheet.addRow(["C100", "Test Candidate", "9999999999", 95, 80, 80]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("concurrent district approvals", () => {
  const pool = getPool();
  let courseId = "";

  beforeAll(async () => {
    await seedIdentity(pool);
    const seeded = await seedRules(pool);
    courseId = seeded.courseId;
  }, 60_000);

  it("records two distinct votes and transitions once", async () => {
    const buffer = await sampleXlsx();
    const created = await createBatchFromImport(pool, {
      buffer,
      centreId: "22222222-2222-2222-2222-222222222221",
      districtId: "11111111-1111-1111-1111-111111111111",
      courseId,
      courseCode: "ELC-101",
      createdBy: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1",
      idempotencyKey: createId(),
      correlationId: createId(),
    });
    await submitBatch(pool, created.batch.id, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1", createId());

    const d1 = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2";
    const d2 = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3";

    await recordDecision(pool, {
      batchId: created.batch.id,
      actorId: d1,
      decision: "APPROVE",
      reason: "ok",
      correlationId: createId(),
    });

    const d1Queue = await listWorkQueue(pool, {
      sub: d1,
      roles: ["DISTRICT_OFFICER"],
      districtId: "11111111-1111-1111-1111-111111111111",
    });
    const d2Queue = await listWorkQueue(pool, {
      sub: d2,
      roles: ["DISTRICT_OFFICER"],
      districtId: "11111111-1111-1111-1111-111111111111",
    });
    expect(d1Queue.find((item) => item.id === created.batch.id)?.current_user_decided).toBe(true);
    expect(d2Queue.find((item) => item.id === created.batch.id)?.current_user_decided).toBe(false);

    await expect(
      recordDecision(pool, {
        batchId: created.batch.id,
        actorId: d1,
        decision: "APPROVE",
        reason: "again",
        correlationId: createId(),
      }),
    ).rejects.toMatchObject({ code: "DUPLICATE_APPROVAL" });

    const results = await Promise.all([
      recordDecision(pool, {
        batchId: created.batch.id,
        actorId: d2,
        decision: "APPROVE",
        reason: "ok",
        correlationId: createId(),
      }),
      // concurrent second attempt by d2 should collide on unique vote or be harmless after transition
      recordDecision(pool, {
        batchId: created.batch.id,
        actorId: d2,
        decision: "APPROVE",
        reason: "ok-race",
        correlationId: createId(),
      }).catch((err) => err),
    ]);

    const votes = await pool.query(
      `SELECT COUNT(*)::int AS c FROM batch.approvals WHERE batch_id = $1 AND stage = 'DISTRICT_REVIEW'`,
      [created.batch.id],
    );
    expect(votes.rows[0].c).toBe(2);

    const batch = await pool.query(`SELECT state, version FROM batch.batches WHERE id = $1`, [created.batch.id]);
    expect(["QUALITY_REVIEW", "STATE_REVIEW"]).toContain(batch.rows[0].state);
    expect(results.some((r) => r && !(r instanceof Error) && r.state === batch.rows[0].state)).toBe(true);
  }, 60_000);
});
