-- A person's circle: one of the design's object colours and one glyph. NULL until they pick (a new account is asked once).
ALTER TABLE users ADD COLUMN color TEXT;
ALTER TABLE users ADD COLUMN glyph TEXT;
