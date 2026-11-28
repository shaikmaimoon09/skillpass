import { Router } from "express";
import path from "node:path";
import fs from "node:fs";
import { authMiddleware, requireRoles } from "@skillpass/auth";
import { createId, HttpError } from "@skillpass/shared";
import { getPool } from "../db.js";
import { approveCorrection, cancelCertificate, createCorrectionRequest } from "./service.js";

export function certificateRoutes() {
  const router = Router();
  const pool = getPool();

  router.post("/v1/certificates/:id/cancel", authMiddleware, async (req, res, next) => {
    try {
      const user = (req as any).user;
      requireRoles(user, "STATE_OFFICER");
      const result = await cancelCertificate(
        pool,
        req.params.id,
        user.sub,
        String(req.body?.reason ?? ""),
        (req as any).requestId ?? createId(),
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/v1/correction-requests", async (req, res, next) => {
    try {
      const { certificateId, requestedName, reason } = req.body ?? {};
      if (!certificateId || !requestedName || !reason) {
        throw new HttpError(400, "certificateId, requestedName, reason required", { code: "VALIDATION" });
      }
      const created = await createCorrectionRequest(pool, { certificateId, requestedName, reason });
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.post("/v1/correction-requests/:id/decisions", authMiddleware, async (req, res, next) => {
    try {
      const user = (req as any).user;
      requireRoles(user, "STATE_OFFICER");
      const decision = req.body?.decision;
      if (decision !== "APPROVE") throw new HttpError(400, "Only APPROVE supported in this build", { code: "VALIDATION" });
      const result = await approveCorrection(
        pool,
        req.params.id,
        user.sub,
        String(req.body?.reason ?? "correction approved"),
        (req as any).requestId ?? createId(),
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/v1/certificates/:id/download", authMiddleware, async (req, res, next) => {
    try {
      const { rows } = await pool.query(`SELECT * FROM cert.certificates WHERE id = $1`, [req.params.id]);
      const cert = rows[0];
      if (!cert?.object_key) throw new HttpError(404, "PDF not ready", { code: "NOT_FOUND" });
      const full = path.join(process.env.STORAGE_PATH || "./data/certificates", cert.object_key);
      if (!fs.existsSync(full)) throw new HttpError(404, "PDF missing", { code: "NOT_FOUND" });
      res.download(full, `${cert.certificate_number}.pdf`);
    } catch (err) {
      next(err);
    }
  });

  router.get("/v1/certificates", authMiddleware, async (_req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT id, certificate_number, opaque_reference, candidate_name, course_code, status, issue_date
         FROM cert.certificates ORDER BY created_at DESC LIMIT 100`,
      );
      res.json({ items: rows });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
