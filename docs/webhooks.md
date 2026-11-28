# Partner webhooks

## Payload

```json
{
  "eventId": "uuid",
  "eventType": "certificate.cancelled.v1",
  "occurredAt": "2026-11-28T08:30:00.000Z",
  "certificate": {
    "opaqueReference": "...",
    "certificateNumber": "SP-2026-...",
    "status": "CANCELLED",
    "replacedBy": null
  }
}
```

## Signature

1. Read raw body bytes
2. Header `x-skillpass-timestamp` (unix seconds)
3. Compute `HMAC_SHA256(secret, "{timestamp}.{rawBody}")` hex digest
4. Compare to `x-skillpass-signature` (constant-time)
5. Reject if timestamp skew > 5 minutes
6. Reject replayed `x-skillpass-event-id`

Headers also include `x-skillpass-signature-version: v1`.

## Retries

Exponential backoff with jitter; honors `Retry-After`; retains jobs for at least 24 hours. Delivery history is stored on `verify.webhook_jobs`.
