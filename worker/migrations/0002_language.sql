-- English version of the site: the guest's language drives the language of guest emails,
-- and photos get an English caption (falls back to the Czech one when empty).
ALTER TABLE reservations ADD COLUMN lang TEXT NOT NULL DEFAULT 'cs';   -- 'cs' | 'en'
ALTER TABLE photos ADD COLUMN alt_en TEXT NOT NULL DEFAULT '';
