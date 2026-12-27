# Rezervace a správa — Cloudflare Worker

One Worker serves the public site (`../site`), the reservation API, the host
approve/deny links, QR payment images, uploaded photos (R2) and the back-office
at `/admin`.

```
site/            public static site (HTML/CSS/JS, photos) + site/admin/ back-office UI
worker/src/      Worker (TypeScript, Hono)
worker/migrations/  D1 schema
worker/scripts/seed.mjs  seeds apartments, prices and photo galleries from the HTML
```

## Local development

```bash
cd worker
npm install
cp .dev.vars.example .dev.vars          # DEV_MODE=1: no login, no Turnstile, emails only stored
npm run db:migrate:local
npm run seed                             # prices + photos from the current HTML
npm run dev                              # http://127.0.0.1:8787, back-office at /admin/
npm test                                 # vitest inside workerd
```

In dev mode:
- emails are not sent, they are listed under **Správa → E-maily**;
- `/admin/?today=2027-07-01` pretends another day (overdue flags, storno %);
- `GET /api/admin-dev/cron?now=2027-07-01T10:00:00Z` runs the hourly job.

## Static photos

After adding a JPEG to `site/photos/`, run `npm run photos` (the original is overwritten, so keep
a copy elsewhere). It compresses the photo to max 2000 px and creates the 800 px version in
`site/photos/small/`, which galleries and cards load; the lightbox opens the large one. Photos
uploaded in the back-office get both sizes in the browser.

## Guests

**Správa → Hosté** groups confirmed and past stays by email (by phone without an email), see
`src/guests.ts`. Nationality is estimated from the phone prefix (`src/phone.ts`) until the host
sets it; that and the note are stored in `guest_profiles`. New phone numbers need an
international prefix (web form and back-office).

## Reservation workflow

1. The guest picks dates → `POST /api/reservations` → status **pending**. The days are blocked
   immediately. Emails: *Poptávka přijata* to the guest; *Nová poptávka* with
   **Potvrdit / Zamítnout** buttons to `host_email`.
2. Host link (`/r/<signed token>`, valid 14 days): opening it shows a confirmation page and
   only the form POST acts (email link scanners can't approve anything).
3. **Approve** → status **approved**. The deposit is due in `deposit_days`, and the EUR→CZK rate
   is locked. The guest email has the EUR and CZK accounts, VS and QR codes (SEPA + QR Platba).
4. Cron (hourly): deposit reminder `reminder_days_before` days before the due date; host nudge
   after 20 h pending; paid stays → **completed** after departure; ČNB rate refresh.
   An unpaid deposit after the due date shows as **overdue** in the back-office. The host
   cancels it by hand.
5. **Záloha přišla** in the back-office → status **deposit_paid**, and the guest gets a confirmation.
   The board shows the non-refundable share of the deposit (storno rules from `podminky.html`).

## Deploy checklist (one-time)

1. **Cloudflare account** and the domain `apartmanyjadranka.cz` added to it (nameservers switched
   at the registrar). **Copy the existing MX/TXT records** so `info@` keeps working.
2. Create resources:
   ```bash
   npx wrangler d1 create jadranka          # put the id into wrangler.jsonc → database_id
   npx wrangler r2 bucket create jadranka-media
   npm run db:migrate:remote
   node scripts/seed.mjs --remote
   ```
3. **Email (Resend)**: add the domain in Resend, add its DNS records (SPF/DKIM) in Cloudflare,
   create an API key.
4. **Turnstile**: create a widget for the domain and put the site key into `wrangler.jsonc`
   (`TURNSTILE_SITE_KEY`).
5. Secrets:
   ```bash
   npx wrangler secret put LINK_SECRET       # long random string (openssl rand -hex 32)
   npx wrangler secret put TURNSTILE_SECRET
   npx wrangler secret put RESEND_API_KEY
   ```
6. `npm run deploy`, then attach the custom domain to the Worker (Workers → Settings → Domains).
7. **Cloudflare Access** (Zero Trust, free): an application for `apartmanyjadranka.cz/admin*`
   and `apartmanyjadranka.cz/api/admin*`, policy "Emails: info@apartmanyjadranka.cz",
   login method *One-time PIN*. Put the team domain (`xxx.cloudflareaccess.com`) and the
   application **AUD tag** into `wrangler.jsonc` (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`) and deploy
   again. Without them the back-office refuses every request (fails closed).
8. In **Správa → Nastavení**, fill in the bank accounts. In **Ceník**, create the next season.
9. Test: one real request to your own address → approve from the email → check inbox (not spam)
   and that the QR codes scan in a banking app.

## Pilot on workers.dev (before going live)

During the pilot the Worker runs at `https://jadranka.<account>.workers.dev`. The domain
apartmanyjadranka.cz and the old site stay untouched. The host enters bookings in the back-office.
The pilot uses the production D1 database, so its bookings carry over when the site goes live.

- `SITE_URL` = the workers.dev URL, `NOINDEX` = `"1"` (adds `X-Robots-Tag: noindex`).
- No `RESEND_API_KEY`: nothing is sent, and every email is visible under **Správa → E-maily**.
- Turnstile widget with the workers.dev hostname. Its site key goes in `wrangler.jsonc`,
  the secret in `TURNSTILE_SECRET`.
- Cloudflare Access: a **self-hosted** application with the workers.dev hostname and the paths
  `admin`, `admin/*`, `api/admin/*` (the Worker also checks the token itself and fails closed).

Going live: steps 1, 3, 6 and 7 of the checklist above, then `SITE_URL` = the domain, `NOINDEX` = `"0"`,
`wrangler secret put RESEND_API_KEY`, and deploy.

## Notes

- English version: `site/en/` holds English copies of every page under the same file names
  (`/en/apartman-1.html`…), with root-absolute asset paths (`/style.css`, `/photos/…`). The nav
  link with `data-lang-switch` jumps to the same page in the other language (`main.js`), and the
  Worker adds `hreflang` links. A text change on one page must be made in both languages.
- The reservation stores `lang` (from `<html lang>` of the page the guest booked on). Guest emails
  use it; host emails and the back-office stay Czech and mark English guests with **EN**.
  Photos have `alt` (Czech) and `alt_en`, both editable under **Fotky**.

- Booking ahead: the public calendar offers every season that has a price list in **Ceník**
  (create the next one with "Vytvořit sezónu"). The back-office board shows the next few years
  even without a price list; manual bookings there need the total price entered by hand.
- **Napsat hostovi** in a reservation's detail sends a free-form email (Reply-To info@) and
  stores the text in the reservation history.

- `site/photos/video/video.mp4` (31 MB) is excluded from deployment (`site/.assetsignore`):
  it is over the 25 MiB Workers asset limit and nothing on the site uses it.
- Photos already in `site/photos/` stay in git. New uploads go to R2 (`/media/...`), resized in
  the browser to 2000 px plus a 640 px thumbnail.
- Prices, season dates, price ranges and photo galleries in the HTML are rewritten on the fly
  from D1 (`data-price`, `data-price-range`, `data-season-dates`, `data-season-year`,
  `data-photos` hooks). The text in the HTML is only the fallback.
