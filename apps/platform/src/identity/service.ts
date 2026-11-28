import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";
import { createId, HttpError, getClock } from "@skillpass/shared";
import { signToken, type AuthUser, type Role } from "@skillpass/auth";
import { withTx } from "../db.js";

function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const next = scryptSync(password, salt, 64);
  const prev = Buffer.from(hash, "hex");
  return prev.length === next.length && timingSafeEqual(prev, next);
}

export function hashApiKey(raw: string) {
  return createHash("sha256").update(raw).digest("hex");
}

export async function login(pool: Pool, email: string, password: string) {
  const { rows } = await pool.query(
    `SELECT id, email, name, password_hash, roles, centre_id, district_id, candidate_id
     FROM iam.users WHERE email = $1 AND active = TRUE`,
    [email.toLowerCase()],
  );
  const user = rows[0];
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, "Invalid credentials", { code: "INVALID_CREDENTIALS" });
  }
  const auth: AuthUser = {
    sub: user.id,
    email: user.email,
    name: user.name,
    roles: user.roles as Role[],
    centreId: user.centre_id ?? undefined,
    districtId: user.district_id ?? undefined,
    candidateId: user.candidate_id ?? undefined,
  };
  return { token: signToken(auth), user: auth };
}

export async function createDelegation(
  pool: Pool,
  input: {
    delegatorId: string;
    delegateId: string;
    districtId: string;
    validFrom: Date;
    validUntil: Date;
    reason?: string;
  },
) {
  const id = createId();
  await pool.query(
    `INSERT INTO iam.delegations (id, delegator_id, delegate_id, district_id, valid_from, valid_until, reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, input.delegatorId, input.delegateId, input.districtId, input.validFrom, input.validUntil, input.reason ?? null],
  );
  return { id };
}

export async function revokeDelegation(pool: Pool, id: string, actorId: string) {
  const result = await pool.query(
    `UPDATE iam.delegations SET revoked_at = NOW()
     WHERE id = $1 AND delegator_id = $2 AND revoked_at IS NULL
     RETURNING id`,
    [id, actorId],
  );
  if (!result.rowCount) throw new HttpError(404, "Delegation not found", { code: "NOT_FOUND" });
}

export async function hasDistrictAuthority(
  pool: Pool,
  userId: string,
  districtId: string,
  at = getClock().now(),
) {
  const user = await pool.query(`SELECT roles, district_id FROM iam.users WHERE id = $1 AND active`, [userId]);
  const u = user.rows[0];
  if (!u) return false;
  if ((u.roles as string[]).includes("STATE_OFFICER")) return true;
  if ((u.roles as string[]).includes("DISTRICT_OFFICER") && u.district_id === districtId) return true;
  const del = await pool.query(
    `SELECT 1 FROM iam.delegations
     WHERE delegate_id = $1 AND district_id = $2 AND revoked_at IS NULL
       AND valid_from <= $3 AND valid_until > $3
     LIMIT 1`,
    [userId, districtId, at],
  );
  return (del.rowCount ?? 0) > 0;
}

export async function writeAudit(
  pool: Pool,
  entry: {
    actorId?: string;
    delegatedBy?: string;
    action: string;
    targetType?: string;
    targetId?: string;
    reason?: string;
    correlationId?: string;
    requestId?: string;
    outcome: string;
    detail?: unknown;
  },
) {
  await pool.query(
    `INSERT INTO iam.audit_log
     (id, actor_id, delegated_by, action, target_type, target_id, reason, correlation_id, request_id, outcome, detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
    [
      createId(),
      entry.actorId ?? null,
      entry.delegatedBy ?? null,
      entry.action,
      entry.targetType ?? null,
      entry.targetId ?? null,
      entry.reason ?? null,
      entry.correlationId ?? null,
      entry.requestId ?? null,
      entry.outcome,
      JSON.stringify(entry.detail ?? {}),
    ],
  );
}

export async function seedIdentity(pool: Pool) {
  await withTx(async (client) => {
    const districtId = "11111111-1111-1111-1111-111111111111";
    const district2 = "11111111-1111-1111-1111-111111111112";
    const centreId = "22222222-2222-2222-2222-222222222221";
    await client.query(
      `INSERT INTO iam.districts (id, code, name) VALUES ($1,'D01','North District'), ($2,'D02','South District')
       ON CONFLICT (code) DO NOTHING`,
      [districtId, district2],
    );
    await client.query(
      `INSERT INTO iam.centres (id, code, name, district_id) VALUES ($1,'C01','Sunrise Training Centre',$2)
       ON CONFLICT (code) DO NOTHING`,
      [centreId, districtId],
    );

    const users: Array<{
      id: string;
      email: string;
      name: string;
      roles: Role[];
      centreId?: string;
      districtId?: string;
    }> = [
      {
        id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1",
        email: "centre@skillpass.local",
        name: "Centre Clerk",
        roles: ["CENTRE_USER"],
        centreId,
        districtId,
      },
      {
        id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2",
        email: "district1@skillpass.local",
        name: "District Officer One",
        roles: ["DISTRICT_OFFICER"],
        districtId,
      },
      {
        id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3",
        email: "district2@skillpass.local",
        name: "District Officer Two",
        roles: ["DISTRICT_OFFICER"],
        districtId,
      },
      {
        id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4",
        email: "quality@skillpass.local",
        name: "Quality Officer",
        roles: ["QUALITY_OFFICER"],
      },
      {
        id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5",
        email: "state@skillpass.local",
        name: "State Officer",
        roles: ["STATE_OFFICER"],
      },
    ];

    const password = hashPassword("Password1!");
    for (const u of users) {
      await client.query(
        `INSERT INTO iam.users (id, email, name, password_hash, roles, centre_id, district_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, roles = EXCLUDED.roles`,
        [u.id, u.email, u.name, password, u.roles, u.centreId ?? null, u.districtId ?? null],
      );
    }

    const partnerId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1";
    await client.query(
      `INSERT INTO iam.partners (id, name) VALUES ($1, 'JobPortal Demo') ON CONFLICT DO NOTHING`,
      [partnerId],
    );
    const rawKey = "sp_demo_partner_key_0001";
    await client.query(
      `INSERT INTO iam.partner_api_keys (id, partner_id, key_hash, key_prefix, rate_per_minute, rate_per_day)
       VALUES ($1,$2,$3,$4,120,50000)
       ON CONFLICT DO NOTHING`,
      [createId(), partnerId, hashApiKey(rawKey), "sp_demo"],
    );
  });
}

export { hashPassword, verifyPassword };
