-- Callout accounts. Times are Unix milliseconds. Secrets (session tokens, poll keys, QR codes, invite codes,
-- friend codes, challenges) are stored only as SHA-256 hex.

CREATE TABLE users (
  id          TEXT PRIMARY KEY,           -- public id, 10 chars
  name        TEXT NOT NULL,
  invisible   INTEGER NOT NULL DEFAULT 0, -- 1: friends never see me online
  friend_code_hash TEXT,                  -- hash of the code others use to add me; resettable
  created_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX users_friend_code ON users(friend_code_hash);

-- One row per way of signing in. `data` is provider specific (a passkey keeps its public key and counter).
CREATE TABLE identities (
  provider    TEXT NOT NULL,              -- 'telegram' | 'google' | 'passkey' | 'test'
  provider_id TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data        TEXT,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_id)
);
CREATE INDEX identities_user ON identities(user_id);

-- A signed-in browser or phone. `kind` 'phone' = personal (one year, renewed), 'pc' = club PC (fixed 12 h).
CREATE TABLE devices (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  kind        TEXT NOT NULL,
  label       TEXT NOT NULL,              -- "Chrome on Windows"
  city        TEXT NOT NULL DEFAULT '',
  via         TEXT NOT NULL,              -- 'provider' | 'qr'
  created_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX devices_user ON devices(user_id);
CREATE INDEX devices_expiry ON devices(expires_at);

CREATE TABLE squads (
  id          TEXT PRIMARY KEY,           -- the room is "sq-" || id
  name        TEXT NOT NULL,
  owner_id    TEXT NOT NULL REFERENCES users(id),
  locked      INTEGER NOT NULL DEFAULT 0,
  invite_hash TEXT UNIQUE,
  invite_expires INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX squads_owner ON squads(owner_id);

CREATE TABLE squad_members (
  squad_id    TEXT NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL,              -- 'host' | 'guest'
  joined_at   INTEGER NOT NULL,
  PRIMARY KEY (squad_id, user_id)
);
CREATE INDEX squad_members_user ON squad_members(user_id);

-- Directed rows: what `user_id` has with `other_id`.
-- status: 'out' (I asked), 'in' (they asked), 'friend', 'blocked' (I blocked them).
CREATE TABLE friendships (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  other_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, other_id)
);

-- QR sign-in of a club PC. status: pending | approved | denied | claimed.
CREATE TABLE login_requests (
  id          TEXT PRIMARY KEY,           -- public to the PC only (names its notification socket)
  poll_hash   TEXT NOT NULL,
  code_hash   TEXT NOT NULL UNIQUE,
  match_num   INTEGER NOT NULL,
  status      TEXT NOT NULL,
  approver_id TEXT,
  label       TEXT NOT NULL,
  city        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  code_expires INTEGER NOT NULL,          -- the QR lives 60 s, refreshable
  hard_expires INTEGER NOT NULL,          -- the whole request, however often refreshed
  refreshes   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX login_requests_expiry ON login_requests(hard_expires);

-- Short-lived single-use state: OAuth state/nonce/PKCE verifier, passkey challenges.
CREATE TABLE challenges (
  id_hash     TEXT PRIMARY KEY,
  purpose     TEXT NOT NULL,
  data        TEXT NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX challenges_expiry ON challenges(expires_at);
