import { randomBytes } from "node:crypto";
import { Router } from "express";
import { MemoryRateLimiter, HttpError } from "@skillpass/shared";
import { getPool } from "../db.js";
import { bulkVerify, createWebhookSubscription, verifyOpaque } from "./service.js";

const anonLimiter = new MemoryRateLimiter();

export function verificationRoutes() {
  const router = Router();
  const pool = getPool();

  router.get("/v1/verify/:opaqueReference", async (req, res, next) => {
    try {
      const ip = req.ip ?? "anon";
      const limit = await anonLimiter.take(`verify:${ip}`, 60, 60_000);
      if (!limit.allowed) throw new HttpError(429, "Too many requests", { code: "RATE_LIMIT" });
      const result = await verifyOpaque(pool, req.params.opaqueReference);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/v1/partner/verifications:bulk", async (req, res, next) => {
    try {
      const apiKey = req.header("x-api-key");
      if (!apiKey) throw new HttpError(401, "API key required", { code: "UNAUTHORIZED" });
      const identityUrl = process.env.IDENTITY_URL ?? "http://localhost:3001";
      const partnerRes = await fetch(`${identityUrl}/v1/partners/resolve-key`, {
        headers: { "x-api-key": apiKey },
      });
      if (!partnerRes.ok) throw new HttpError(401, "Invalid API key", { code: "UNAUTHORIZED" });
      const partner = (await partnerRes.json()) as any;
      const results = await bulkVerify(pool, partner, req.body?.references ?? []);
      res.json({ results });
    } catch (err) {
      next(err);
    }
  });

  router.post("/v1/partner/webhook-subscriptions", async (req, res, next) => {
    try {
      const apiKey = req.header("x-api-key");
      if (!apiKey) throw new HttpError(401, "API key required", { code: "UNAUTHORIZED" });
      const identityUrl = process.env.IDENTITY_URL ?? "http://localhost:3001";
      const partnerRes = await fetch(`${identityUrl}/v1/partners/resolve-key`, {
        headers: { "x-api-key": apiKey },
      });
      if (!partnerRes.ok) throw new HttpError(401, "Invalid API key", { code: "UNAUTHORIZED" });
      const partner = (await partnerRes.json()) as any;
      const secret = String(req.body?.secret ?? `whsec_${createSecret()}`);
      const created = await createWebhookSubscription(pool, partner.partner_id, String(req.body?.url), secret);
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

function createSecret() {
  return randomBytes(16).toString("hex");
}
