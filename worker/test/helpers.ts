import { env } from 'cloudflare:workers';

/** A season year that is always in the future, so tests don't expire. */
export const Y = new Date().getFullYear() + 1;
export const d = (md: string) => `${Y}-${md}`;

export async function seed() {
  const db = env.DB;
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO apartments (id, label, sort) VALUES ('a1', 'Apartmán 1', 0), ('a3', 'Apartmán 3', 2)"),
    db.prepare('INSERT OR IGNORE INTO season_years (year, open_from, open_to) VALUES (?, ?, ?)').bind(Y, d('05-15'), d('10-31')),
    db.prepare(`INSERT OR IGNORE INTO seasons (year, tier, label, date_from, date_to) VALUES
      (?1, 'low', 'Předsezóna', ?2, ?3), (?1, 'peak', 'Hlavní sezóna', ?4, ?5), (?1, 'post', 'Posezóna', ?6, ?7)`)
      .bind(Y, d('05-01'), d('06-30'), d('07-01'), d('09-03'), d('09-04'), d('10-31')),
    db.prepare(`INSERT OR IGNORE INTO prices (apartment_id, year, tier, eur_per_night) VALUES
      ('a1', ?1, 'low', 90), ('a1', ?1, 'peak', 130), ('a1', ?1, 'post', 90),
      ('a3', ?1, 'low', 120), ('a3', ?1, 'peak', 180), ('a3', ?1, 'post', 120)`).bind(Y),
    db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES
      ('host_email', 'host@example.test'), ('deposit_pct', '50'), ('deposit_days', '14'), ('eur_czk', '25'),
      ('account_holder', 'Test'), ('iban_eur', 'CZ6508000000192000145399'), ('iban_czk', 'CZ6508000000192000145399')`),
    db.prepare("INSERT OR IGNORE INTO photo_scopes (scope, page, label, sort) VALUES ('a1', 'apartman-1.html', 'Apartmán 1', 0)"),
  ]);
}

export const guest = (over: Record<string, unknown> = {}) => ({
  apartmentId: 'a1', from: d('07-03'), to: d('07-10'),
  name: 'Jana Testová', email: 'jana@example.test', phone: '+420 777 111 222', consent: true, ...over,
});
