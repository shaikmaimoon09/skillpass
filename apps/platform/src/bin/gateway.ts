import http from "node:http";
import type { Request, Response, NextFunction } from "express";
import { createBaseApp, listen } from "../create-server.js";
import { isMain } from "./is-main.js";
import { optionalAuth } from "@skillpass/auth";
import { getPool } from "../db.js";

function forward(targetBase: string, match: (path: string) => boolean) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!match(req.path)) return next();
    const target = new URL(req.originalUrl, targetBase);
    const headers = { ...req.headers, host: target.host };
    delete (headers as any)["content-length"];

    const upstream = http.request(
      target,
      { method: req.method, headers },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on("error", (err) => {
      if (!res.headersSent) {
        res.status(502).json({ title: "Bad Gateway", detail: err.message, status: 502 });
      }
    });
    req.pipe(upstream);
  };
}

export function startGateway(port = Number(process.env.GATEWAY_PORT ?? 8080)) {
  const app = createBaseApp("api-gateway", { json: false });

  const services = {
    identity: process.env.IDENTITY_URL ?? "http://127.0.0.1:3001",
    rules: process.env.RULES_URL ?? "http://127.0.0.1:3002",
    batch: process.env.BATCH_URL ?? "http://127.0.0.1:3003",
    certificate: process.env.CERTIFICATE_URL ?? "http://127.0.0.1:3004",
    delivery: process.env.DELIVERY_URL ?? "http://127.0.0.1:3005",
    verification: process.env.VERIFICATION_URL ?? "http://127.0.0.1:3006",
    simulators: process.env.SIMULATOR_URL ?? "http://127.0.0.1:3007",
  };

  app.use(
    forward(services.identity, (p) =>
      p.startsWith("/v1/auth") || p === "/v1/me" || p.startsWith("/v1/delegations") || p.startsWith("/v1/partners"),
    ),
  );
  app.use(forward(services.rules, (p) => p.startsWith("/v1/courses") || p.startsWith("/v1/rule-versions")));
  app.use(forward(services.batch, (p) => p.startsWith("/v1/batches") || p === "/v1/work-queue"));
  app.use(
    forward(services.certificate, (p) => p.startsWith("/v1/certificates") || p.startsWith("/v1/correction-requests")),
  );
  app.use(forward(services.delivery, (p) => p.startsWith("/v1/delivery")));
  app.use(forward(services.verification, (p) => p.startsWith("/v1/verify") || p.startsWith("/v1/partner")));
  app.use(forward(services.simulators, (p) => p.startsWith("/v1/simulator")));

  app.get("/verify/:opaqueReference", async (req, res, next) => {
    try {
      const r = await fetch(`${services.verification}/v1/verify/${req.params.opaqueReference}`);
      const body = await r.json();
      res.status(r.status).json(body);
    } catch (err) {
      next(err);
    }
  });

  app.get("/v1/events", optionalAuth as any, async (req, res) => {
    res.setHeader("content-type", "text/event-stream");
    res.setHeader("cache-control", "no-cache");
    res.flushHeaders?.();
    const pool = getPool();
    let lastSeq = 0;
    const lastEventId = req.header("last-event-id");
    if (lastEventId) lastSeq = Number(lastEventId) || 0;

    const timer = setInterval(async () => {
      try {
        const { rows } = await pool.query(
          `SELECT seq, payload FROM public.event_log WHERE seq > $1 ORDER BY seq ASC LIMIT 20`,
          [lastSeq],
        );
        for (const row of rows) {
          lastSeq = Number(row.seq);
          const p = row.payload;
          const summary = {
            eventType: p.eventType,
            aggregateType: p.aggregateType,
            aggregateId: p.aggregateId,
            occurredAt: p.occurredAt,
          };
          res.write(`id: ${lastSeq}\n`);
          res.write(`event: domain\n`);
          res.write(`data: ${JSON.stringify(summary)}\n\n`);
        }
      } catch {
        /* ignore transient */
      }
    }, 1000);

    req.on("close", () => clearInterval(timer));
  });

  return listen(app, port, "api-gateway");
}

if (isMain(import.meta.url)) {
  startGateway();
}
