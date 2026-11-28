# DEPLOYMENT

## Target load

- 200k registered users, ~20k DAU
- Peak: ~800 batches/hour → ~60k PDFs + 60k messages
- Partners: ~50 portals, up to 2M verification lookups/day in bursts

## Topology

```text
Internet → ALB/API Gateway
  → api-gateway (ECS/Fargate, 2+ AZ)
  → identity | rules | batch | certificate | delivery | verification (separate services)
Postgres (service DBs/schemas, PITR) | managed Kafka/Redpanda | Redis | private S3
```

### Hosting choices

| Component | Hosting | Why |
|---|---|---|
| Stateless services/workers | ECS Fargate or equivalent | Independent scale, no node babysitting |
| PostgreSQL | RDS Multi-AZ | Source of truth, PITR, schema isolation |
| Event log/broker | MSK / Redpanda Cloud | Replay + backlog for projections |
| Redis | ElastiCache | Cache + rate limits only |
| PDFs | S3 private + KMS | Short-lived signed URLs after auth |

## Scaling

- **PDF workers:** scale on issuance backlog / oldest job age
- **Delivery workers:** scale on job depth within provider quotas
- **Webhook workers:** scale on pending jobs
- **Verification API:** scale on RPS/latency; keep projection DB hot
- Peak average ~16.7 certs/sec; design for burst multiple and visible backlog rather than unbounded provider hammering

## Failure handling

| Failure | Behaviour |
|---|---|
| Service crash | Outbox + inbox + job leases; resume without duplicates |
| Broker outage | Commands still commit; relay catches up; show lag |
| Redis restart | Conservative in-process limits; caches refill |
| WhatsApp outage | Retries then SMS fallback |
| SMS outage | Exhausted state + alert; certificate remains issued |
| Partner webhook down 24h | Retry with backoff ≥ 24h; manual replay |
| Slow DB | Timeouts, pool alerts, shed non-critical work |

## Partner protection

- Hashed API keys, scopes, expiry/rotation
- Per-partner minute/day quotas + concurrency caps
- Bulk max 1000; problem+json `429`
- HMAC-SHA256 signed webhooks (`docs/webhooks.md`)

## Monitoring

OpenTelemetry traces across HTTP + events. Alert on: verification latency, projection lag > 30s, outbox age > 60s, consumer lag growth, DLQ, issuance/delivery spikes, webhook age > 15m, SLA breaches.

## Rough monthly cost (illustrative, ap-south-1)

| Tier | Compute | Data stores | Broker/Redis/S3 | Total |
|---|---|---|---|---|
| Low | $250 | $400 | $200 | ~$850 |
| Expected | $700 | $900 | $450 | ~$2,050 |
| Peak-ready | $1,800 | $1,600 | $900 | ~$4,300 |

Trade-off: managed broker/DB dominate cost but buy operational correctness for results-day load.
