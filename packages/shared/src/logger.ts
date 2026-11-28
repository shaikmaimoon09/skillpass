type LogLevel = "debug" | "info" | "warn" | "error";

const SENSITIVE = /(phone|token|password|authorization|secret|signedUrl|api[_-]?key)/i;

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE.test(k) ? "[REDACTED]" : redact(v);
    }
    return out;
  }
  return value;
}

function write(level: LogLevel, message: string, fields?: Record<string, unknown>) {
  const entry = {
    level,
    message,
    service: process.env.SERVICE_NAME ?? "skillpass",
    time: new Date().toISOString(),
    ...(fields ? (redact(fields) as object) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (message: string, fields?: Record<string, unknown>) => write("debug", message, fields),
  info: (message: string, fields?: Record<string, unknown>) => write("info", message, fields),
  warn: (message: string, fields?: Record<string, unknown>) => write("warn", message, fields),
  error: (message: string, fields?: Record<string, unknown>) => write("error", message, fields),
};
