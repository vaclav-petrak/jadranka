// Guest list. There is no guest record: stays are grouped by email, or by phone when
// there is no email. The host's own additions (nationality, note) are in guest_profiles.
import type { Reservation } from './env';
import { nowIso } from './dates';
import { COUNTRIES, compactPhone, phoneCountry } from './phone';

export function guestKey(r: Pick<Reservation, 'id' | 'email' | 'phone'>): string {
  const email = r.email.trim().toLowerCase();
  if (email) return `e:${email}`;
  const phone = compactPhone(r.phone);
  return phone ? `p:${phone}` : `r:${r.id}`;
}

interface Profile { guest_key: string; nationality: string | null; note: string }

/** Everyone who stayed or is coming; open requests, denied and cancelled stays are left out. */
export async function listGuests(db: D1Database, today: string) {
  const [res, prof] = await db.batch([
    db.prepare(`SELECT * FROM reservations WHERE status IN ('approved', 'deposit_paid', 'completed') ORDER BY arrival`),
    db.prepare('SELECT guest_key, nationality, note FROM guest_profiles'),
  ]);
  const profiles = new Map((prof.results as unknown as Profile[]).map(p => [p.guest_key, p]));
  const groups = new Map<string, Reservation[]>();
  for (const r of res.results as unknown as Reservation[]) {
    const key = guestKey(r);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([key, stays]) => {
    const latest = <K extends 'name' | 'email' | 'phone'>(k: K) => [...stays].reverse().find(r => r[k])?.[k] ?? '';
    const phone = latest('phone');
    const estimate = phoneCountry(phone);
    const profile = profiles.get(key);
    const past = stays.filter(r => r.departure <= today);
    return {
      key, name: latest('name'), email: latest('email'), phone, lang: stays[stays.length - 1].lang,
      nationality: profile?.nationality ?? estimate,
      nationality_estimate: estimate,
      nationality_set: !!profile?.nationality,
      note: profile?.note ?? '',
      past_count: past.length,
      past_total_eur: past.reduce((sum, r) => sum + r.total_eur, 0),
      stays: stays.map(r => ({
        id: r.id, apartment_id: r.apartment_id, arrival: r.arrival, departure: r.departure,
        total_eur: r.total_eur, status: r.status, past: r.departure <= today,
      })),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'cs'));
}

export const isCountry = (v: unknown): v is string => typeof v === 'string' && COUNTRIES.includes(v);

export async function saveProfile(db: D1Database, key: string, nationality: string | null, note: string) {
  await db.prepare(
    `INSERT INTO guest_profiles (guest_key, nationality, note, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(guest_key) DO UPDATE SET nationality = excluded.nationality, note = excluded.note, updated_at = excluded.updated_at`,
  ).bind(key, nationality, note, nowIso()).run();
}

/** A corrected email/phone changes the guest's key: carry the note and nationality over. */
export async function moveProfile(db: D1Database, before: Reservation, after: Reservation) {
  const from = guestKey(before), to = guestKey(after);
  if (from === to) return;
  await db.prepare(
    `INSERT OR IGNORE INTO guest_profiles (guest_key, nationality, note, updated_at)
     SELECT ?, nationality, note, updated_at FROM guest_profiles WHERE guest_key = ?`,
  ).bind(to, from).run();
  const { results } = await db.prepare('SELECT id, email, phone FROM reservations').all<Pick<Reservation, 'id' | 'email' | 'phone'>>();
  if (!results.some(r => guestKey(r) === from)) await db.prepare('DELETE FROM guest_profiles WHERE guest_key = ?').bind(from).run();
}
