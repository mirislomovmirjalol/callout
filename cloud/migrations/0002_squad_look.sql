-- A squad's card: one of the design's object colours and one glyph.
ALTER TABLE squads ADD COLUMN color TEXT NOT NULL DEFAULT 'violet';
ALTER TABLE squads ADD COLUMN glyph TEXT NOT NULL DEFAULT 'bolt';
