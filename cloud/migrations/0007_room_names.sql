-- A word name per open room ("billz", "squad-of-tash"), to say aloud and type instead of a code. Valid for 24 hours from
-- the last time the room used it (the app asks again while somebody is in the room); then it is free for anybody.
-- Only the room name is kept: no account, IP or cookie. One name per room, one room per name.
CREATE TABLE room_names (
  name       TEXT PRIMARY KEY,
  room       TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX room_names_expires ON room_names (expires_at);
