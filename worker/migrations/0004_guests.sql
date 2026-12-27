-- What the host adds to a guest. Guests themselves are derived from reservations
-- (src/guests.ts): guest_key = 'e:<email>', else 'p:<phone>', else 'r:<reservation id>'.
CREATE TABLE guest_profiles (
  guest_key   TEXT PRIMARY KEY,
  nationality TEXT,                       -- ISO country code set by the host; NULL = estimate from the phone prefix
  note        TEXT NOT NULL DEFAULT '',
  updated_at  TEXT NOT NULL
);
