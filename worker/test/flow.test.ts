import { beforeEach, describe, expect, it } from 'vitest';
import { SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { seed, guest, d } from './helpers';

const post = (path: string, body: unknown) => SELF.fetch(`https://example.test${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const json = async (res: Response) => res.json<Record<string, any>>();
const outbox = async () => (await env.DB.prepare('SELECT kind, to_addr, html FROM outbox ORDER BY id').all<{ kind: string; to_addr: string; html: string }>()).results;
// waitUntil'd emails: give them a moment to land
const settle = () => new Promise(r => setTimeout(r, 50));

beforeEach(async () => {
  await new Promise(r => setTimeout(r, 100));   // let the previous test's background emails finish
  await seed();
  await env.DB.exec('DELETE FROM guest_profiles; DELETE FROM events; DELETE FROM outbox; DELETE FROM reservations; DELETE FROM prices; DELETE FROM photos;');
  await seed();   // restore prices changed by earlier tests
});

describe('public reservation flow', () => {
  it('creates a pending request, prices it on the server and emails guest + host', async () => {
    const res = await post('/api/reservations', guest({ totalPrice: 1 }));   // client price ignored
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ ok: true, nights: 7, total: 910, deposit: 455 });
    await settle();
    const mails = await outbox();
    expect(mails.map(m => [m.kind, m.to_addr])).toEqual([
      ['guest_received', 'jana@example.test'], ['host_new', 'host@example.test'],
    ]);
    const avail = await json(await SELF.fetch('https://example.test/api/availability?apartment=a1'));
    expect(avail.stays).toEqual([{ arrival: d('07-03'), departure: d('07-10') }]);
  });

  it('rejects overlaps but allows back-to-back stays', async () => {
    expect((await post('/api/reservations', guest())).status).toBe(201);
    expect((await post('/api/reservations', guest({ from: d('07-09'), to: d('07-12') }))).status).toBe(409);
    expect((await post('/api/reservations', guest({ from: d('06-28'), to: d('07-04') }))).status).toBe(409);
    expect((await post('/api/reservations', guest({ from: d('07-10'), to: d('07-12') }))).status).toBe(201);
    expect((await post('/api/reservations', guest({ from: d('06-30'), to: d('07-03') }))).status).toBe(201);
  });

  it('lets exactly one of several simultaneous requests win', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => post('/api/reservations', guest())));
    expect(results.map(r => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
  });

  it('validates input and the honeypot', async () => {
    expect((await post('/api/reservations', guest({ consent: false }))).status).toBe(400);
    expect((await post('/api/reservations', guest({ email: 'nope' }))).status).toBe(400);
    expect((await post('/api/reservations', guest({ from: d('11-02'), to: d('11-04') }))).status).toBe(400);
    const bot = await post('/api/reservations', guest({ website: 'http://spam' }));
    expect(bot.status).toBe(200);
    expect((await env.DB.prepare('SELECT COUNT(*) n FROM reservations').first<{ n: number }>())!.n).toBe(0);
  });
});

describe('host email links', () => {
  async function hostLinks() {
    await post('/api/reservations', guest());
    await settle();
    const html = (await outbox()).find(m => m.kind === 'host_new')!.html;
    const [approve, deny] = [...html.matchAll(/href="https:\/\/example\.test(\/r\/[^"]+)"/g)].map(m => m[1]);
    return { approve, deny };
  }
  const status = async () => (await env.DB.prepare('SELECT status FROM reservations').first<{ status: string }>())!.status;

  it('GET only shows a confirmation page; POST approves once and sends payment info', async () => {
    const { approve } = await hostLinks();
    const page = await SELF.fetch(`https://example.test${approve}`);
    expect(await page.text()).toContain('Potvrdit rezervaci?');
    expect(await status()).toBe('pending');

    const form = new FormData();
    form.set('message', 'Těšíme se!');
    expect(await (await SELF.fetch(`https://example.test${approve}`, { method: 'POST', body: form })).text()).toContain('Rezervace potvrzena');
    expect(await status()).toBe('approved');
    expect(await (await SELF.fetch(`https://example.test${approve}`, { method: 'POST', body: form })).text()).toContain('Už je vyřízeno');
    const mails = (await outbox()).filter(m => m.kind === 'guest_approved');
    expect(mails).toHaveLength(1);
    expect(mails[0].html).toContain('Těšíme se!');
    expect(mails[0].html).toMatch(/\/qr\/[^"]+\.gif/);
  });

  it('deny frees the dates', async () => {
    const { deny } = await hostLinks();
    await SELF.fetch(`https://example.test${deny}`, { method: 'POST', body: new FormData() });
    expect(await status()).toBe('denied');
    expect((await post('/api/reservations', guest())).status).toBe(201);
  });
});

describe('back-office API', () => {
  it('runs a manual booking through paid → cancel and reports storno', async () => {
    const created = await post('/api/admin/reservations', {
      kind: 'manual', apartment_id: 'a3', arrival: d('08-01'), departure: d('08-08'), name: 'Telefon', email: '',
    });
    expect(created.status).toBe(201);
    const { reservation } = await json(created);
    expect(reservation).toMatchObject({ status: 'approved', total_eur: 7 * 180, deposit_eur: 630, source: 'manual' });

    const paid = await post(`/api/admin/reservations/${reservation.id}/paid`, { amount: 630, currency: 'EUR', notify: false });
    expect((await json(paid)).reservation.status).toBe('deposit_paid');

    const board = await json(await SELF.fetch(`https://example.test/api/admin/board?year=${d('').slice(0, 4)}&today=${d('07-20')}`));
    expect(board.reservations[0].storno).toMatchObject({ daysBefore: 12, share: 0.6 });

    const cancelled = await post(`/api/admin/reservations/${reservation.id}/cancel`, { message: 'Storno', notify: false });
    expect((await json(cancelled)).reservation.status).toBe('cancelled');
    expect((await post(`/api/admin/reservations/${reservation.id}/paid`, { amount: 1 })).status).toBe(409);
  });

  it('blocks dates and refuses conflicting edits', async () => {
    const block = (await json(await post('/api/admin/reservations', { kind: 'block', apartment_id: 'a1', arrival: d('07-01'), departure: d('07-05') }))).reservation;
    expect(block).toMatchObject({ status: 'blocked', deposit_eur: 0 });
    expect((await post('/api/reservations', guest({ from: d('07-04'), to: d('07-06') }))).status).toBe(409);
    expect((await post('/api/reservations', guest({ from: d('07-05'), to: d('07-08') }))).status).toBe(201);
    const patch = (body: unknown) => SELF.fetch(`https://example.test/api/admin/reservations/${block.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    expect((await patch({ departure: d('07-06') })).status).toBe(409);
    expect((await json(await patch({ departure: d('07-05'), arrival: d('06-29') }))).reservation).toMatchObject({ nights: 6 });
  });
});

describe('HTML rewriting', () => {
  it('injects DB prices and photos into the static pages', async () => {
    await env.DB.prepare("UPDATE prices SET eur_per_night = 99 WHERE apartment_id = 'a1' AND tier = 'peak'").run();
    await env.DB.prepare("INSERT INTO photos (scope, src, alt, sort) VALUES ('a1', 'media/a1/x.jpg', 'Nová <fotka>', 0)").run();
    const html = await (await SELF.fetch('https://example.test/apartman-1')).text();
    expect(html).toContain('data-price="a1:peak">99<');
    expect(html).toContain('data-price-range="a1">90–99 EUR<');
    expect(html).toMatch(/data-photos="a1"><div class="gal-photo"><img src="\/media\/a1\/x\.jpg" alt="Nová &lt;fotka&gt;" srcset="\/media\/a1\/x\.jpg"/);
    expect(html).toContain('hreflang="en" href="https://example.test/en/apartman-1"');
  });
});

describe('host → guest message', () => {
  it('emails the guest and logs the text in the history', async () => {
    const { reservation } = await json(await post('/api/admin/reservations', {
      kind: 'manual', apartment_id: 'a1', arrival: d('08-01'), departure: d('08-05'), name: 'Eva', email: 'eva@example.test',
    }));
    const res = await post(`/api/admin/reservations/${reservation.id}/message`, { subject: 'Kód k bráně', text: 'Kód je 1234.\nTěšíme se!' });
    expect(res.status).toBe(200);
    const mail = (await outbox()).find(m => m.kind === 'guest_message')!;
    expect(mail.to_addr).toBe('eva@example.test');
    expect(mail.html).toContain('Kód je 1234.<br>Těšíme se!');
    const detail = await json(await SELF.fetch(`https://example.test/api/admin/reservations/${reservation.id}`));
    expect(detail.events.map((e: { kind: string }) => e.kind)).toContain('message');
    expect((await post(`/api/admin/reservations/${reservation.id}/message`, { text: '  ' })).status).toBe(400);
  });
});

describe('booking years ahead', () => {
  const Y2 = Number(d('').slice(0, 4)) + 1;
  it('web bookings work in any season that has a price list', async () => {
    await env.DB.prepare('INSERT OR IGNORE INTO season_years (year, open_from, open_to) VALUES (?, ?, ?)').bind(Y2, `${Y2}-05-15`, `${Y2}-10-31`).run();
    await env.DB.prepare("INSERT OR IGNORE INTO seasons (year, tier, label, date_from, date_to) VALUES (?, 'peak', 'Hlavní', ?, ?)").bind(Y2, `${Y2}-07-01`, `${Y2}-09-03`).run();
    await env.DB.prepare(`INSERT OR IGNORE INTO prices (apartment_id, year, tier, eur_per_night) VALUES ('a1', ?1, 'peak', 140)`).bind(Y2).run();
    const res = await post('/api/reservations', guest({ from: `${Y2}-07-03`, to: `${Y2}-07-10` }));
    expect(await json(res)).toMatchObject({ ok: true, total: 7 * 140 });
  });

  it('manual bookings in a year without a price list need a total', async () => {
    const Y3 = Y2 + 1;
    const base = { kind: 'manual', apartment_id: 'a1', arrival: `${Y3}-07-03`, departure: `${Y3}-07-10`, name: 'Stálý host' };
    expect((await post('/api/admin/reservations', base)).status).toBe(400);
    const ok = await post('/api/admin/reservations', { ...base, total_eur: 1000 });
    expect((await json(ok)).reservation).toMatchObject({ total_eur: 1000, deposit_eur: 500 });
    const board = await json(await SELF.fetch(`https://example.test/api/admin/board?year=${Y3}`));
    expect(board).toMatchObject({ priced: false });
    expect(board.years).toContain(Y3);
    expect(board.reservations).toHaveLength(1);
  });
});

describe('English version', () => {
  it('sends guest emails in English when the request came from the English site', async () => {
    const res = await post('/api/reservations', guest({ lang: 'en', name: 'John Smith', message: 'Late arrival' }));
    expect(res.status).toBe(201);
    await settle();
    const mails = await env.DB.prepare('SELECT kind, subject, html FROM outbox ORDER BY id').all<{ kind: string; subject: string; html: string }>();
    const guestMail = mails.results.find(m => m.kind === 'guest_received')!;
    const hostMail = mails.results.find(m => m.kind === 'host_new')!;
    expect(guestMail.subject).toMatch(/^Booking request received — Apartment 1, 3 Jul–10 Jul /);
    expect(guestMail.html).toContain('Dear John Smith,');
    expect(guestMail.html).toContain('€910');
    expect(hostMail.subject).toContain('[EN]');
    expect(hostMail.html).toContain('angličtina');

    // approve from the back-office → English payment email
    const { id } = (await env.DB.prepare('SELECT id FROM reservations').first<{ id: number }>())!;
    await post(`/api/admin/reservations/${id}/approve`, { message: 'See you soon!' });
    const approved = (await env.DB.prepare("SELECT subject, html FROM outbox WHERE kind = 'guest_approved'").first<{ subject: string; html: string }>())!;
    expect(approved.subject).toMatch(/^Booking confirmed — deposit payment \(ref\. \d+\)/);
    expect(approved.html).toContain('Payment reference (variable symbol)');
    expect(approved.html).toContain('/en/podminky.html');
    const detail = await json(await SELF.fetch(`https://example.test/api/admin/reservations/${id}`));
    expect(detail.message_subject).toMatch(/^About your booking — Apartment 1/);
  });

  it('keeps Czech as the default', async () => {
    await post('/api/reservations', guest({ lang: 'xx' }));
    await settle();
    const m = (await env.DB.prepare("SELECT subject FROM outbox WHERE kind = 'guest_received'").first<{ subject: string }>())!;
    expect(m.subject).toMatch(/^Poptávka přijata — Apartmán 1/);
  });

  it('serves English captions and dates on /en/ pages', async () => {
    await env.DB.prepare("INSERT INTO photos (scope, src, alt, alt_en, sort) VALUES ('a1', 'photos/x.jpg', 'Kuchyň', 'Kitchen', 0)").run();
    const en = await (await SELF.fetch('https://example.test/en/apartman-1')).text();
    expect(en).toContain('lang="en"');
    expect(en).toContain('alt="Kitchen"');
    expect(en).toMatch(/data-season-dates="peak">1 Jul – 3 Sep</);
    expect(en).toContain('hreflang="cs" href="https://example.test/apartman-1"');
    const cs = await (await SELF.fetch('https://example.test/apartman-1')).text();
    expect(cs).toContain('alt="Kuchyň"');
  });
});

describe('exchange rate shown with CZK amounts', () => {
  const setRate = (rate: string, date: string) => env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('eur_czk', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(rate),
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('eur_czk_date', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(date),
  ]);
  const mail = async (kind: string) => (await outbox()).filter(m => m.kind === kind).at(-1)!.html.replace(/\u00a0/g, ' ');
  const detail = async (id: number) => (await json(await SELF.fetch(`https://example.test/api/admin/reservations/${id}`))).reservation;

  it('locks rate and date at approval and shows them in guest emails', async () => {
    await setRate('24.47', '2026-12-23');
    await post('/api/reservations', guest());
    const { id } = (await env.DB.prepare('SELECT id FROM reservations').first<{ id: number }>())!;
    expect((await detail(id)).rate).toEqual({ rate: 24.47, date: '2026-12-23', locked: false });
    await post(`/api/admin/reservations/${id}/approve`, {});
    await setRate('26', '2027-01-04');   // later changes must not affect this booking
    expect(await mail('guest_approved')).toContain('1 € = 24,47 Kč (ze dne 23. 12. 2026)');
    await post(`/api/admin/reservations/${id}/paid`, { amount: 11134, currency: 'CZK' });
    expect(await mail('guest_paid')).toContain('1 € = 24,47 Kč (ze dne 23. 12. 2026)');
    expect((await detail(id)).rate).toEqual({ rate: 24.47, date: '2026-12-23', locked: true });
  });

  it('manual booking in English; no rate in the receipt of a EUR payment', async () => {
    await setRate('24.435', '2026-11-25');
    const { reservation: r } = await json(await post('/api/admin/reservations', {
      kind: 'manual', apartment_id: 'a1', arrival: d('08-01'), departure: d('08-05'), name: 'Eve', email: 'eve@example.test', lang: 'en', notify: true,
    }));
    expect(await mail('guest_approved')).toContain('€1 = CZK 24.435 (as of 25 Nov 2026)');
    await post(`/api/admin/reservations/${r.id}/paid`, { amount: r.deposit_eur, currency: 'EUR' });
    expect(await mail('guest_paid')).not.toContain('exchange rate');
  });

  it('dates a hand-typed rate today, but keeps the date when the rate is unchanged', async () => {
    await setRate('24.47', '2026-12-23');
    const put = async (eur_czk: string) => json(await SELF.fetch('https://example.test/api/admin/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eur_czk }),
    }));
    expect((await put('24.47')).eur_czk_date).toBe('2026-12-23');
    const changed = await put('25');
    expect(changed.eur_czk).toBe(25);
    expect(changed.eur_czk_date).not.toBe('2026-12-23');
  });
});

describe('guest list', () => {
  const book = async (md: [string, string], over: Record<string, unknown> = {}) => (await json(await post('/api/admin/reservations', {
    kind: 'manual', apartment_id: 'a1', arrival: d(md[0]), departure: d(md[1]), name: 'Eva', email: 'eva@example.test', phone: '+421 900 111 222', ...over,
  }))).reservation;
  const guests = async (q = '') => (await json(await SELF.fetch(`https://example.test/api/admin/guests${q}`))).guests;
  const send = (method: string, path: string, body: unknown) => SELF.fetch(`https://example.test/api/admin${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  it('groups stays, separates past ones and leaves out open and cancelled requests', async () => {
    await book(['07-01', '07-05']);
    await book(['08-01', '08-05'], { email: 'EVA@example.test' });
    const gone = await book(['09-01', '09-05'], { email: 'gone@example.test' });
    await post(`/api/admin/reservations/${gone.id}/cancel`, { notify: false });
    await post('/api/reservations', guest({ from: d('07-10'), to: d('07-15') }));
    const list = await guests(`?today=${d('07-05')}`);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ past_count: 1, past_total_eur: 4 * 130, nationality: 'SK', nationality_set: false });
    expect(list[0].stays.map((s: { past: boolean }) => s.past)).toEqual([true, false]);
  });

  it('saves nationality and note, resets to the estimate, and survives an email correction', async () => {
    const r = await book(['07-01', '07-05']);
    const key = (await guests())[0].key;
    expect((await send('PUT', '/guests', { key, nationality: 'CZ', note: 'Má psa' })).status).toBe(200);
    expect((await send('PATCH', `/reservations/${r.id}`, { email: 'eva2@example.test' })).status).toBe(200);
    expect((await guests())[0]).toMatchObject({ key: 'e:eva2@example.test', nationality: 'CZ', nationality_set: true, note: 'Má psa' });
    expect((await env.DB.prepare('SELECT COUNT(*) n FROM guest_profiles').first<{ n: number }>())!.n).toBe(1);
    await send('PUT', '/guests', { key: 'e:eva2@example.test', nationality: null, note: '' });
    expect((await guests())[0]).toMatchObject({ nationality: 'SK', nationality_set: false, note: '' });
    expect((await send('PUT', '/guests', { key: 'e:eva2@example.test', nationality: 'XX' })).status).toBe(400);
    expect((await send('PUT', '/guests', { key: 'e:nobody@example.test' })).status).toBe(404);
  });

  it('requires a phone prefix, but keeps old numbers editable', async () => {
    const web = await post('/api/reservations', guest({ phone: '777 111 222' }));
    expect(web.status).toBe(400);
    expect((await json(web)).code).toBe('phone');
    expect((await post('/api/admin/reservations', { kind: 'manual', apartment_id: 'a1', arrival: d('07-01'), departure: d('07-05'), phone: '777111222' })).status).toBe(400);
    const r = await book(['07-01', '07-05']);
    await env.DB.prepare("UPDATE reservations SET phone = '777 111 222' WHERE id = ?").bind(r.id).run();
    expect((await send('PATCH', `/reservations/${r.id}`, { phone: '777 111 222', name: 'Eva N.' })).status).toBe(200);
    expect((await send('PATCH', `/reservations/${r.id}`, { phone: '777 111 333' })).status).toBe(400);
  });
});
