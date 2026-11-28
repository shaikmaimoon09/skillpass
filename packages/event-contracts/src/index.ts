import { createId } from "@skillpass/shared";

export const EventTypes = {
  COURSE_RULE_PUBLISHED: "course.rule-published.v1",
  BATCH_SUBMITTED: "batch.submitted.v1",
  BATCH_EVALUATED: "batch.evaluated.v1",
  BATCH_APPROVAL_RECORDED: "batch.approval-recorded.v1",
  BATCH_RETURNED: "batch.returned.v1",
  BATCH_REJECTED: "batch.rejected.v1",
  BATCH_FINAL_APPROVED: "batch.final-approved.v1",
  BATCH_ASSIGNMENT_CHANGED: "batch.assignment-changed.v1",
  BATCH_SLA_BREACHED: "batch.sla-breached.v1",
  CERTIFICATE_ISSUE_REQUESTED: "certificate.issue-requested.v1",
  CERTIFICATE_ISSUED: "certificate.issued.v1",
  CERTIFICATE_PDF_READY: "certificate.pdf-ready.v1",
  CERTIFICATE_CANCELLED: "certificate.cancelled.v1",
  CERTIFICATE_REPLACED: "certificate.replaced.v1",
  DELIVERY_REQUESTED: "delivery.requested.v1",
  DELIVERY_ATTEMPTED: "delivery.attempted.v1",
  DELIVERY_DELIVERED: "delivery.delivered.v1",
  DELIVERY_FAILED: "delivery.failed.v1",
  PARTNER_CERTIFICATE_CHECKED: "partner.certificate-checked.v1",
  PARTNER_WEBHOOK_REQUESTED: "partner.webhook-requested.v1",
  PARTNER_WEBHOOK_DELIVERED: "partner.webhook-delivered.v1",
} as const;

export type EventType = (typeof EventTypes)[keyof typeof EventTypes];

export type ActorRef = {
  type: "USER" | "SYSTEM" | "PARTNER";
  id: string;
};

export type EventEnvelope<T = Record<string, unknown>> = {
  eventId: string;
  eventType: EventType | string;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion: number;
  occurredAt: string;
  producer: string;
  correlationId: string;
  causationId?: string;
  actor: ActorRef;
  data: T;
};

export function createEnvelope<T extends Record<string, unknown>>(input: {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion: number;
  producer: string;
  correlationId: string;
  causationId?: string;
  actor: ActorRef;
  data: T;
  occurredAt?: string;
  eventId?: string;
}): EventEnvelope<T> {
  return {
    eventId: input.eventId ?? createId(),
    eventType: input.eventType,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    aggregateVersion: input.aggregateVersion,
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    producer: input.producer,
    correlationId: input.correlationId,
    causationId: input.causationId,
    actor: input.actor,
    data: input.data,
  };
}
