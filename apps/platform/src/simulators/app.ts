import { createBaseApp, listen } from "../create-server.js";
import { createId } from "@skillpass/shared";

type Mode = "ok" | "timeout" | "transient" | "permanent" | "late";

const state: { whatsapp: Mode; sms: Mode } = {
  whatsapp: (process.env.WA_MODE as Mode) || "ok",
  sms: (process.env.SMS_MODE as Mode) || "ok",
};

const seen = new Set<string>();

export function startSimulators(port = Number(process.env.SIMULATOR_PORT ?? 3007)) {
  const app = createBaseApp("provider-simulators");

  app.get("/v1/simulator/mode", (_req, res) => res.json(state));
  app.post("/v1/simulator/mode", (req, res) => {
    if (req.body?.whatsapp) state.whatsapp = req.body.whatsapp;
    if (req.body?.sms) state.sms = req.body.sms;
    res.json(state);
  });

  app.post("/whatsapp/send", async (req, res) => {
    const key = String(req.header("idempotency-key") ?? req.body?.idempotencyKey ?? createId());
    if (seen.has(`wa:${key}`)) {
      res.json({ messageId: `wa-dup-${key}`, outcome: "accepted", duplicate: true });
      return;
    }
    seen.add(`wa:${key}`);
    const mode = state.whatsapp;
    if (mode === "timeout") {
      await delay(50);
      res.status(504).json({ outcome: "timeout" });
      return;
    }
    if (mode === "transient") {
      res.status(503).json({ outcome: "transient_failure" });
      return;
    }
    if (mode === "permanent") {
      res.status(400).json({ outcome: "permanent_failure" });
      return;
    }
    const messageId = `wa-${createId()}`;
    res.status(202).json({ messageId, outcome: "accepted" });
    const delayMs = mode === "late" ? 2000 : 100;
    setTimeout(() => void callback("whatsapp", messageId, "delivered"), delayMs);
  });

  app.post("/sms/send", async (req, res) => {
    const key = String(req.header("idempotency-key") ?? req.body?.idempotencyKey ?? createId());
    if (seen.has(`sms:${key}`)) {
      res.json({ messageId: `sms-dup-${key}`, outcome: "accepted", duplicate: true });
      return;
    }
    seen.add(`sms:${key}`);
    if (state.sms === "timeout") {
      res.status(504).json({ outcome: "timeout" });
      return;
    }
    if (state.sms === "permanent") {
      res.status(400).json({ outcome: "permanent_failure" });
      return;
    }
    const messageId = `sms-${createId()}`;
    res.status(202).json({ messageId, outcome: "accepted" });
    setTimeout(() => void callback("sms", messageId, "delivered"), 100);
  });

  // Partner webhook sink
  const webhookLog: unknown[] = [];
  app.post("/partner/webhook", (req, res) => {
    webhookLog.push({
      headers: {
        timestamp: req.header("x-skillpass-timestamp"),
        eventId: req.header("x-skillpass-event-id"),
        signature: req.header("x-skillpass-signature"),
      },
      body: req.body,
      at: new Date().toISOString(),
    });
    if (process.env.WEBHOOK_OFFLINE === "1") {
      res.status(503).json({ error: "offline" });
      return;
    }
    res.status(200).json({ ok: true });
  });
  app.get("/partner/webhook/log", (_req, res) => res.json({ items: webhookLog }));

  return listen(app, port, "provider-simulators");
}

async function callback(provider: string, messageId: string, status: string) {
  const deliveryUrl = process.env.DELIVERY_URL ?? "http://localhost:3005";
  try {
    await fetch(`${deliveryUrl}/v1/delivery/callbacks/${provider}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messageId, status }),
    });
  } catch {
    /* delivery may be down; callback can be replayed */
  }
}

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
