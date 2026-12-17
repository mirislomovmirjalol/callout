-- What follows a person to any club PC: their rooms, sound places and prefs. One JSON document per key
-- (`rooms`, `places`, `prefs`), at most 12 kB each. `at` is set by the server on every write (Unix ms, always
-- larger than the value it replaces), and a writer must name the `at` it last saw (`base`) or it loses.
CREATE TABLE user_data (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key     TEXT NOT NULL,
  v       TEXT NOT NULL,
  at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
);
