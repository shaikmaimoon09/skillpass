CREATE TABLE IF NOT EXISTS public.event_log (
  seq BIGSERIAL PRIMARY KEY,
  topic TEXT NOT NULL,
  partition_key TEXT NOT NULL,
  event_id UUID NOT NULL UNIQUE,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.consumer_offsets (
  consumer_group TEXT PRIMARY KEY,
  last_seq BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS event_log_topic_seq ON public.event_log(topic, seq);
