---
name: verify
description: How to run and verify the Jadranka site, reservation API and back-office (Cloudflare Worker)
---

# Verifying the Jadranka site

The public site is plain HTML/CSS/JS in `site/`. The reservation backend and
back-office are a Cloudflare Worker in `worker/` (D1 + R2), which also serves
`site/` as static assets. See `worker/README.md`.

## Launch

```bash
cd worker
npm run db:migrate:local && npm run seed     # first time only
npx wrangler dev --port 8787 --ip 127.0.0.1 < /dev/null   # run in background
```

`.dev.vars` must contain `DEV_MODE=1` (copy `.dev.vars.example`): no Access login,
no Turnstile, emails stored in the outbox only.

Tests: `cd worker && npx vitest run` (runs inside workerd) and `npx tsc --noEmit`.

## Drive

Playwright with system Chrome works (no browser download needed):

```js
const browser = await chromium.launch({ channel: 'chrome', headless: true });
```

Install the `playwright` npm package into the scratchpad dir, not the repo.

## Flows worth driving

- Public calendar (`index.html`, `apartman-*.html`, `[data-calendar]`): wait for
  `#kalendar .cal-grid .cal-day`. Only **available** days carry `data-date`
  (booked/past days are disabled without it). After picking an arrival, booked
  days that are valid check-out days render as `.cal-day.checkout` with `data-date`.
- Submit → `POST /api/reservations`; check `GET /api/admin/outbox` for the
  guest and host emails; the host email contains `/r/<token>` approve/deny links
  (GET = confirmation page, POST = action).
- Back-office `/admin/`: `?today=YYYY-MM-DD` fakes the date in dev; `#r=<id>`
  opens a reservation. Dialogs are in-page modals (`#modal [data-ok]`), never
  browser `confirm()`.
- Cron: `GET /api/admin-dev/cron?now=<ISO>` (dev only).
- HTML rewriting: `curl /apartman-1` shows DB prices/photos in the `data-*` hooks.
- English site: `/en/…` (same file names). Booking there stores `lang: 'en'` → guest emails
  in English, host email subject gets `[EN]`. After a new migration run
  `npm run db:migrate:local` and `npm run seed` (fills English photo captions).

## Gotchas

- Seed data has only the 2026 season. If today is past it, create the next
  season (Ceník → "Vytvořit sezónu", or `POST /api/admin/pricing/<Y>/copy`)
  before testing the public calendar.
- `wrangler dev` crashes with `spawn EBADF` if its assets directory contains
  huge trees (node_modules, .git). That's why the site lives in `site/`, not the repo root.
- `/apartman-1.html` 307-redirects to `/apartman-1` (Workers assets html handling).
- Each Playwright run consumes pending requests; reset test data via the admin API first.
- `/favicon.ico` 404s in the console — pre-existing, ignore.
