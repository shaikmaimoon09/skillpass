import type { Pool, PoolClient } from "pg";
import { createEnvelope, EventTypes } from "@skillpass/event-contracts";
import { writeOutbox } from "@skillpass/messaging";
import { createId, HttpError } from "@skillpass/shared";
import { withTx } from "../db.js";
import { evaluateRule, validateRuleDefinition, type CandidateFacts, type RuleDefinition } from "./engine.js";

export async function getActiveRule(pool: Pool, courseId: string) {
  const { rows } = await pool.query(
    `SELECT * FROM rules.course_rule_versions
     WHERE course_id = $1 AND status = 'ACTIVE'
     ORDER BY version DESC LIMIT 1`,
    [courseId],
  );
  if (!rows[0]) throw new HttpError(404, "No active rule for course", { code: "NO_ACTIVE_RULE" });
  return rows[0];
}

export async function getRuleById(pool: Pool, id: string) {
  const { rows } = await pool.query(`SELECT * FROM rules.course_rule_versions WHERE id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, "Rule version not found", { code: "NOT_FOUND" });
  return rows[0];
}

export async function createRuleVersion(
  pool: Pool,
  input: { courseId: string; definition: unknown; createdBy: string; effectiveFrom?: Date },
) {
  const definition = validateRuleDefinition(input.definition);
  return withTx(async (client) => {
    const ver = await client.query(
      `SELECT COALESCE(MAX(version), 0) + 1 AS next FROM rules.course_rule_versions WHERE course_id = $1`,
      [input.courseId],
    );
    const version = Number(ver.rows[0].next);
    const id = createId();
    await client.query(
      `INSERT INTO rules.course_rule_versions
       (id, course_id, version, status, effective_from, definition, created_by)
       VALUES ($1,$2,$3,'DRAFT',$4,$5::jsonb,$6)`,
      [id, input.courseId, version, input.effectiveFrom ?? new Date(), JSON.stringify(definition), input.createdBy],
    );
    return { id, version, status: "DRAFT", definition };
  });
}

export async function publishRuleVersion(pool: Pool, ruleVersionId: string, publishedBy: string, correlationId: string) {
  return withTx(async (client) => {
    const { rows } = await client.query(`SELECT * FROM rules.course_rule_versions WHERE id = $1 FOR UPDATE`, [
      ruleVersionId,
    ]);
    const rule = rows[0];
    if (!rule) throw new HttpError(404, "Rule version not found", { code: "NOT_FOUND" });
    if (rule.status !== "DRAFT") throw new HttpError(409, "Only DRAFT rules can be published", { code: "INVALID_STATE" });

    await client.query(
      `UPDATE rules.course_rule_versions SET status = 'RETIRED'
       WHERE course_id = $1 AND status = 'ACTIVE'`,
      [rule.course_id],
    );
    await client.query(
      `UPDATE rules.course_rule_versions
       SET status = 'ACTIVE', published_by = $2, published_at = NOW()
       WHERE id = $1`,
      [ruleVersionId, publishedBy],
    );

    const event = createEnvelope({
      eventType: EventTypes.COURSE_RULE_PUBLISHED,
      aggregateType: "course_rule",
      aggregateId: ruleVersionId,
      aggregateVersion: rule.version,
      producer: "rules-service",
      correlationId,
      actor: { type: "USER", id: publishedBy },
      data: {
        courseId: rule.course_id,
        version: rule.version,
        definition: rule.definition,
      },
    });
    await writeOutbox(client, "rules", "course.events", event, rule.course_id);
    return { id: ruleVersionId, version: rule.version, status: "ACTIVE" };
  });
}

export function qualifyCandidate(definition: RuleDefinition, facts: CandidateFacts) {
  return evaluateRule(definition, facts);
}

export async function seedRules(pool: Pool) {
  const courseId = "33333333-3333-3333-3333-333333333331";
  const course2 = "33333333-3333-3333-3333-333333333332";
  await pool.query(
    `INSERT INTO rules.courses (id, code, name) VALUES
      ($1, 'ELC-101', 'Electrician Level 1'),
      ($2, 'PLB-101', 'Plumbing Level 1')
     ON CONFLICT (code) DO NOTHING`,
    [courseId, course2],
  );
  const def: RuleDefinition = {
    all: [
      { field: "attendancePercent", operator: ">=", value: 80 },
      { field: "theoryMarks", operator: ">=", value: 50 },
      { field: "practicalMarks", operator: ">=", value: 60, optional: true },
    ],
  };
  const existing = await pool.query(
    `SELECT id FROM rules.course_rule_versions WHERE course_id = $1 AND version = 1`,
    [courseId],
  );
  if (!existing.rowCount) {
    const id = createId();
    await pool.query(
      `INSERT INTO rules.course_rule_versions
       (id, course_id, version, status, effective_from, definition, created_by, published_by, published_at)
       VALUES ($1,$2,1,'ACTIVE',NOW(),$3::jsonb,$4,$4,NOW())`,
      [id, courseId, JSON.stringify(def), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5"],
    );
  }
  return { courseId, course2 };
}

export async function listCourses(pool: Pool) {
  const { rows } = await pool.query(`SELECT * FROM rules.courses ORDER BY code`);
  return rows;
}
