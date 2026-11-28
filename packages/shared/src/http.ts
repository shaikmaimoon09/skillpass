import { createId } from "./ids.js";
import { HttpError, problem } from "./problems.js";
import { logger } from "./logger.js";

type ReqLike = {
  header?(name: string): string | undefined;
  headers?: Record<string, string | string[] | undefined>;
  requestId?: string;
};

type ResLike = {
  setHeader(name: string, value: string): unknown;
  status(code: number): ResLike;
  type(t: string): ResLike;
  json(body: unknown): unknown;
};

type Next = (err?: unknown) => void;

export function requestIdMiddleware(req: ReqLike, res: ResLike, next: Next) {
  const fromHeader = req.header?.("x-request-id") ?? (req.headers?.["x-request-id"] as string | undefined);
  const id = (Array.isArray(fromHeader) ? fromHeader[0] : fromHeader) || createId();
  req.requestId = id;
  res.setHeader("x-request-id", id);
  next();
}

export function errorHandler(err: unknown, req: ReqLike, res: ResLike, _next: Next) {
  const requestId = req.requestId;
  if (err instanceof HttpError) {
    res.status(err.status).type("application/problem+json").json(err.toProblem(requestId));
    return;
  }
  logger.error("unhandled_error", {
    requestId,
    err: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  res
    .status(500)
    .type("application/problem+json")
    .json(problem(500, "Internal Server Error", { requestId, code: "INTERNAL" }));
}

export function mountHealth(app: { get: (path: string, handler: (req: unknown, res: ResLike) => void) => void }, service: string) {
  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok", service, time: new Date().toISOString() });
  });
  app.get("/ready", (_req, res) => {
    res.status(200).json({ status: "ready", service });
  });
}
