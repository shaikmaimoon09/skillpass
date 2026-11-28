import { Router } from "express";
import { getPool } from "../db.js";
import { handleProviderCallback } from "./service.js";

export function deliveryRoutes() {
  const router = Router();
  const pool = getPool();

  router.post("/v1/delivery/callbacks/:provider", async (req, res, next) => {
    try {
      const result = await handleProviderCallback(pool, {
        provider: req.params.provider,
        messageId: String(req.body?.messageId ?? ""),
        status: String(req.body?.status ?? ""),
        signature: req.header("x-provider-signature") ?? undefined,
        payload: req.body,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get("/v1/delivery/jobs", async (_req, res, next) => {
    try {
      const { rows } = await pool.query(`SELECT * FROM delivery.jobs ORDER BY created_at DESC LIMIT 100`);
      res.json({ items: rows });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
