BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

CREATE TABLE public.chat_rooms (
  room_id text PRIMARY KEY,
  last_message_seq bigint NOT NULL DEFAULT 0 CHECK (last_message_seq >= 0)
);

CREATE TABLE public.chat_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id text NOT NULL REFERENCES public.chat_rooms(room_id) ON DELETE RESTRICT,
  room_seq bigint NOT NULL CHECK (room_seq > 0),
  user_name text NOT NULL CHECK (
    char_length(user_name) BETWEEN 1 AND 30 AND btrim(user_name) = user_name
  ),
  comment text NOT NULL CHECK (
    char_length(comment) BETWEEN 1 AND 1000 AND btrim(comment) = comment
  ),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (room_id, room_seq)
);

CREATE INDEX idx_chat_messages_history
  ON public.chat_messages (room_id, created_at DESC, id DESC);

CREATE TABLE public.chat_seats (
  room_id text NOT NULL REFERENCES public.chat_rooms(room_id) ON DELETE RESTRICT,
  seat_no smallint NOT NULL CHECK (seat_no BETWEEN 1 AND 5),
  owner_token uuid NOT NULL UNIQUE,
  instance_id uuid NOT NULL,
  socket_id text NOT NULL,
  acquired_at timestamptz(3) NOT NULL,
  expires_at timestamptz(3) NOT NULL CHECK (expires_at > acquired_at),
  PRIMARY KEY (room_id, seat_no),
  UNIQUE (instance_id, socket_id)
);

CREATE INDEX idx_chat_seats_expiry ON public.chat_seats (room_id, expires_at);

INSERT INTO public.chat_rooms (room_id) VALUES ('general');
COMMIT;
