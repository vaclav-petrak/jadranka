// Reservation lifecycle: creation (with atomic overlap check), status transitions,
// and the emails that go with them.
import type { Env, Lang, Reservation, Status } from './env';
import { ACTIVE_STATUSES } from './env';
import { addDays, nowIso, todayPrague } from './dates';
import { depositFor, loadPricing, quote } from './pricing';
import { loadSettings } from './settings';
import { sendMail } from './email';
import * as T from './emails';
import { moveProfile } from './guests';
import { expIn, signLink } from './tokens';

const ACTIVE_SQL = ACTIVE_STATUSES.map(s => `'${s}'`).join(', ');

export class ReservationError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export async function getReservation(db: D1Database, id: number): Promise<Reservation | null> {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').bind(id).first<Reservation>();
}

async function apartmentLabel(db: D1Database, id: string) {
  const row = await db.prepare('SELECT label FROM apartments WHERE id = ?').bind(id).first<{ label: string }>();
  return row?.label ?? id;
}

export async function logEvent(db: D1Database, id: number, kind: string, actor: string, message = '') {
  await db.prepare('INSERT INTO events (reservation_id, at, kind, actor, message) VALUES (?, ?, ?, ?, ?)')
    .bind(id, nowIso(), kind, actor, message).run();
}

/** Occupied stays of one apartment (half-open ranges), for the public calendar. */
export async function occupied(db: D1Database, apartmentId: string, from: string) {
  const { results } = await db.prepare(
    `SELECT arrival, departure FROM reservations
     WHERE apartment_id = ? AND status IN (${ACTIVE_SQL}) AND departure > ?
     ORDER BY arrival`,
  ).bind(apartmentId, from).all<{ arrival: string; departure: string }>();
  return results;
}

export async function hasOverlap(db: D1Database, apartmentId: string, arrival: string, departure: string, exceptId = 0) {
  const row = await db.prepare(
    `SELECT id FROM reservations WHERE apartment_id = ? AND status IN (${ACTIVE_SQL})
     AND arrival < ? AND departure > ? AND id != ? LIMIT 1`,
  ).bind(apartmentId, departure, arrival, exceptId).first();
  return !!row;
}

// ---------------------------------------------------------------------------
// Creation

export interface NewReservation {
  apartment_id: string;
  arrival: string;
  departure: string;
  name?: string;
  email?: string;
  phone?: string;
  message?: string;
  status: Status;           // 'pending' for web; manual bookings may start later in the flow
  source: 'web' | 'manual' | 'block';
  total_eur?: number;       // manual override
  host_note?: string;
  lang?: Lang;              // language of guest emails
}

export async function createReservation(env: Env, input: NewReservation, actor: string): Promise<Reservation> {
  const db = env.DB;
  const settings = await loadSettings(db);
  let nights: number, total: number;
  const cfg = await loadPricing(db);
  const q = quote(cfg, input.apartment_id, input.arrival, input.departure);
  if (input.source === 'web') {
    if (!q.ok) throw new ReservationError(q.error);
    if (input.arrival < todayPrague()) throw new ReservationError('Příjezd nemůže být v minulosti.');
    nights = q.nights; total = q.total;
  } else {
    if (!cfg.apartments.some(a => a.id === input.apartment_id)) throw new ReservationError('Neznámý apartmán.');
    if (input.departure <= input.arrival) throw new ReservationError('Odjezd musí být po příjezdu.');
    nights = Math.round((Date.parse(input.departure) - Date.parse(input.arrival)) / 86_400_000);
    // Manual bookings may be far ahead, before the price list for that year exists:
    // then the host enters the total by hand.
    if (input.source === 'manual' && input.total_eur === undefined && !q.ok) {
      throw new ReservationError('Pro tento termín zatím není ceník — zadejte prosím cenu celkem ručně.');
    }
    total = input.total_eur ?? (q.ok ? q.total : 0);
  }
  const deposit = input.source === 'block' ? 0 : depositFor(total, settings.deposit_pct);
  const now = nowIso();
  const isApproved = input.status === 'approved' || input.status === 'deposit_paid';

  // Single statement: the insert only happens when no active stay overlaps.
  const row = await db.prepare(
    `INSERT INTO reservations (apartment_id, arrival, departure, nights, total_eur, deposit_eur,
       name, email, phone, message, status, source, deposit_due, rate_czk, rate_date, host_note, lang, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM reservations WHERE apartment_id = ? AND status IN (${ACTIVE_SQL})
       AND arrival < ? AND departure > ?)
     RETURNING id`,
  ).bind(
    input.apartment_id, input.arrival, input.departure, nights, total, deposit,
    input.name ?? '', input.email ?? '', input.phone ?? '', input.message ?? '',
    input.status, input.source,
    isApproved ? addDays(todayPrague(), settings.deposit_days) : null,
    isApproved ? settings.eur_czk : null,
    isApproved ? settings.eur_czk_date || null : null,
    input.host_note ?? '', input.lang ?? 'cs', now, now,
    input.apartment_id, input.departure, input.arrival,
  ).first<{ id: number }>();
  if (!row) throw new ReservationError('Vybraný termín je již obsazený.', 409);

  const vs = `${input.arrival.slice(2, 4)}${String(row.id).padStart(5, '0')}`;
  await db.prepare('UPDATE reservations SET vs = ? WHERE id = ?').bind(vs, row.id).run();
  await logEvent(db, row.id, 'created', actor,
    input.source === 'block' ? 'Blokace termínu' : input.source === 'manual' ? 'Ručně zadaná rezervace' : 'Poptávka z webu');
  return (await getReservation(db, row.id))!;
}

// ---------------------------------------------------------------------------
// Emails

export async function mailCtx(env: Env, r: Reservation): Promise<T.MailCtx> {
  return { r, apartmentLabel: await apartmentLabel(env.DB, r.apartment_id), settings: await loadSettings(env.DB), siteUrl: env.SITE_URL };
}

export async function hostLinks(env: Env, r: Reservation): Promise<T.HostLinks> {
  const exp = expIn(14);
  return {
    approve: `${env.SITE_URL}/r/${await signLink(env.LINK_SECRET, { id: r.id, a: 'approve', exp })}`,
    deny: `${env.SITE_URL}/r/${await signLink(env.LINK_SECRET, { id: r.id, a: 'deny', exp })}`,
    admin: `${env.SITE_URL}/admin/#r=${r.id}`,
  };
}

export async function paymentLinks(env: Env, r: Reservation): Promise<T.PaymentLinks> {
  const s = await loadSettings(env.DB);
  const exp = expIn(400);
  return {
    qrEur: s.iban_eur && s.account_holder ? `${env.SITE_URL}/qr/${await signLink(env.LINK_SECRET, { id: r.id, a: 'qr-eur', exp })}.gif` : null,
    qrCzk: s.iban_czk ? `${env.SITE_URL}/qr/${await signLink(env.LINK_SECRET, { id: r.id, a: 'qr-czk', exp })}.gif` : null,
  };
}

export type MailKind = 'guest_received' | 'host_new' | 'host_nudge' | 'guest_approved' | 'guest_denied'
  | 'guest_deposit_reminder' | 'guest_paid' | 'guest_cancelled';

export async function notify(env: Env, r: Reservation, kind: MailKind, hostMessage = '') {
  const c = await mailCtx(env, r);
  let content: T.MailContent;
  let to = r.email;
  switch (kind) {
    case 'guest_received': content = T.guestReceived(c); break;
    case 'host_new': content = T.hostNew(c, await hostLinks(env, r)); to = c.settings.host_email; break;
    case 'host_nudge': content = T.hostNew(c, await hostLinks(env, r), { reminder: true }); to = c.settings.host_email; break;
    case 'guest_approved': content = T.guestApproved(c, await paymentLinks(env, r), hostMessage); break;
    case 'guest_denied': content = T.guestDenied(c, hostMessage); break;
    case 'guest_deposit_reminder': content = T.guestDepositReminder(c, await paymentLinks(env, r)); break;
    case 'guest_paid': content = T.guestPaid(c); break;
    case 'guest_cancelled': content = T.guestCancelled(c, hostMessage); break;
  }
  return sendMail(env, { kind, to, reservationId: r.id, ...content });
}

// ---------------------------------------------------------------------------
// Transitions. Each UPDATE is guarded by the expected current status, so
// repeating an action (double click, second email link) is harmless.

async function transition(db: D1Database, id: number, from: Status[], set: string, binds: unknown[]) {
  const res = await db.prepare(
    `UPDATE reservations SET ${set}, updated_at = ? WHERE id = ? AND status IN (${from.map(() => '?').join(', ')})`,
  ).bind(...binds, nowIso(), id, ...from).run();
  return res.meta.changes > 0;
}

async function requireTransition(db: D1Database, id: number, ok: boolean) {
  const r = await getReservation(db, id);
  if (!r) throw new ReservationError('Rezervace neexistuje.', 404);
  if (!ok) throw new ReservationError(`Akci nelze provést — rezervace je ve stavu „${STATUS_LABELS[r.status]}“.`, 409);
  return r;
}

export const STATUS_LABELS: Record<Status, string> = {
  pending: 'čeká na potvrzení',
  approved: 'potvrzeno, čeká na zálohu',
  deposit_paid: 'záloha zaplacena',
  completed: 'proběhlo',
  denied: 'zamítnuto',
  cancelled: 'zrušeno',
  blocked: 'blokováno',
};

export async function approve(env: Env, id: number, actor: string, message = '', sendEmail = true) {
  const s = await loadSettings(env.DB);
  const ok = await transition(env.DB, id, ['pending'], 'status = ?, deposit_due = ?, rate_czk = ?, rate_date = ?',
    ['approved', addDays(todayPrague(), s.deposit_days), s.eur_czk, s.eur_czk_date || null]);
  const r = await requireTransition(env.DB, id, ok);
  await logEvent(env.DB, id, 'approved', actor, message);
  if (sendEmail) await notify(env, r, 'guest_approved', message);
  return r;
}

export async function deny(env: Env, id: number, actor: string, message = '', sendEmail = true) {
  const ok = await transition(env.DB, id, ['pending'], 'status = ?', ['denied']);
  const r = await requireTransition(env.DB, id, ok);
  await logEvent(env.DB, id, 'denied', actor, message);
  if (sendEmail) await notify(env, r, 'guest_denied', message);
  return r;
}

export async function markPaid(env: Env, id: number, actor: string,
  p: { amount: number; currency: 'EUR' | 'CZK'; date: string }, sendEmail = true) {
  const ok = await transition(env.DB, id, ['approved'], 'status = ?, paid_amount = ?, paid_currency = ?, paid_at = ?',
    ['deposit_paid', p.amount, p.currency, p.date]);
  const r = await requireTransition(env.DB, id, ok);
  await logEvent(env.DB, id, 'paid', actor, `${p.amount} ${p.currency} (${p.date})`);
  if (sendEmail) await notify(env, r, 'guest_paid');
  return r;
}

export async function cancel(env: Env, id: number, actor: string, message = '', sendEmail = true) {
  const ok = await transition(env.DB, id, ['pending', 'approved', 'deposit_paid', 'blocked'], 'status = ?', ['cancelled']);
  const r = await requireTransition(env.DB, id, ok);
  await logEvent(env.DB, id, 'cancelled', actor, message);
  if (sendEmail && r.source !== 'block' && r.email) await notify(env, r, 'guest_cancelled', message);
  return r;
}

/** Free-form email from the host to the guest, logged in the reservation history. */
export async function messageGuest(env: Env, id: number, actor: string, subject: string, text: string) {
  const r = await getReservation(env.DB, id);
  if (!r) throw new ReservationError('Rezervace neexistuje.', 404);
  if (!r.email) throw new ReservationError('Rezervace nemá e-mail hosta.');
  if (!text.trim()) throw new ReservationError('Napište text zprávy.');
  const c = await mailCtx(env, r);
  const content = T.guestMessage(c, subject.trim(), text.trim());
  await logEvent(env.DB, id, 'message', actor, text.trim());
  return sendMail(env, { kind: 'guest_message', to: r.email, reservationId: r.id, ...content });
}

export interface Edit {
  apartment_id?: string; arrival?: string; departure?: string; total_eur?: number; lang?: Lang;
  deposit_eur?: number; deposit_due?: string | null;
  name?: string; email?: string; phone?: string; host_note?: string;
}

export async function editReservation(env: Env, id: number, actor: string, e: Edit) {
  const r = await getReservation(env.DB, id);
  if (!r) throw new ReservationError('Rezervace neexistuje.', 404);
  const next = { ...r, ...Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined)) } as Reservation;
  if (next.departure <= next.arrival) throw new ReservationError('Odjezd musí být po příjezdu.');
  const datesChanged = next.apartment_id !== r.apartment_id || next.arrival !== r.arrival || next.departure !== r.departure;
  if (datesChanged && ACTIVE_STATUSES.includes(r.status)
      && await hasOverlap(env.DB, next.apartment_id, next.arrival, next.departure, id)) {
    throw new ReservationError('Nový termín koliduje s jinou rezervací.', 409);
  }
  if (datesChanged) {
    next.nights = Math.round((Date.parse(next.departure) - Date.parse(next.arrival)) / 86_400_000);
    if (e.total_eur === undefined && r.source !== 'block') {
      const q = quote(await loadPricing(env.DB), next.apartment_id, next.arrival, next.departure);
      if (q.ok) next.total_eur = q.total;
    }
  }
  if (e.deposit_eur === undefined && next.total_eur !== r.total_eur && r.status !== 'deposit_paid' && r.source !== 'block') {
    next.deposit_eur = depositFor(next.total_eur, (await loadSettings(env.DB)).deposit_pct);
  }
  // The overlap check above and this update are separate statements; with a single
  // host editing at a time that is acceptable.
  await env.DB.prepare(
    `UPDATE reservations SET apartment_id = ?, arrival = ?, departure = ?, nights = ?, total_eur = ?, deposit_eur = ?,
       deposit_due = ?, name = ?, email = ?, phone = ?, host_note = ?, lang = ?, updated_at = ? WHERE id = ?`,
  ).bind(next.apartment_id, next.arrival, next.departure, next.nights, next.total_eur, next.deposit_eur,
    next.deposit_due, next.name, next.email, next.phone, next.host_note, next.lang, nowIso(), id).run();
  await moveProfile(env.DB, r, next);
  const changes = Object.keys(e).filter(k => (e as Record<string, unknown>)[k] !== undefined
    && (e as Record<string, unknown>)[k] !== (r as unknown as Record<string, unknown>)[k]);
  if (changes.length) await logEvent(env.DB, id, 'edited', actor, `Změněno: ${changes.join(', ')}`);
  return (await getReservation(env.DB, id))!;
}
