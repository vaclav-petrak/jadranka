-- Apartmány Jadranka — reservation system schema.
-- Dates are ISO strings 'YYYY-MM-DD' (Europe/Prague calendar days);
-- timestamps are ISO-8601 UTC strings. Stays are half-open [arrival, departure).

CREATE TABLE apartments (
  id    TEXT PRIMARY KEY,          -- 'a1' … 'a6'
  label TEXT NOT NULL,
  sort  INTEGER NOT NULL
);

-- Bookable window per season year (arrival nights must fall inside).
CREATE TABLE season_years (
  year      INTEGER PRIMARY KEY,
  open_from TEXT NOT NULL,
  open_to   TEXT NOT NULL          -- last bookable night
);

-- Price tiers per season year; nights outside every tier cannot be booked.
CREATE TABLE seasons (
  year      INTEGER NOT NULL,
  tier      TEXT NOT NULL,         -- 'low' | 'peak' | 'post'
  label     TEXT NOT NULL,         -- 'Předsezóna' …
  date_from TEXT NOT NULL,         -- inclusive night
  date_to   TEXT NOT NULL,         -- inclusive night
  PRIMARY KEY (year, tier)
);

CREATE TABLE prices (
  apartment_id  TEXT NOT NULL REFERENCES apartments(id),
  year          INTEGER NOT NULL,
  tier          TEXT NOT NULL,
  eur_per_night INTEGER NOT NULL,
  PRIMARY KEY (apartment_id, year, tier)
);

CREATE TABLE reservations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  vs            TEXT UNIQUE,                 -- variable symbol, e.g. '2600017'
  apartment_id  TEXT NOT NULL REFERENCES apartments(id),
  arrival       TEXT NOT NULL,
  departure     TEXT NOT NULL,               -- exclusive (check-out day)
  nights        INTEGER NOT NULL,
  total_eur     INTEGER NOT NULL DEFAULT 0,
  deposit_eur   INTEGER NOT NULL DEFAULT 0,
  name          TEXT NOT NULL DEFAULT '',
  email         TEXT NOT NULL DEFAULT '',
  phone         TEXT NOT NULL DEFAULT '',
  message       TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL,               -- pending|approved|deposit_paid|completed|denied|cancelled|blocked
  source        TEXT NOT NULL DEFAULT 'web', -- web|manual|block
  deposit_due   TEXT,                        -- date
  rate_czk      REAL,                        -- EUR→CZK rate locked at approval
  paid_amount   REAL,
  paid_currency TEXT,                        -- 'EUR' | 'CZK'
  paid_at       TEXT,
  reminded_at   TEXT,                        -- deposit reminder sent
  host_nudged_at TEXT,                       -- host reminder about pending request sent
  host_note     TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  CHECK (departure > arrival)
);
CREATE INDEX reservations_apartment_dates ON reservations (apartment_id, arrival, departure);
CREATE INDEX reservations_status ON reservations (status);

-- Audit log: status changes, notes, emails.
CREATE TABLE events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id),
  at             TEXT NOT NULL,
  kind           TEXT NOT NULL,    -- created|approved|denied|paid|cancelled|edited|note|email|reminder
  actor          TEXT NOT NULL,    -- guest|host|system
  message        TEXT NOT NULL DEFAULT ''
);
CREATE INDEX events_reservation ON events (reservation_id);

-- Every email is stored; in production it is also sent via Resend.
CREATE TABLE outbox (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER,
  kind           TEXT NOT NULL,
  to_addr        TEXT NOT NULL,
  subject        TEXT NOT NULL,
  html           TEXT NOT NULL,
  text           TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  sent_at        TEXT,
  error          TEXT
);

-- Photo galleries. scope = value of a data-photos="…" hook in the HTML.
CREATE TABLE photos (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  scope   TEXT NOT NULL,
  src     TEXT NOT NULL,           -- 'photos/…' (static) or 'media/…' (R2)
  thumb   TEXT,                    -- smaller variant for uploaded photos
  alt     TEXT NOT NULL DEFAULT '',
  sort    INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX photos_scope ON photos (scope, sort);

-- Human-readable labels of photo scopes for the back-office.
CREATE TABLE photo_scopes (
  scope TEXT PRIMARY KEY,
  page  TEXT NOT NULL,
  label TEXT NOT NULL,
  sort  INTEGER NOT NULL
);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
