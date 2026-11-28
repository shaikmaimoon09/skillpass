import { Router } from "express";
import { authMiddleware, requireRoles } from "@skillpass/auth";
import { createId, HttpError } from "@skillpass/shared";
import { OutboxRelay } from "@skillpass/messaging";
import { getPool } from "../db.js";
import { getEventBus } from "../event-bus.js";
import { createRuleVersion, listCourses, publishRuleVersion } from "./service.js";

export function rulesRoutes() {
  const router = Router();
  const pool = getPool();

  router.get("/v1/courses", authMiddleware, async (_req, res, next) => {
    try {
      res.json({ items: await listCourses(pool) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/v1/courses/:id/rule-versions", authMiddleware, async (req, res, next) => {
    try {
      const user = (req as any).user;
      requireRoles(user, "STATE_OFFICER");
      const created = await createRuleVersion(pool, {
        courseId: req.params.id,
        definition: req.body?.definition,
        createdBy: user.sub,
        effectiveFrom: req.body?.effectiveFrom ? new Date(req.body.effectiveFrom) : undefined,
      });
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.post("/v1/rule-versions/:id/publish", authMiddleware, async (req, res, next) => {
    try {
      const user = (req as any).user;
      requireRoles(user, "STATE_OFFICER");
      const published = await publishRuleVersion(
        pool,
        req.params.id,
        user.sub,
        (req as any).requestId ?? createId(),
      );
      res.json(published);
    } catch (err) {
      next(err);
    }
  });

  router.get("/v1/courses/:id/rule-versions", authMiddleware, async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT id, course_id, version, status, effective_from, definition, published_at
         FROM rules.course_rule_versions WHERE course_id = $1 ORDER BY version DESC`,
        [req.params.id],
      );
      res.json({ items: rows });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function startRulesWorkers() {
  const relay = new OutboxRelay(getPool(), "rules", getEventBus());
  relay.start();
  return relay;
}
