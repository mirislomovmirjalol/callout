-- How many new players got through each step, per day (UTC). Only numbers: no id, IP or cookie is kept.
-- Steps: opened, shared (screen), scanned (phone code), replay (saw a replay on the phone), back (came back another day).
CREATE TABLE counts (
  day  TEXT NOT NULL,
  step TEXT NOT NULL,
  n    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, step)
);
