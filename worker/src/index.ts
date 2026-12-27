import { Hono } from 'hono';
import type { Env } from './env';
import { asLang, isDev } from './env';
import { isIsoDate, todayPrague } from './dates';
import { loadPricing } from './pricing';
import { loadSettings } from './settings';
import { epcPayload, qrGif, spaydPayload } from './payments';
import { verifyLink } from './tokens';
import { adminIdentity } from './access';
import { admin } from './admin';
import { hostLink } from './hostlink';
import { rewriteHtml } from './rewrite';
import { runCron } from './cron';
import { PHONE_ERROR, validPhone } from './phone';
import * as R from './reservations';

type Ctx = { Bindings: Env; Variables: { admin: string } };
const app = new Hono<Ctx>();

// Staging copy (e.g. the workers.dev pilot): keep search engines out.
app.use('*', async (c, next) => {
  await next();
  if (c.env.NOINDEX === '1') {
    c.res = new Response(c.res.body, c.res);   // asset responses have immutable headers
    c.res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
});

// --- Public API -------------------------------------------------------------

app.get('/api/config', async c => {
  const cfg = await loadPricing(c.env.DB);
  return c.json({ ...cfg, today: todayPrague(), turnstileSiteKey: isDev(c.env) ? '' : c.env.TURNSTILE_SITE_KEY },
    200, { 'Cache-Control': 'no-cache' });
});

app.get('/api/availability', async c => {
  const apartment = c.req.query('apartment') ?? '';
  const stays = await R.occupied(c.env.DB, apartment, todayPrague());
  return c.json({ apartment, stays }, 200, { 'Cache-Control': 'no-cache' });
});

async function turnstileOk(env: Env, token: string, ip: string | null) {
  if (isDev(env)) return true;
  if (!env.TURNSTILE_SECRET) { console.error('TURNSTILE_SECRET missing'); return false; }
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const out = await res.json<{ success: boolean }>();
  return out.success;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

app.post('/api/reservations', async c => {
  let b: Record<string, unknown>;
  try { b = await c.req.json(); } catch { return c.json({ error: 'Neplatný požadavek.' }, 400); }
  if (b.website) return c.json({ ok: true });   // honeypot: bots fill every field
  const s = (k: string, max: number) => (typeof b[k] === 'string' ? (b[k] as string).trim().slice(0, max) : '');
  const name = s('name', 200), email = s('email', 200), phone = s('phone', 50), message = s('message', 3000);
  if (!name || !EMAIL_RE.test(email) || !phone || b.consent !== true) {
    return c.json({ error: 'Vyplňte prosím jméno, e-mail, telefon a souhlas s podmínkami.', code: 'invalid' }, 400);
  }
  if (!validPhone(phone)) return c.json({ error: PHONE_ERROR, code: 'phone' }, 400);
  if (!isIsoDate(b.from) || !isIsoDate(b.to)) return c.json({ error: 'Neplatný termín.' }, 400);
  if (!await turnstileOk(c.env, s('turnstileToken', 4096), c.req.header('CF-Connecting-IP') ?? null)) {
    return c.json({ error: 'Ověření proti robotům selhalo. Obnovte prosím stránku a zkuste to znovu.', code: 'captcha' }, 400);
  }
  try {
    const r = await R.createReservation(c.env, {
      apartment_id: s('apartmentId', 10), arrival: b.from, departure: b.to,
      name, email, phone, message, status: 'pending', source: 'web', lang: asLang(b.lang),
    }, 'guest');
    c.executionCtx.waitUntil(Promise.all([R.notify(c.env, r, 'guest_received'), R.notify(c.env, r, 'host_new')]));
    return c.json({ ok: true, id: r.vs, nights: r.nights, total: r.total_eur, deposit: r.deposit_eur }, 201);
  } catch (e) {
    if (e instanceof R.ReservationError) return c.json({ error: e.message, code: e.status === 409 ? 'taken' : 'invalid' }, e.status as 400);
    throw e;
  }
});

// --- Host links + QR codes ----------------------------------------------------

app.on(['GET', 'POST'], '/r/:token', c => hostLink(c.env, c.req.raw, c.req.param('token')));

app.get('/qr/:file', async c => {
  const p = await verifyLink(c.env.LINK_SECRET, c.req.param('file').replace(/\.gif$/, ''));
  if (!p || (p.a !== 'qr-eur' && p.a !== 'qr-czk')) return c.notFound();
  const r = await R.getReservation(c.env.DB, p.id);
  if (!r) return c.notFound();
  const s = await loadSettings(c.env.DB);
  const payload = p.a === 'qr-eur' ? epcPayload(s, r) : spaydPayload(s, r);
  if (!payload) return c.notFound();
  return new Response(qrGif(payload), { headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'private, max-age=3600' } });
});

// --- Uploaded photos (R2) -----------------------------------------------------

app.get('/media/*', async c => {
  const key = decodeURIComponent(c.req.path.slice('/media/'.length));
  const obj = await c.env.MEDIA.get(key);
  if (!obj) return c.notFound();
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('ETag', obj.httpEtag);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  return new Response(obj.body, { headers });
});

// --- Back-office ----------------------------------------------------------------

app.use('/api/admin/*', async (c, next) => {
  const who = await adminIdentity(c.env, c.req.raw);
  if (!who) return c.json({ error: 'Nepřihlášeno.' }, 401);
  c.set('admin', who);
  await next();
});
app.route('/api/admin', admin);

app.get('/api/admin-dev/cron', async c => {
  // Local testing only: run the hourly job, optionally at a given time (?now=ISO).
  if (!isDev(c.env)) return c.notFound();
  const now = c.req.query('now') ? new Date(c.req.query('now')!) : new Date();
  return c.json(await runCron(c.env, now));
});

app.on(['GET', 'HEAD'], ['/admin', '/admin/*'], async c => {
  const who = await adminIdentity(c.env, c.req.raw);
  if (!who) return c.text('Přístup jen pro správce.', 403);
  if (c.req.path === '/admin') return c.redirect('/admin/');
  return c.env.ASSETS.fetch(c.req.raw);
});

// --- Static site with DB-driven prices/photos -------------------------------------

app.all('*', async c => {
  const headers = new Headers(c.req.raw.headers);
  headers.delete('If-None-Match');   // always get the body, it is rewritten below
  const res = await c.env.ASSETS.fetch(new Request(c.req.raw, { headers }));
  if (res.status === 200 && (res.headers.get('Content-Type') ?? '').startsWith('text/html')) {
    return rewriteHtml(c.env, res, new URL(c.req.url));
  }
  return res;
});

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Interní chyba serveru.' }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runCron(env).then(r => console.log('cron', JSON.stringify(r))));
  },
} satisfies ExportedHandler<Env>;
