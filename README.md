# SkillPass

Certificate issuance and verification for the fictional Navodaya Skills Mission.

## Requirements interpretation

Centres upload attendance/marks; versioned course rules decide who qualifies; district officers provide two-person approval (large batches also need quality review); the state office gives final approval; certificates are generated with QR codes, delivered WhatsApp→SMS, and verified publicly or in bulk by partners. Correction/cancellation keep a full chain. Verification must stay up when approval is down, and must be rebuildable from the event log.

### Assumptions (where the brief was open)

| Topic | Decision |
|---|---|
| Rule pinning | Preview uses the active rule; the immutable version is pinned when the batch is created/submitted |
| District quorum | Two distinct authorized district officers; submitter cannot approve |
| Large batch | ≥ 50 candidates → quality review (`QUALITY_BATCH_THRESHOLD`) |
| Overrides | State officer only, with mandatory reason (API extension point) |
| Identity key | Mission candidate ID |
| One valid cert | Partial unique index on `(candidateId, courseId) WHERE status = 'VALID'` |
| Delivery success | Provider callback marks delivered; acceptance alone is not success |
| Public fields | Number, display name, course, issue date, issuer, status — never phone/marks |

## Architecture

Independently deployable services, each owning a PostgreSQL schema:

- **identity-service** — users, roles, delegations, partner API keys, audit
- **rules-service** — courses and immutable rule versions
- **batch-service** — import, qualification, workflow, SLA escalation
- **certificate-service** — issuance jobs, PDF/QR, cancel/replace
- **delivery-service** — WhatsApp/SMS attempts and callbacks
- **verification-service** — rebuildable projection, bulk verify, signed webhooks
- **api-gateway** — routing, SSE
- **provider-simulators** — flaky WhatsApp/SMS + webhook sink
- **web** — React/Vite UI

```text
UI / Partners → Gateway → services
services → (DB tx + outbox) → OutboxRelay → public.event_log → consumer groups
certificate.* → verification projection (independent)
```

**Why this broker approach:** durable `event_log` + outbox gives at-least-once delivery and rebuild without requiring Kafka locally. Compose still includes Redpanda/Redis/MinIO for production-shaped topology; `EVENT_BUS=postgres` is the default local bus.

```mermaid
flowchart LR
  UI[React/Vite Web] --> G[API Gateway]
  Partners[Public / Partner API] --> G
  G --> IAM[Identity]
  G --> Rules[Course and Rules]
  G --> Batch[Batch and Workflow]
  G --> Cert[Certificate]
  G --> Verify[Verification]
  Batch --> Outbox[(Outbox + event_log)]
  Cert --> Outbox
  Outbox --> Cert
  Outbox --> Delivery[Delivery]
  Outbox --> Verify
  Cert --> PDFs[(Local / MinIO PDFs)]
  Delivery --> Sims[WhatsApp / SMS simulators]
```

### Events between services

| Event | From → To |
|---|---|
| `batch.final-approved.v1` | batch → certificate |
| `certificate.issued.v1` / `cancelled` / `replaced` | certificate → verification (+ webhooks) |
| `certificate.pdf-ready.v1` | certificate → delivery |
| `delivery.delivered.v1` | delivery → ops/UI |

Full catalogue: [docs/events/catalogue.md](./docs/events/catalogue.md)

## Key technical decisions

1. **Schema-per-service in one Postgres** for local simplicity; no cross-schema queries in app code.
2. **Transactional outbox + inbox** for at-least-once delivery with exactly-once business effects.
3. **Pin rule versions** on batch create so later pass-mark changes cannot rewrite history.
4. **Two distinct district officers** + optimistic `version` on batch state for concurrent safety.
5. **Independent verification projection** so verification survives approval/delivery outages and can be rebuilt from `event_log`.
6. **Provider simulators** with controllable failure modes instead of real WhatsApp/SMS accounts.

## Priorities

1. Versioned rules + atomic import  
2. Concurrent approval correctness + authz  
3. Idempotent issuance / crash recovery  
4. Independent verification projection  
5. Cancel/replace + webhooks  
6. Provider retry/fallback  
7. Delegation/SLA + SSE polish  

## Quick start

See **[SETUP.md](./SETUP.md)** for the full fresh-clone path (including Docker infra).

```bash
git clone https://github.com/shaikmaimoon09/skillpass.git
cd skillpass
cp .env.example .env
# set DATABASE_URL to your Postgres
pnpm install
pnpm db:migrate
pnpm seed:demo
# optional infra: docker compose -f docker-compose.infra.yml up -d
```

**Start backend** (API gateway + all services — terminal 1):

```bash
pnpm --filter @skillpass/platform dev
```

Gateway: http://localhost:8080

**Start frontend** (React UI — terminal 2):

```bash
pnpm --filter @skillpass/web dev
```

UI: http://localhost:5173

### Demo logins

| Email | Role | Password |
|---|---|---|
| `centre@skillpass.local` | Training centre | `Password1!` |
| `district1@skillpass.local` | District officer 1 | `Password1!` |
| `district2@skillpass.local` | District officer 2 | `Password1!` |
| `quality@skillpass.local` | Quality officer | `Password1!` |
| `state@skillpass.local` | State officer | `Password1!` |

Partner API key: `sp_demo_partner_key_0001`  
Sample files: `fixtures/sample-batch.xlsx`, `fixtures/bad-batch.xlsx`

## Tests

```bash
pnpm --filter @skillpass/shared test
pnpm --filter @skillpass/platform test
node scripts/test-delivery.mjs whatsapp-fail-sms-ok
pnpm demo:verify
```

Mapped moments: invalid import, rule evaluation, concurrent district approvals, WhatsApp→SMS fallback. Checklist: [docs/TEST_MOMENTS.md](./docs/TEST_MOMENTS.md)

## Docs (PDF submission)

| Required | Location |
|---|---|
| Requirements + architecture + decisions | this README |
| Local setup | [SETUP.md](./SETUP.md) |
| Deployment plan | [DEPLOYMENT.md](./DEPLOYMENT.md) |
| OpenAPI | [docs/openapi/openapi.yaml](./docs/openapi/openapi.yaml) |
| Event catalogue | [docs/events/catalogue.md](./docs/events/catalogue.md) |
| Webhook signature guide | [docs/webhooks.md](./docs/webhooks.md) |
| AI usage | [docs/AI_USAGE.md](./docs/AI_USAGE.md) |
| Programme brief | [docs/brief/](./docs/brief/) |

## Known limitations / next steps

- Kafka adapter is scaffolded via Redpanda in Compose; local default is Postgres `event_log`
- PDF storage defaults to local disk (`STORAGE_PATH`); MinIO is Compose-ready but not wired as default
- Redis rate limits fall back to in-process limiter
- Correction reject path and full override UI are minimal
- Not all 11 fault-injection scenarios are automated yet; concurrent approval, import, rule engine, and delivery fallback are
- Demo video (≤2 minutes) is submitted separately via Drive/Loom as required by the brief
