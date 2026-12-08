-- Apply ONLY to the independent ai_v2_audit database, never the V2 application DB.
CREATE TABLE public.measurement_events (
 event_id UUID PRIMARY KEY, run_id TEXT NOT NULL, request_id TEXT NOT NULL,
 boot_id UUID NOT NULL, sha TEXT NOT NULL, environment TEXT NOT NULL,
 sequence INTEGER NOT NULL CHECK(sequence>0), kind TEXT NOT NULL,
 counts JSONB NOT NULL, received_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(run_id,request_id,sequence)
);
CREATE INDEX measurement_events_run ON public.measurement_events(run_id,request_id,sequence);
