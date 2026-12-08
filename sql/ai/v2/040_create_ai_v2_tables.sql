-- TASK-V2-02 / DES-V2-16..19: apply only to the verified isolated database.
-- Existing V2 tables must be inspected, never dropped or silently reused.
-- No V1 migration, fixtures, or automatic application on server startup.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '10s';

CREATE TABLE public.ai_conversations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title TEXT NOT NULL
    CONSTRAINT ai_conversations_title_length_chk
    CHECK (char_length(title) BETWEEN 1 AND 40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processing_token UUID,
  processing_expires_at TIMESTAMPTZ,
  CONSTRAINT ai_conversations_processing_pair_chk CHECK (
    (processing_token IS NULL AND processing_expires_at IS NULL)
    OR (processing_token IS NOT NULL AND processing_expires_at IS NOT NULL)
  )
);

CREATE TABLE public.ai_conversation_turns (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id BIGINT NOT NULL
    CONSTRAINT ai_conversation_turns_conversation_fk
    REFERENCES public.ai_conversations(id) ON DELETE RESTRICT,
  prompt TEXT NOT NULL
    CONSTRAINT ai_conversation_turns_prompt_length_chk
    CHECK (char_length(prompt) BETWEEN 1 AND 2000 AND char_length(btrim(prompt)) > 0),
  response_text TEXT NOT NULL
    CONSTRAINT ai_conversation_turns_response_nonempty_chk
    CHECK (char_length(btrim(response_text)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_ai_conversations_created
  ON public.ai_conversations (created_at DESC, id DESC);
CREATE INDEX idx_ai_conversation_turns_history
  ON public.ai_conversation_turns (conversation_id, created_at DESC, id DESC);

-- Unicode normalization (including U+200B) remains an application concern.
-- Display/context limits never delete stored turns.
COMMIT;
