BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

DO $$
BEGIN
  IF current_database() <> 'chat_v2_development' THEN
    RAISE EXCEPTION 'This migration requires the isolated chat_v2_development database';
  END IF;
END;
$$;

CREATE TABLE public.chat_v2_guard (
  id smallint PRIMARY KEY CONSTRAINT chat_v2_guard_singleton CHECK (id = 1)
);

CREATE TABLE public.chat_v2_rooms (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text COLLATE "C" NOT NULL CONSTRAINT chat_v2_rooms_name_length CHECK (char_length(name) BETWEEN 1 AND 50),
  password_hash text NOT NULL CONSTRAINT chat_v2_rooms_password_hash_nonempty CHECK (password_hash <> ''),
  created_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  ended_at timestamptz,
  end_reason text,
  next_message_seq bigint NOT NULL DEFAULT 0 CONSTRAINT chat_v2_rooms_next_seq CHECK (next_message_seq >= 0),
  CONSTRAINT chat_v2_rooms_duration CHECK (
    CASE WHEN isfinite(created_at) AND isfinite(ends_at) THEN
      ends_at - created_at BETWEEN interval '1 minute' AND interval '60 minutes'
      AND EXTRACT(EPOCH FROM ends_at - created_at) % 60 = 0
    ELSE false END
  ),
  CONSTRAINT chat_v2_rooms_end_reason CHECK (end_reason IN ('expired', 'admin')),
  CONSTRAINT chat_v2_rooms_end_pair CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);

CREATE TABLE public.chat_v2_seats (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id bigint NOT NULL REFERENCES public.chat_v2_rooms(id) ON DELETE RESTRICT,
  slot smallint NOT NULL CONSTRAINT chat_v2_seats_slot CHECK (slot BETWEEN 1 AND 5),
  token_hash bytea NOT NULL UNIQUE CONSTRAINT chat_v2_seats_token_length CHECK (octet_length(token_hash) = 32),
  generation bigint NOT NULL CONSTRAINT chat_v2_seats_generation CHECK (generation >= 1),
  joined_at timestamptz NOT NULL,
  released_at timestamptz,
  UNIQUE (room_id, id)
);

CREATE TABLE public.chat_v2_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id bigint NOT NULL REFERENCES public.chat_v2_rooms(id) ON DELETE RESTRICT,
  seat_id bigint NOT NULL,
  seq bigint NOT NULL CONSTRAINT chat_v2_messages_seq CHECK (seq > 0),
  body text NOT NULL CONSTRAINT chat_v2_messages_body_length CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL,
  CONSTRAINT chat_v2_messages_room_seat_fk FOREIGN KEY (room_id, seat_id)
    REFERENCES public.chat_v2_seats(room_id, id) ON DELETE RESTRICT,
  UNIQUE (room_id, seq)
);

CREATE TABLE public.chat_v2_password_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id bigint NOT NULL REFERENCES public.chat_v2_rooms(id) ON DELETE RESTRICT,
  source_hash bytea NOT NULL CONSTRAINT chat_v2_attempts_source_length CHECK (octet_length(source_hash) = 32),
  failed_at timestamptz NOT NULL
);

CREATE INDEX chat_v2_rooms_pending_end_idx ON public.chat_v2_rooms (ends_at) WHERE ended_at IS NULL;
CREATE INDEX chat_v2_rooms_pending_name_idx ON public.chat_v2_rooms (name) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX chat_v2_seats_active_slot_idx ON public.chat_v2_seats (room_id, slot) WHERE released_at IS NULL;
CREATE INDEX chat_v2_seats_active_room_idx ON public.chat_v2_seats (room_id) WHERE released_at IS NULL;
CREATE INDEX chat_v2_messages_history_idx ON public.chat_v2_messages (room_id, created_at DESC, id DESC);
CREATE INDEX chat_v2_attempts_window_idx ON public.chat_v2_password_attempts (room_id, source_hash, failed_at);

INSERT INTO public.chat_v2_guard (id) VALUES (1);
COMMIT;
