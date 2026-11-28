# Event catalogue

All events use the shared envelope in `@skillpass/event-contracts`.

| Event | Producer | Consumers | Key | Privacy |
|---|---|---|---|---|
| `course.rule-published.v1` | rules-service | audit/UI | courseId | public rule text only |
| `batch.submitted.v1` | batch-service | UI | batchId | centre/district ids |
| `batch.evaluated.v1` | batch-service | UI | batchId | counts only |
| `batch.approval-recorded.v1` | batch-service | UI | batchId | reason |
| `batch.returned.v1` / `batch.rejected.v1` | batch-service | UI | batchId | reason |
| `batch.final-approved.v1` | batch-service | certificate-service | batchId | candidate phone (PII) |
| `batch.sla-breached.v1` | batch-service | UI/ops | batchId | none |
| `certificate.issue-requested.v1` | certificate-service | ops | batchId | none |
| `certificate.issued.v1` | certificate-service | verification, UI | certificateId | display name |
| `certificate.pdf-ready.v1` | certificate-service | delivery-service | certificateId | phone (PII) |
| `certificate.cancelled.v1` | certificate-service | verification, webhooks | certificateId | reason |
| `certificate.replaced.v1` | certificate-service | verification, webhooks | certificateId | names |
| `delivery.*` | delivery-service | UI/ops | jobId | channel status |
| `partner.webhook-*` | verification-service | ops | partnerId | signed payloads |

## Ordering and replay

- Batch events partitioned/keyed by `batchId`
- Certificate events keyed by `certificateId`
- Consumers claim `eventId` in an inbox table in the same transaction as their write
- Verification projection can be truncated and rebuilt by replaying `certificate.*` events from `public.event_log`
