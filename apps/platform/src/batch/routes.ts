import { Router } from "express";
import multer from "multer";
import { authMiddleware, requireRoles } from "@skillpass/auth";
import { createId, HttpError } from "@skillpass/shared";
import { getPool } from "../db.js";
import {
  createBatchFromImport,
  getBatch,
  listWorkQueue,
  recordDecision,
  submitBatch,
  validateImport,
} from "./service.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.originalname.toLowerCase().endsWith(".xlsx")) {
      cb(new HttpError(400, "Only .xlsx allowed", { code: "INVALID_FILE" }) as any);
      return;
    }
    cb(null, true);
  },
});

export function batchRoutes() {
  const router = Router();
  const pool = getPool();

  router.post("/v1/batches/imports/validate", authMiddleware, upload.single("file"), async (req, res, next) => {
    try {
      requireRoles((req as any).user, "CENTRE_USER", "STATE_OFFICER");
      if (!req.file) throw new HttpError(400, "file required", { code: "VALIDATION" });
      const result = await validateImport(req.file.buffer);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/v1/batches", authMiddleware, upload.single("file"), async (req, res, next) => {
    try {
      const user = (req as any).user;
      requireRoles(user, "CENTRE_USER");
      if (!req.file) throw new HttpError(400, "file required", { code: "VALIDATION" });
      const courseId = String(req.body.courseId ?? "");
      const courseCode = String(req.body.courseCode ?? "ELC-101");
      if (!courseId) throw new HttpError(400, "courseId required", { code: "VALIDATION" });
      const result = await createBatchFromImport(pool, {
        buffer: req.file.buffer,
        centreId: user.centreId,
        districtId: user.districtId,
        courseId,
        courseCode,
        createdBy: user.sub,
        idempotencyKey: req.header("idempotency-key") ?? undefined,
        correlationId: (req as any).requestId ?? createId(),
      });
      res.status(result.reused ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/v1/batches/:id/submit", authMiddleware, async (req, res, next) => {
    try {
      const user = (req as any).user;
      requireRoles(user, "CENTRE_USER");
      const batch = await submitBatch(pool, req.params.id, user.sub, (req as any).requestId ?? createId());
      res.json(batch);
    } catch (err) {
      next(err);
    }
  });

  router.get("/v1/batches/:id", authMiddleware, async (req, res, next) => {
    try {
      const batch = await getBatch(pool, req.params.id);
      res.json(batch);
    } catch (err) {
      next(err);
    }
  });

  router.get("/v1/work-queue", authMiddleware, async (req, res, next) => {
    try {
      const user = (req as any).user;
      requireRoles(user, "DISTRICT_OFFICER", "QUALITY_OFFICER", "STATE_OFFICER");
      const items = await listWorkQueue(pool, user);
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.post("/v1/batches/:id/decisions", authMiddleware, async (req, res, next) => {
    try {
      const user = (req as any).user;
      requireRoles(user, "DISTRICT_OFFICER", "QUALITY_OFFICER", "STATE_OFFICER");
      const { decision, reason } = req.body ?? {};
      if (!["APPROVE", "REJECT", "RETURN"].includes(decision)) {
        throw new HttpError(400, "decision must be APPROVE|REJECT|RETURN", { code: "VALIDATION" });
      }
      const batch = await recordDecision(pool, {
        batchId: req.params.id,
        actorId: user.sub,
        decision,
        reason,
        correlationId: (req as any).requestId ?? createId(),
      });
      res.json(batch);
    } catch (err) {
      next(err);
    }
  });

  router.get("/v1/batches", authMiddleware, async (req, res, next) => {
    try {
      const user = (req as any).user;
      let rows;
      if (user.roles.includes("CENTRE_USER")) {
        rows = (await pool.query(`SELECT * FROM batch.batches WHERE centre_id = $1 ORDER BY created_at DESC`, [user.centreId]))
          .rows;
      } else {
        rows = (await pool.query(`SELECT * FROM batch.batches ORDER BY created_at DESC LIMIT 100`)).rows;
      }
      res.json({ items: rows });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
