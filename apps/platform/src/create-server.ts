import express from "express";
import cors from "cors";
import { errorHandler, mountHealth, requestIdMiddleware, logger } from "@skillpass/shared";

export function createBaseApp(serviceName: string, opts: { json?: boolean } = {}) {
  process.env.SERVICE_NAME = serviceName;
  const app = express();
  app.use(cors({ origin: process.env.CORS_ORIGIN?.split(",") ?? true }));
  // Gateways that proxy must not consume the body before http-proxy-middleware.
  if (opts.json !== false) {
    app.use(express.json({ limit: "2mb" }));
  }
  app.use(requestIdMiddleware as any);
  mountHealth(app as any, serviceName);
  return app;
}

export function listen(app: express.Express, port: number, serviceName: string) {
  app.use(errorHandler as any);
  return app.listen(port, () => {
    logger.info("service_started", { service: serviceName, port });
  });
}
