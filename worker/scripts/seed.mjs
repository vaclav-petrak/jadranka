#!/usr/bin/env node
// Seed D1 with the data that used to be hard-coded in calendar.js and the HTML:
// apartments, 2026 seasons + prices, photo galleries (src + alt) and default settings.
//
//   node scripts/seed.mjs            → local D1 (wrangler dev)
//   node scripts/seed.mjs --remote   → production D1
//   node scripts/seed.mjs --print    → only print the SQL
//
// Idempotent for apartments/seasons/prices/settings (INSERT OR IGNORE);
// photos are only seeded when the photos table is empty.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(HERE, '../../site');
const args = new Set(process.argv.slice(2));

const APARTMENTS = [
  { id: 'a1', label: 'Apartmán 1', page: 'apartman-1.html', prices: { low: 90, peak: 130, post: 90 } },
  { id: 'a2', label: 'Apartmán 2', page: 'apartman-2.html', prices: { low: 90, peak: 130, post: 90 } },
  { id: 'a3', label: 'Apartmán 3', page: 'apartman-3.html', prices: { low: 120, peak: 180, post: 120 } },
  { id: 'a4', label: 'Apartmán 4', page: 'apartman-4.html', prices: { low: 90, peak: 130, post: 90 } },
  { id: 'a5', label: 'Apartmán 5', page: 'apartman-5.html', prices: { low: 90, peak: 130, post: 90 } },
  { id: 'a6', label: 'Studio 6', page: 'studio-6.html', prices: { low: 70, peak: 90, post: 70 } },
];
const YEAR = 2026;
const SEASON_OPEN = { from: '2026-05-15', to: '2026-10-31' };
const TIERS = [
  { tier: 'low', label: 'Předsezóna', from: '2026-05-01', to: '2026-06-30' },
  { tier: 'peak', label: 'Hlavní sezóna', from: '2026-07-01', to: '2026-09-03' },
  { tier: 'post', label: 'Posezóna', from: '2026-09-04', to: '2026-10-31' },
];
const SETTINGS = {
  host_email: 'info@apartmanyjadranka.cz',
  deposit_pct: '50',
  deposit_days: '14',
  reminder_days_before: '3',
  eur_czk: '25.0',
  eur_czk_date: '',
  account_holder: '',
  iban_eur: '',
  bic_eur: '',
  account_czk: '',           // e.g. 123456789/0800
  iban_czk: '',              // used for the CZK QR Platba
  storno_fixed_czk: '2000',
};

const q = v => v === null || v === undefined ? 'NULL'
  : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
const decode = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// --- Photos: every <div class="gal-photo-grid" data-photos="scope"> … </div> ---
function photoScopes(dir = SITE) {
  const scopes = [];
  const pages = ['index.html', ...APARTMENTS.map(a => a.page)];
  for (const page of pages) {
    const file = path.join(dir, page);
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8');
    const re = /<div class="gal-photo-grid" data-photos="([^"]+)">([\s\S]*?)\n\s*<\/div>/g;
    let m;
    while ((m = re.exec(html))) {
      const [, scope, body] = m;
      // Label: closest preceding section/subtopic titles
      const before = html.slice(0, m.index);
      const topic = [...before.matchAll(/<h2 class="gal-topic-title">([^<]+)<\/h2>/g)].pop();
      const sub = [...before.matchAll(/<h3 class="gal-subtopic-title">([^<]+)<\/h3>/g)].pop();
      const subAfterTopic = sub && topic && sub.index > topic.index;
      const apt = APARTMENTS.find(a => a.page === page);
      const label = apt ? apt.label
        : [topic && decode(topic[1]), subAfterTopic && decode(sub[1])].filter(Boolean).join(' › ');
      const photos = [...body.matchAll(/<img src="([^"]+)" alt="([^"]*)"/g)]
        .map(([, src, alt]) => ({ src: src.replace(/^\//, ''), alt: decode(alt) }));
      scopes.push({ scope, page, label, photos });
    }
  }
  return scopes;
}

function buildSql({ withPhotos }) {
  const out = [];
  for (const [i, a] of APARTMENTS.entries()) {
    out.push(`INSERT OR IGNORE INTO apartments (id, label, sort) VALUES (${q(a.id)}, ${q(a.label)}, ${i});`);
  }
  out.push(`INSERT OR IGNORE INTO season_years (year, open_from, open_to) VALUES (${YEAR}, ${q(SEASON_OPEN.from)}, ${q(SEASON_OPEN.to)});`);
  for (const t of TIERS) {
    out.push(`INSERT OR IGNORE INTO seasons (year, tier, label, date_from, date_to) VALUES (${YEAR}, ${q(t.tier)}, ${q(t.label)}, ${q(t.from)}, ${q(t.to)});`);
  }
  for (const a of APARTMENTS) {
    for (const [tier, eur] of Object.entries(a.prices)) {
      out.push(`INSERT OR IGNORE INTO prices (apartment_id, year, tier, eur_per_night) VALUES (${q(a.id)}, ${YEAR}, ${q(tier)}, ${eur});`);
    }
  }
  for (const [k, v] of Object.entries(SETTINGS)) {
    out.push(`INSERT OR IGNORE INTO settings (key, value) VALUES (${q(k)}, ${q(v)});`);
  }
  const scopes = photoScopes();
  scopes.forEach((s, i) => {
    out.push(`INSERT OR IGNORE INTO photo_scopes (scope, page, label, sort) VALUES (${q(s.scope)}, ${q(s.page)}, ${q(s.label)}, ${i});`);
  });
  if (withPhotos) {
    for (const s of scopes) {
      s.photos.forEach((p, i) => {
        out.push(`INSERT INTO photos (scope, src, alt, sort, visible) VALUES (${q(s.scope)}, ${q(p.src)}, ${q(p.alt)}, ${i}, 1);`);
      });
    }
  }
  // English captions from site/en/ (only fills empty ones, so edits in the back-office win).
  for (const s of photoScopes(path.join(SITE, 'en'))) {
    for (const p of s.photos) {
      out.push(`UPDATE photos SET alt_en = ${q(p.alt)} WHERE scope = ${q(s.scope)} AND src = ${q(p.src)} AND alt_en = '';`);
    }
  }
  return out.join('\n') + '\n';
}

const target = args.has('--remote') ? '--remote' : '--local';
const wrangler = (...a) => execFileSync('npx', ['wrangler', 'd1', ...a], { cwd: path.resolve(HERE, '..'), encoding: 'utf8' });

if (args.has('--print')) {
  process.stdout.write(buildSql({ withPhotos: true }));
} else {
  const count = wrangler('execute', 'jadranka', target, '--json', '--command', 'SELECT COUNT(*) AS n FROM photos');
  const n = JSON.parse(count)[0].results[0].n;
  const sqlFile = path.join(path.resolve(HERE, '..'), '.wrangler', 'seed.sql');
  fs.mkdirSync(path.dirname(sqlFile), { recursive: true });
  fs.writeFileSync(sqlFile, buildSql({ withPhotos: n === 0 }));
  wrangler('execute', 'jadranka', target, '--file', sqlFile);
  console.log(`Seeded (${target}); photos ${n === 0 ? 'inserted' : `kept (${n} existing)`}.`);
}
