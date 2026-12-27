// Back-office JSON API (/api/admin/*). Authentication happens in index.ts.
import { Hono } from 'hono';
import type { Env, Reservation, Status } from './env';
import { asLang } from './env';
import { defaultMessageSubject } from './emails';
import { isDev } from './env';
import { addDays, isIsoDate, todayPrague } from './dates';
import { loadPricing } from './pricing';
import { storno } from './storno';
import { EDITABLE_SETTINGS, loadSettings, saveSettings } from './settings';
import { depositCzk, rateInfo } from './payments';
import { COUNTRIES, PHONE_ERROR, validPhone } from './phone';
import { isCountry, listGuests, saveProfile } from './guests';
import * as R from './reservations';

type Ctx = { Bindings: Env; Variables: { admin: string } };
export const admin = new Hono<Ctx>();

admin.onError((err, c) => {
  if (err instanceof R.ReservationError) return c.json({ error: err.message }, err.status as 400);
  console.error(err);
  return c.json({ error: 'Interní chyba serveru.' }, 500);
});

/** "Today" — overridable in dev (?today=YYYY-MM-DD) for testing time-dependent views. */
const today = (c: { env: Env; req: { query: (k: string) => string | undefined } }) => {
  const t = c.req.query('today');
  return isDev(c.env) && isIsoDate(t) ? t : todayPrague();
};

function decorate(r: Reservation, t: string, s: { storno_fixed_czk: number; eur_czk: number; eur_czk_date: string }) {
  return {
    ...r,
    overdue: r.status === 'approved' && !!r.deposit_due && r.deposit_due < t,
    pending_hours: r.status === 'pending' ? Math.floor((Date.now() - Date.parse(r.created_at)) / 3_600_000) : null,
    deposit_czk: depositCzk(r, s.eur_czk),
    rate: rateInfo(r, s),
    storno: r.status === 'deposit_paid' ? storno(r, t, s.storno_fixed_czk, s.eur_czk) : null,
  };
}

admin.get('/me', c => c.json({ email: c.get('admin'), dev: isDev(c.env), today: today(c) }));

// --- Board: all non-cancelled stays overlapping [from, to) -----------------
admin.get('/board', async c => {
  const t = today(c);
  const cfg = await loadPricing(c.env.DB);
  const s = await loadSettings(c.env.DB);
  // Default: the season in progress or the next one (in November that's next year).
  const year = Number(c.req.query('year'))
    || cfg.years.find(y => y.open_to >= t)?.year
    || (t.slice(5) > '10-31' ? Number(t.slice(0, 4)) + 1 : Number(t.slice(0, 4)));
  const sy = cfg.years.find(y => y.year === year);
  const from = sy ? sy.open_from : `${year}-05-01`;
  const to = sy ? addDays(sy.open_to, 1) : `${year}-11-01`;
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM reservations WHERE status NOT IN ('denied', 'cancelled')
     AND arrival < ? AND departure > ? ORDER BY arrival`,
  ).bind(to, from).all<Reservation>();
  // Offer every season with a price list, the next few years (regular guests book
  // a year or two ahead) and any year that already has a stay.
  const thisYear = Number(t.slice(0, 4));
  const resYears = await c.env.DB.prepare(
    `SELECT DISTINCT CAST(substr(arrival, 1, 4) AS INTEGER) AS y FROM reservations WHERE status NOT IN ('denied', 'cancelled')`,
  ).all<{ y: number }>();
  const years = [...new Set([
    ...cfg.years.map(y => y.year), thisYear, thisYear + 1, thisYear + 2, thisYear + 3,
    ...resYears.results.map(r => r.y), year,
  ])].sort();
  return c.json({
    today: t, year, from, to, priced: !!sy,
    years,
    apartments: cfg.apartments,
    reservations: results.map(r => decorate(r, t, s)),
  });
});

// --- To-resolve list --------------------------------------------------------
admin.get('/todo', async c => {
  const t = today(c);
  const s = await loadSettings(c.env.DB);
  const [pending, overdue, arrivals] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT * FROM reservations WHERE status = 'pending' ORDER BY created_at`),
    c.env.DB.prepare(`SELECT * FROM reservations WHERE status = 'approved' AND deposit_due < ? ORDER BY deposit_due`).bind(t),
    c.env.DB.prepare(`SELECT * FROM reservations WHERE status IN ('approved', 'deposit_paid') AND arrival >= ? AND arrival <= ? ORDER BY arrival`)
      .bind(t, addDays(t, 7)),
  ]);
  const d = (rs: D1Result) => (rs.results as unknown as Reservation[]).map(r => decorate(r, t, s));
  return c.json({ pending: d(pending), overdue: d(overdue), arrivals: d(arrivals) });
});

// --- Reservations list + detail ---------------------------------------------
admin.get('/reservations', async c => {
  const t = today(c);
  const s = await loadSettings(c.env.DB);
  const status = c.req.query('status');
  const q = (c.req.query('q') ?? '').trim();
  const where: string[] = [];
  const binds: unknown[] = [];
  if (status) { where.push('status = ?'); binds.push(status); }
  if (q) {
    where.push('(name LIKE ? OR email LIKE ? OR phone LIKE ? OR vs LIKE ?)');
    binds.push(...Array(4).fill(`%${q}%`));
  }
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM reservations ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY arrival DESC LIMIT 500`,
  ).bind(...binds).all<Reservation>();
  return c.json({ reservations: results.map(r => decorate(r, t, s)) });
});

admin.get('/reservations/:id', async c => {
  const id = Number(c.req.param('id'));
  const r = await R.getReservation(c.env.DB, id);
  if (!r) return c.json({ error: 'Rezervace neexistuje.' }, 404);
  const s = await loadSettings(c.env.DB);
  const [events, emails] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT * FROM events WHERE reservation_id = ? ORDER BY id').bind(id),
    c.env.DB.prepare('SELECT id, kind, to_addr, subject, created_at, sent_at, error FROM outbox WHERE reservation_id = ? ORDER BY id').bind(id),
  ]);
  return c.json({
    reservation: decorate(r, today(c), s), events: events.results, emails: emails.results,
    message_subject: defaultMessageSubject(await R.mailCtx(c.env, r)),
  });
});

admin.get('/outbox/:id', async c => {
  const row = await c.env.DB.prepare('SELECT * FROM outbox WHERE id = ?').bind(Number(c.req.param('id'))).first();
  return row ? c.json(row) : c.json({ error: 'Nenalezeno.' }, 404);
});

admin.get('/outbox', async c => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, reservation_id, kind, to_addr, subject, created_at, sent_at, error FROM outbox ORDER BY id DESC LIMIT 100',
  ).all();
  return c.json({ emails: results });
});

const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);

admin.post('/reservations', async c => {
  const b = await c.req.json<Record<string, unknown>>();
  const kind = b.kind === 'block' ? 'block' : 'manual';
  const status = (kind === 'block' ? 'blocked'
    : ['approved', 'deposit_paid'].includes(String(b.status)) ? b.status : 'approved') as Status;
  if (!isIsoDate(b.arrival) || !isIsoDate(b.departure)) return c.json({ error: 'Neplatné datum.' }, 400);
  if (kind === 'manual' && str(b.phone, 50) && !validPhone(str(b.phone, 50)!)) return c.json({ error: PHONE_ERROR }, 400);
  const r = await R.createReservation(c.env, {
    apartment_id: String(b.apartment_id), arrival: b.arrival, departure: b.departure,
    name: str(b.name, 200), email: str(b.email, 200), phone: str(b.phone, 50), message: '',
    host_note: str(b.host_note), status, source: kind, lang: asLang(b.lang),
    total_eur: typeof b.total_eur === 'number' ? b.total_eur : undefined,
  }, c.get('admin'));
  if (status === 'deposit_paid') {
    await c.env.DB.prepare('UPDATE reservations SET paid_amount = deposit_eur, paid_currency = ?, paid_at = ? WHERE id = ?')
      .bind('EUR', todayPrague(), r.id).run();
  }
  if (b.notify === true && kind === 'manual' && r.email) {
    await R.notify(c.env, (await R.getReservation(c.env.DB, r.id))!, status === 'approved' ? 'guest_approved' : 'guest_paid');
  }
  return c.json({ reservation: await R.getReservation(c.env.DB, r.id) }, 201);
});

admin.post('/reservations/:id/approve', async c => {
  const b = await c.req.json<{ message?: string; notify?: boolean }>().catch(() => ({} as { message?: string; notify?: boolean }));
  return c.json({ reservation: await R.approve(c.env, Number(c.req.param('id')), c.get('admin'), str(b.message) ?? '', b.notify !== false) });
});
admin.post('/reservations/:id/deny', async c => {
  const b = await c.req.json<{ message?: string; notify?: boolean }>().catch(() => ({} as { message?: string; notify?: boolean }));
  return c.json({ reservation: await R.deny(c.env, Number(c.req.param('id')), c.get('admin'), str(b.message) ?? '', b.notify !== false) });
});
admin.post('/reservations/:id/paid', async c => {
  const b = await c.req.json<{ amount?: number; currency?: string; date?: string; notify?: boolean }>();
  const amount = Number(b.amount);
  if (!Number.isFinite(amount) || amount <= 0) return c.json({ error: 'Zadejte přijatou částku.' }, 400);
  const currency = b.currency === 'CZK' ? 'CZK' : 'EUR';
  const date = isIsoDate(b.date) ? b.date : todayPrague();
  return c.json({ reservation: await R.markPaid(c.env, Number(c.req.param('id')), c.get('admin'), { amount, currency, date }, b.notify !== false) });
});
admin.post('/reservations/:id/cancel', async c => {
  const b = await c.req.json<{ message?: string; notify?: boolean }>().catch(() => ({} as { message?: string; notify?: boolean }));
  return c.json({ reservation: await R.cancel(c.env, Number(c.req.param('id')), c.get('admin'), str(b.message) ?? '', b.notify !== false) });
});
admin.post('/reservations/:id/note', async c => {
  const b = await c.req.json<{ text?: string }>();
  const text = str(b.text);
  if (!text) return c.json({ error: 'Prázdná poznámka.' }, 400);
  await R.logEvent(c.env.DB, Number(c.req.param('id')), 'note', c.get('admin'), text);
  return c.json({ ok: true });
});
admin.post('/reservations/:id/message', async c => {
  const b = await c.req.json<{ subject?: string; text?: string }>();
  const res = await R.messageGuest(c.env, Number(c.req.param('id')), c.get('admin'), str(b.subject, 200) ?? '', str(b.text, 5000) ?? '');
  return c.json(res, res.ok ? 200 : 502);
});
admin.post('/reservations/:id/resend', async c => {
  const b = await c.req.json<{ kind?: string }>();
  const r = await R.getReservation(c.env.DB, Number(c.req.param('id')));
  if (!r) return c.json({ error: 'Rezervace neexistuje.' }, 404);
  const allowed: Record<string, R.MailKind> = {
    pending: 'guest_received', approved: 'guest_approved', deposit_paid: 'guest_paid',
    denied: 'guest_denied', cancelled: 'guest_cancelled',
  };
  const kind = (b.kind as R.MailKind) || allowed[r.status];
  if (!kind) return c.json({ error: 'Pro tento stav není co odeslat.' }, 400);
  return c.json(await R.notify(c.env, r, kind));
});
admin.patch('/reservations/:id', async c => {
  const b = await c.req.json<Record<string, unknown>>();
  const e: R.Edit = {};
  if (typeof b.apartment_id === 'string') e.apartment_id = b.apartment_id;
  if (b.arrival !== undefined) { if (!isIsoDate(b.arrival)) return c.json({ error: 'Neplatný příjezd.' }, 400); e.arrival = b.arrival; }
  if (b.departure !== undefined) { if (!isIsoDate(b.departure)) return c.json({ error: 'Neplatný odjezd.' }, 400); e.departure = b.departure; }
  if (typeof b.total_eur === 'number') e.total_eur = b.total_eur;
  if (b.lang !== undefined) e.lang = asLang(b.lang);
  if (typeof b.deposit_eur === 'number') e.deposit_eur = b.deposit_eur;
  if (b.deposit_due === null || isIsoDate(b.deposit_due)) e.deposit_due = b.deposit_due as string | null;
  // Old numbers without a prefix may stay; a changed one needs it.
  const phone = str(b.phone, 50);
  if (phone && !validPhone(phone) && phone !== (await R.getReservation(c.env.DB, Number(c.req.param('id'))))?.phone) {
    return c.json({ error: PHONE_ERROR }, 400);
  }
  for (const k of ['name', 'email', 'phone', 'host_note'] as const) {
    const v = str(b[k]);
    if (v !== undefined) e[k] = v;
  }
  return c.json({ reservation: await R.editReservation(c.env, Number(c.req.param('id')), c.get('admin'), e) });
});

// --- Pricing ----------------------------------------------------------------
admin.get('/pricing', async c => c.json(await loadPricing(c.env.DB)));

admin.put('/pricing/:year', async c => {
  const year = Number(c.req.param('year'));
  const b = await c.req.json<{
    open_from: string; open_to: string;
    tiers: { tier: string; label: string; date_from: string; date_to: string }[];
    prices: { apartment_id: string; tier: string; eur_per_night: number }[];
  }>();
  const dates = [b.open_from, b.open_to, ...b.tiers.flatMap(t => [t.date_from, t.date_to])];
  if (!dates.every(isIsoDate) || b.open_to < b.open_from) return c.json({ error: 'Neplatná data sezóny.' }, 400);
  if (b.tiers.some(t => t.date_to < t.date_from)) return c.json({ error: 'Pásmo končí dřív, než začne.' }, 400);
  if (b.prices.some(p => !Number.isFinite(p.eur_per_night) || p.eur_per_night < 0)) return c.json({ error: 'Neplatná cena.' }, 400);
  const db = c.env.DB;
  await db.batch([
    db.prepare('INSERT INTO season_years (year, open_from, open_to) VALUES (?, ?, ?) ON CONFLICT(year) DO UPDATE SET open_from = excluded.open_from, open_to = excluded.open_to')
      .bind(year, b.open_from, b.open_to),
    db.prepare('DELETE FROM seasons WHERE year = ?').bind(year),
    db.prepare('DELETE FROM prices WHERE year = ?').bind(year),
    ...b.tiers.map(t => db.prepare('INSERT INTO seasons (year, tier, label, date_from, date_to) VALUES (?, ?, ?, ?, ?)')
      .bind(year, t.tier, t.label, t.date_from, t.date_to)),
    ...b.prices.map(p => db.prepare('INSERT INTO prices (apartment_id, year, tier, eur_per_night) VALUES (?, ?, ?, ?)')
      .bind(p.apartment_id, year, p.tier, Math.round(p.eur_per_night))),
  ]);
  return c.json(await loadPricing(db));
});

/** Create a new season year by copying an existing one, shifted by whole years. */
admin.post('/pricing/:year/copy', async c => {
  const to = Number(c.req.param('year'));
  const { from } = await c.req.json<{ from: number }>();
  const shift = (iso: string) => `${Number(iso.slice(0, 4)) + (to - from)}${iso.slice(4)}`;
  const cfg = await loadPricing(c.env.DB);
  const sy = cfg.years.find(y => y.year === from);
  if (!sy) return c.json({ error: 'Zdrojový rok neexistuje.' }, 400);
  if (cfg.years.some(y => y.year === to)) return c.json({ error: 'Tento rok už existuje.' }, 400);
  const db = c.env.DB;
  await db.batch([
    db.prepare('INSERT INTO season_years (year, open_from, open_to) VALUES (?, ?, ?)').bind(to, shift(sy.open_from), shift(sy.open_to)),
    ...cfg.tiers.filter(t => t.year === from).map(t => db.prepare('INSERT INTO seasons (year, tier, label, date_from, date_to) VALUES (?, ?, ?, ?, ?)')
      .bind(to, t.tier, t.label, shift(t.date_from), shift(t.date_to))),
    ...cfg.prices.filter(p => p.year === from).map(p => db.prepare('INSERT INTO prices (apartment_id, year, tier, eur_per_night) VALUES (?, ?, ?, ?)')
      .bind(p.apartment_id, to, p.tier, p.eur_per_night)),
  ]);
  return c.json(await loadPricing(db));
});

// --- Photos -----------------------------------------------------------------
admin.get('/photos', async c => {
  const [scopes, photos] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT * FROM photo_scopes ORDER BY sort'),
    c.env.DB.prepare('SELECT * FROM photos ORDER BY scope, sort, id'),
  ]);
  return c.json({ scopes: scopes.results, photos: photos.results });
});

admin.post('/photos', async c => {
  const form = await c.req.formData();
  const scope = String(form.get('scope') ?? '');
  const file = form.get('file');
  const thumb = form.get('thumb');
  if (!(file instanceof File)) return c.json({ error: 'Chybí soubor.' }, 400);
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return c.json({ error: 'Podporované formáty: JPEG, PNG, WebP.' }, 400);
  if (file.size > 8 * 1024 * 1024) return c.json({ error: 'Soubor je větší než 8 MB.' }, 400);
  const known = await c.env.DB.prepare('SELECT 1 FROM photo_scopes WHERE scope = ?').bind(scope).first();
  if (!known) return c.json({ error: 'Neznámá galerie.' }, 400);
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const key = `${scope}/${crypto.randomUUID()}`;
  await c.env.MEDIA.put(`${key}.${ext}`, file.stream(), { httpMetadata: { contentType: file.type } });
  let thumbSrc: string | null = null;
  if (thumb instanceof File && thumb.size > 0) {
    await c.env.MEDIA.put(`${key}-thumb.${ext}`, thumb.stream(), { httpMetadata: { contentType: thumb.type } });
    thumbSrc = `media/${key}-thumb.${ext}`;
  }
  const max = await c.env.DB.prepare('SELECT COALESCE(MAX(sort), -1) AS m FROM photos WHERE scope = ?').bind(scope).first<{ m: number }>();
  const row = await c.env.DB.prepare('INSERT INTO photos (scope, src, thumb, alt, alt_en, sort, visible) VALUES (?, ?, ?, ?, ?, ?, 1) RETURNING *')
    .bind(scope, `media/${key}.${ext}`, thumbSrc, String(form.get('alt') ?? '').slice(0, 300), String(form.get('alt_en') ?? '').slice(0, 300), (max?.m ?? -1) + 1).first();
  return c.json({ photo: row }, 201);
});

admin.patch('/photos/:id', async c => {
  const b = await c.req.json<{ alt?: string; alt_en?: string; visible?: boolean }>();
  const id = Number(c.req.param('id'));
  if (typeof b.alt === 'string') await c.env.DB.prepare('UPDATE photos SET alt = ? WHERE id = ?').bind(b.alt.slice(0, 300), id).run();
  if (typeof b.alt_en === 'string') await c.env.DB.prepare('UPDATE photos SET alt_en = ? WHERE id = ?').bind(b.alt_en.slice(0, 300), id).run();
  if (typeof b.visible === 'boolean') await c.env.DB.prepare('UPDATE photos SET visible = ? WHERE id = ?').bind(b.visible ? 1 : 0, id).run();
  return c.json({ photo: await c.env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first() });
});

admin.post('/photos/reorder', async c => {
  const { scope, ids } = await c.req.json<{ scope: string; ids: number[] }>();
  await c.env.DB.batch(ids.map((id, i) => c.env.DB.prepare('UPDATE photos SET sort = ? WHERE id = ? AND scope = ?').bind(i, id, scope)));
  return c.json({ ok: true });
});

admin.delete('/photos/:id', async c => {
  const id = Number(c.req.param('id'));
  const p = await c.env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first<{ src: string; thumb: string | null }>();
  if (!p) return c.json({ error: 'Nenalezeno.' }, 404);
  // Only uploaded files live in R2; static ones stay in the repo (just unlisted).
  for (const src of [p.src, p.thumb]) if (src?.startsWith('media/')) await c.env.MEDIA.delete(src.slice(6));
  await c.env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

// --- Guests -----------------------------------------------------------------
admin.get('/guests', async c => c.json({ guests: await listGuests(c.env.DB, today(c)), countries: COUNTRIES }));
// The key holds an email or a phone number, so it travels in the body, not in the URL.
admin.put('/guests', async c => {
  const b = await c.req.json<{ key?: string; nationality?: string | null; note?: string }>();
  if (b.nationality && !isCountry(b.nationality)) return c.json({ error: 'Neznámá země.' }, 400);
  const guest = (await listGuests(c.env.DB, today(c))).find(g => g.key === b.key);
  if (!guest) return c.json({ error: 'Host nenalezen.' }, 404);
  await saveProfile(c.env.DB, guest.key, b.nationality || null, str(b.note, 5000) ?? '');
  return c.json({ ok: true });
});

// --- Settings ---------------------------------------------------------------
admin.get('/settings', async c => c.json(await loadSettings(c.env.DB)));
admin.put('/settings', async c => {
  const b = await c.req.json<Record<string, unknown>>();
  const values: Record<string, string> = {};
  for (const k of EDITABLE_SETTINGS) if (b[k] !== undefined) values[k] = String(b[k]).trim();
  // A rate typed in by hand is dated today, not with the date of the last ČNB rate.
  if (values.eur_czk !== undefined && Number(values.eur_czk) !== (await loadSettings(c.env.DB)).eur_czk) {
    values.eur_czk_date = todayPrague();
  }
  await saveSettings(c.env.DB, values);
  return c.json(await loadSettings(c.env.DB));
});

