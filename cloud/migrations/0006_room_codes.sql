-- A six-digit code per open room, to say aloud ("join 482 913"). Valid for 24 hours, renewed whenever it is asked for
-- again. Only the room name is kept: no account, IP or cookie.
CREATE TABLE room_codes (
  code       TEXT PRIMARY KEY,
  room       TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX room_codes_expires ON room_codes (expires_at);
