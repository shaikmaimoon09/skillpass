import { EventTypes } from "@skillpass/event-contracts";
import { OutboxRelay } from "@skillpass/messaging";
import { logger } from "@skillpass/shared";
import { getPool } from "./db.js";
import { getEventBus } from "./event-bus.js";
import { handleFinalApproved, processIssuanceJobs } from "./certificate/service.js";
import { handlePdfReady, processDeliveryJobs } from "./delivery/service.js";
import { applyCertificateEvent, processWebhookJobs } from "./verification/service.js";
import { escalateOverdue } from "./batch/service.js";

export function startServiceWorkers(service: string) {
  const pool = getPool();
  const bus = getEventBus();
  const relays: OutboxRelay[] = [];

  const startRelay = (schema: string) => {
    const r = new OutboxRelay(pool, schema, bus);
    r.start();
    relays.push(r);
  };

  if (service === "batch" || service === "all") {
    startRelay("batch");
    setInterval(() => {
      void escalateOverdue(pool).catch((err) =>
        logger.error("sla_tick_failed", { err: err instanceof Error ? err.message : String(err) }),
      );
    }, 15_000);
  }

  if (service === "rules" || service === "all") startRelay("rules");
  if (service === "identity" || service === "all") startRelay("iam");

  if (service === "certificate" || service === "all") {
    startRelay("cert");
    void bus.subscribe("batch.events", "certificate-service", async (event) => {
      if (event.eventType === EventTypes.BATCH_FINAL_APPROVED) {
        await handleFinalApproved(event);
      }
    });
    setInterval(() => {
      void processIssuanceJobs().catch((err) =>
        logger.error("issuance_tick_failed", { err: err instanceof Error ? err.message : String(err) }),
      );
    }, 2000);
  }

  if (service === "delivery" || service === "all") {
    startRelay("delivery");
    void bus.subscribe("certificate.events", "delivery-service", async (event) => {
      if (event.eventType === EventTypes.CERTIFICATE_PDF_READY) {
        await handlePdfReady(event);
      }
    });
    setInterval(() => {
      void processDeliveryJobs().catch((err) =>
        logger.error("delivery_tick_failed", { err: err instanceof Error ? err.message : String(err) }),
      );
    }, 2000);
  }

  if (service === "verification" || service === "all") {
    startRelay("verify");
    void bus.subscribe("certificate.events", "verification-service", async (event) => {
      if (
        event.eventType === EventTypes.CERTIFICATE_ISSUED ||
        event.eventType === EventTypes.CERTIFICATE_CANCELLED ||
        event.eventType === EventTypes.CERTIFICATE_REPLACED
      ) {
        await applyCertificateEvent(event);
      }
    });
    setInterval(() => {
      void processWebhookJobs().catch((err) =>
        logger.error("webhook_tick_failed", { err: err instanceof Error ? err.message : String(err) }),
      );
    }, 3000);
  }

  return () => relays.forEach((r) => r.stop());
}
