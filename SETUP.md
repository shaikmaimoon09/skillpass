# SETUP

## Prerequisites

- Node.js 20+
- pnpm 9+ (`corepack enable && corepack prepare pnpm@9.15.0 --activate`)
- PostgreSQL 14+ (local or Docker)
- Optional: Docker Compose for full stack (Redis, Redpanda, MinIO, all services)

## Local Postgres (this workspace)

`.env` is preconfigured for:

`DATABASE_URL=postgresql://postgres:Qwerty%401@localhost:5432/mydbhir`

Create DB if needed:

```bash
node scripts/create-db.mjs
```

## Fresh clone → running system

```bash
cd skillpass
pnpm install
pnpm db:migrate
pnpm seed:demo
pnpm --filter @skillpass/platform build
pnpm --filter @skillpass/platform dev
```

In another terminal:

```bash
pnpm --filter @skillpass/web dev
```

Open http://localhost:5173

### Demo login

| Email | Role |
|---|---|
| centre@skillpass.local | Centre |
| district1@skillpass.local | District |
| district2@skillpass.local | District |
| quality@skillpass.local | Quality |
| state@skillpass.local | State |

Password: `Password1!`

### Happy path

1. Sign in as centre → upload `fixtures/sample-batch.xlsx` (or create via Excel with headers `candidateId,fullName,phone,attendancePercent,theoryMarks,practicalMarks`)
2. Submit batch
3. Sign in as district1 → Approve; district2 → Approve
4. If batch ≥ 50 rows, quality approves; else state approves
5. Wait for certificate worker; verify via public page / QR opaque reference
6. Partner bulk check with `x-api-key: sp_demo_partner_key_0001`

### Tests

```bash
pnpm test:unit
pnpm demo:verify
```

### Service isolation demo

With the stack running:

```bash
# stop batch service process, or in Compose:
docker compose stop batch-service
pnpm demo:verify
docker compose start batch-service
```

Verification continues from its own projection/schema.
