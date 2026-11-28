-- SkillPass schemas (one database, service-owned schemas)
CREATE SCHEMA IF NOT EXISTS iam;
CREATE SCHEMA IF NOT EXISTS rules;
CREATE SCHEMA IF NOT EXISTS batch;
CREATE SCHEMA IF NOT EXISTS cert;
CREATE SCHEMA IF NOT EXISTS delivery;
CREATE SCHEMA IF NOT EXISTS verify;

-- Shared outbox/inbox pattern per service schema
CREATE TABLE IF NOT EXISTS iam.outbox (
  id UUID PRIMARY KEY,
  topic TEXT NOT NULL,
  partition_key TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS iam.inbox (
  consumer TEXT NOT NULL,
  event_id UUID NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (consumer, event_id)
);

CREATE TABLE IF NOT EXISTS rules.outbox (
  id UUID PRIMARY KEY,
  topic TEXT NOT NULL,
  partition_key TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS rules.inbox (
  consumer TEXT NOT NULL,
  event_id UUID NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (consumer, event_id)
);

CREATE TABLE IF NOT EXISTS batch.outbox (
  id UUID PRIMARY KEY,
  topic TEXT NOT NULL,
  partition_key TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS batch.inbox (
  consumer TEXT NOT NULL,
  event_id UUID NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (consumer, event_id)
);

CREATE TABLE IF NOT EXISTS cert.outbox (
  id UUID PRIMARY KEY,
  topic TEXT NOT NULL,
  partition_key TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS cert.inbox (
  consumer TEXT NOT NULL,
  event_id UUID NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (consumer, event_id)
);

CREATE TABLE IF NOT EXISTS delivery.outbox (
  id UUID PRIMARY KEY,
  topic TEXT NOT NULL,
  partition_key TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS delivery.inbox (
  consumer TEXT NOT NULL,
  event_id UUID NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (consumer, event_id)
);

CREATE TABLE IF NOT EXISTS verify.outbox (
  id UUID PRIMARY KEY,
  topic TEXT NOT NULL,
  partition_key TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS verify.inbox (
  consumer TEXT NOT NULL,
  event_id UUID NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (consumer, event_id)
);

-- IAM
CREATE TABLE IF NOT EXISTS iam.districts (
  id UUID PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS iam.centres (
  id UUID PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  district_id UUID NOT NULL REFERENCES iam.districts(id)
);

CREATE TABLE IF NOT EXISTS iam.users (
  id UUID PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  roles TEXT[] NOT NULL,
  centre_id UUID REFERENCES iam.centres(id),
  district_id UUID REFERENCES iam.districts(id),
  candidate_id TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS iam.delegations (
  id UUID PRIMARY KEY,
  delegator_id UUID NOT NULL REFERENCES iam.users(id),
  delegate_id UUID NOT NULL REFERENCES iam.users(id),
  district_id UUID NOT NULL REFERENCES iam.districts(id),
  valid_from TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS iam.partners (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS iam.partner_api_keys (
  id UUID PRIMARY KEY,
  partner_id UUID NOT NULL REFERENCES iam.partners(id),
  key_hash TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  scopes TEXT[] NOT NULL DEFAULT ARRAY['verify:bulk'],
  rate_per_minute INT NOT NULL DEFAULT 60,
  rate_per_day INT NOT NULL DEFAULT 10000,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS iam.audit_log (
  id UUID PRIMARY KEY,
  actor_id UUID,
  delegated_by UUID,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  reason TEXT,
  correlation_id TEXT,
  request_id TEXT,
  ip TEXT,
  outcome TEXT NOT NULL,
  detail JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Rules
CREATE TABLE IF NOT EXISTS rules.courses (
  id UUID PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rules.course_rule_versions (
  id UUID PRIMARY KEY,
  course_id UUID NOT NULL REFERENCES rules.courses(id),
  version INT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DRAFT','ACTIVE','RETIRED')),
  effective_from TIMESTAMPTZ NOT NULL,
  definition JSONB NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_by UUID,
  published_at TIMESTAMPTZ,
  UNIQUE (course_id, version)
);

-- Batch / workflow
CREATE TABLE IF NOT EXISTS batch.batches (
  id UUID PRIMARY KEY,
  centre_id UUID NOT NULL,
  district_id UUID NOT NULL,
  course_id UUID NOT NULL,
  course_code TEXT NOT NULL,
  state TEXT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  pinned_rule_version_id UUID,
  pinned_rule_version INT,
  import_hash TEXT,
  candidate_count INT NOT NULL DEFAULT 0,
  qualifying_count INT NOT NULL DEFAULT 0,
  requires_quality BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID NOT NULL,
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (centre_id, import_hash)
);

CREATE TABLE IF NOT EXISTS batch.batch_candidates (
  id UUID PRIMARY KEY,
  batch_id UUID NOT NULL REFERENCES batch.batches(id) ON DELETE CASCADE,
  row_number INT NOT NULL,
  candidate_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  attendance_percent NUMERIC(5,2) NOT NULL,
  theory_marks NUMERIC(5,2) NOT NULL,
  practical_marks NUMERIC(5,2),
  qualifies BOOLEAN NOT NULL,
  override_reason TEXT,
  overridden_by UUID,
  evaluation JSONB NOT NULL,
  UNIQUE (batch_id, candidate_id)
);

CREATE TABLE IF NOT EXISTS batch.approvals (
  id UUID PRIMARY KEY,
  batch_id UUID NOT NULL REFERENCES batch.batches(id),
  stage TEXT NOT NULL,
  actor_id UUID NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVE','REJECT','RETURN')),
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (batch_id, stage, actor_id)
);

CREATE TABLE IF NOT EXISTS batch.assignments (
  id UUID PRIMARY KEY,
  batch_id UUID NOT NULL REFERENCES batch.batches(id),
  stage TEXT NOT NULL,
  assignee_id UUID,
  district_id UUID,
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  escalation_level INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS batch.escalations (
  assignment_id UUID NOT NULL,
  escalation_level INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (assignment_id, escalation_level)
);

CREATE TABLE IF NOT EXISTS batch.workflow_config (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

-- Certificates
CREATE TABLE IF NOT EXISTS cert.certificates (
  id UUID PRIMARY KEY,
  certificate_number TEXT UNIQUE NOT NULL,
  opaque_reference TEXT UNIQUE NOT NULL,
  batch_id UUID NOT NULL,
  batch_candidate_id UUID NOT NULL,
  candidate_id TEXT NOT NULL,
  course_id UUID NOT NULL,
  course_code TEXT NOT NULL,
  candidate_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','VALID','CANCELLED','REPLACED')),
  issue_date DATE,
  issuer TEXT NOT NULL DEFAULT 'Navodaya Skills Mission',
  object_key TEXT,
  aggregate_version INT NOT NULL DEFAULT 1,
  replaced_by_certificate_id UUID,
  replaces_certificate_id UUID,
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (batch_id, batch_candidate_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS cert_one_valid_per_candidate_course
  ON cert.certificates (candidate_id, course_id)
  WHERE status = 'VALID';

CREATE TABLE IF NOT EXISTS cert.issuance_jobs (
  id UUID PRIMARY KEY,
  batch_id UUID NOT NULL,
  batch_candidate_id UUID NOT NULL,
  certificate_id UUID REFERENCES cert.certificates(id),
  status TEXT NOT NULL CHECK (status IN ('PENDING','CLAIMED','DONE','FAILED')),
  attempts INT NOT NULL DEFAULT 0,
  lease_until TIMESTAMPTZ,
  worker_id TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (batch_id, batch_candidate_id)
);

CREATE TABLE IF NOT EXISTS cert.correction_requests (
  id UUID PRIMARY KEY,
  certificate_id UUID NOT NULL REFERENCES cert.certificates(id),
  requested_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  decided_by UUID,
  decision_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS cert.status_history (
  id UUID PRIMARY KEY,
  certificate_id UUID NOT NULL REFERENCES cert.certificates(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT,
  actor_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Delivery
CREATE TABLE IF NOT EXISTS delivery.jobs (
  id UUID PRIMARY KEY,
  certificate_id UUID NOT NULL,
  phone TEXT NOT NULL,
  channel_policy TEXT NOT NULL DEFAULT 'WHATSAPP_THEN_SMS',
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS delivery.attempts (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES delivery.jobs(id),
  channel TEXT NOT NULL CHECK (channel IN ('WHATSAPP','SMS')),
  provider_message_id TEXT,
  idempotency_key TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS delivery.callback_inbox (
  id UUID PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_message_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, provider_message_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS delivery_callback_dedupe
  ON delivery.callback_inbox (provider, provider_message_id);

-- Verification projection (rebuildable)
CREATE TABLE IF NOT EXISTS verify.certificate_projection (
  certificate_id UUID PRIMARY KEY,
  certificate_number TEXT UNIQUE NOT NULL,
  opaque_reference TEXT UNIQUE NOT NULL,
  candidate_display_name TEXT NOT NULL,
  course_code TEXT NOT NULL,
  course_name TEXT,
  issue_date DATE,
  issuer TEXT NOT NULL,
  status TEXT NOT NULL,
  replaced_by_opaque_reference TEXT,
  aggregate_version INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS verify.partner_lookups (
  id UUID PRIMARY KEY,
  partner_id UUID NOT NULL,
  certificate_id UUID NOT NULL,
  opaque_reference TEXT NOT NULL,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (partner_id, certificate_id)
);

CREATE TABLE IF NOT EXISTS verify.webhook_subscriptions (
  id UUID PRIMARY KEY,
  partner_id UUID NOT NULL,
  url TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  secret_encrypted TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS verify.webhook_jobs (
  id UUID PRIMARY KEY,
  partner_id UUID NOT NULL,
  event_id UUID NOT NULL,
  subscription_id UUID NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (partner_id, event_id)
);

CREATE INDEX IF NOT EXISTS batch_state_idx ON batch.batches(state);
CREATE INDEX IF NOT EXISTS batch_district_idx ON batch.batches(district_id, state);
CREATE INDEX IF NOT EXISTS cert_jobs_status_idx ON cert.issuance_jobs(status, lease_until);
CREATE INDEX IF NOT EXISTS verify_opaque_idx ON verify.certificate_projection(opaque_reference);
