import { Router } from "express";
import { authMiddleware, requireRoles } from "@skillpass/auth";
import { HttpError } from "@skillpass/shared";
import { getPool } from "../db.js";
import { createDelegation, login, revokeDelegation, writeAudit } from "./service.js";

export function identityRoutes() {
  const router = Router();
  const pool = getPool();

  router.post("/v1/auth/login", async (req, res, next) => {
    try {
      const { email, password } = req.body ?? {};
      if (!email || !password) throw new HttpError(400, "email and password required", { code: "VALIDATION" });
      const result = await login(pool, email, password);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/v1/me", authMiddleware, async (req, res) => {
    res.json({ user: (req as any).user });
  });

  router.post("/v1/delegations", authMiddleware, async (req, res, next) => {
    try {
      const user = (req as any).user;
      requireRoles(user, "DISTRICT_OFFICER", "STATE_OFFICER");
      const { delegateId, districtId, validFrom, validUntil, reason } = req.body ?? {};
      const created = await createDelegation(pool, {
        delegatorId: user.sub,
        delegateId,
        districtId: districtId ?? user.districtId,
        validFrom: new Date(validFrom),
        validUntil: new Date(validUntil),
        reason,
      });
      await writeAudit(pool, {
        actorId: user.sub,
        action: "delegation.create",
        targetType: "delegation",
        targetId: created.id,
        reason,
        outcome: "SUCCESS",
      });
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.delete("/v1/delegations/:id", authMiddleware, async (req, res, next) => {
    try {
      const user = (req as any).user;
      await revokeDelegation(pool, req.params.id, user.sub);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.get("/v1/partners/resolve-key", async (req, res, next) => {
    try {
      const key = String(req.header("x-api-key") ?? "");
      if (!key) throw new HttpError(401, "API key required", { code: "UNAUTHORIZED" });
      const { createHash } = await import("node:crypto");
      const hash = createHash("sha256").update(key).digest("hex");
      const { rows } = await pool.query(
        `SELECT k.id, k.partner_id, k.rate_per_minute, k.rate_per_day, p.name
         FROM iam.partner_api_keys k
         JOIN iam.partners p ON p.id = k.partner_id
         WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND p.active = TRUE
           AND (k.expires_at IS NULL OR k.expires_at > NOW())`,
        [hash],
      );
      if (!rows[0]) throw new HttpError(401, "Invalid API key", { code: "UNAUTHORIZED" });
      res.json(rows[0]);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
