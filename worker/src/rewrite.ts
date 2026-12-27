// Inject prices, season dates and photo galleries from D1 into the static HTML.
// Hooks in the HTML:  data-price="a1:peak"  data-price-range="a1"  data-season-dates="low"
//                     data-season-year      data-photos="<scope>"
// The static content in the HTML stays as the fallback when the DB has no data.
import type { Env } from './env';
import { esc, fmtDateShort } from './emails';
import { displayYear, loadPricing, priceRange } from './pricing';

interface Photo { scope: string; src: string; thumb: string | null; alt: string; alt_en: string }

/** /en/… pages are the English version; everything else is Czech. */
export const pageLang = (path: string) => (path === '/en' || path.startsWith('/en/') ? 'en' : 'cs');

/** The same page in the other language (file names are identical). */
export function counterpartPath(path: string): { cs: string; en: string } {
  const cs = pageLang(path) === 'en' ? path.replace(/^\/en/, '') || '/' : path;
  return { cs, en: cs === '/' ? '/en/' : `/en${cs}` };
}

/** Small version for the gallery grid; the lightbox opens the full `src`. */
export function smallSrc(p: Pick<Photo, 'src' | 'thumb'>): string {
  return `/${p.thumb ?? p.src.replace(/^photos\//, 'photos/small/')}`;
}

export async function rewriteHtml(env: Env, res: Response, url: URL): Promise<Response> {
  const lang = pageLang(url.pathname);
  const cfg = await loadPricing(env.DB);
  const year = displayYear(cfg);
  const { results: photos } = await env.DB.prepare(
    'SELECT scope, src, thumb, alt, alt_en FROM photos WHERE visible = 1 ORDER BY scope, sort, id',
  ).all<Photo>();
  const { results: scopes } = await env.DB.prepare('SELECT scope FROM photo_scopes').all<{ scope: string }>();
  const known = new Set(scopes.map(s => s.scope));
  const byScope = new Map<string, Photo[]>();
  for (const p of photos) byScope.set(p.scope, [...(byScope.get(p.scope) ?? []), p]);

  const rw = new HTMLRewriter();
  if (year !== null) {
    rw.on('[data-season-year]', { element: el => { el.setInnerContent(String(year)); } });
    rw.on('[data-price]', {
      element: el => {
        const [apt, tier] = (el.getAttribute('data-price') ?? '').split(':');
        const p = cfg.prices.find(p => p.apartment_id === apt && p.year === year && p.tier === tier);
        if (p) el.setInnerContent(String(p.eur_per_night));
      },
    });
    rw.on('[data-price-range]', {
      element: el => {
        const range = priceRange(cfg, el.getAttribute('data-price-range') ?? '', year);
        if (range) el.setInnerContent(range[0] === range[1] ? `${range[0]} EUR` : `${range[0]}–${range[1]} EUR`);
      },
    });
    rw.on('[data-season-dates]', {
      element: el => {
        const t = cfg.tiers.find(t => t.year === year && t.tier === el.getAttribute('data-season-dates'));
        if (t) el.setInnerContent(`${fmtDateShort(t.date_from, lang)} – ${fmtDateShort(t.date_to, lang)}`);
      },
    });
  }
  rw.on('[data-photos]', {
    element: el => {
      const scope = el.getAttribute('data-photos') ?? '';
      if (!known.has(scope)) return;
      const html = (byScope.get(scope) ?? []).map(p =>
        `<div class="gal-photo"><img src="/${esc(p.src)}" alt="${esc(lang === 'en' ? p.alt_en || p.alt : p.alt)}" srcset="${esc(smallSrc(p))}" loading="lazy"></div>`).join('\n');
      el.setInnerContent(html, { html: true });
    },
  });

  // Tell search engines about the other language version.
  const alt = counterpartPath(url.pathname);
  rw.on('head', {
    element: el => {
      el.append(`<link rel="alternate" hreflang="cs" href="${url.origin}${alt.cs}">` +
        `<link rel="alternate" hreflang="en" href="${url.origin}${alt.en}">`, { html: true });
    },
  });

  const out = rw.transform(res);
  const headers = new Headers(out.headers);
  // The body now depends on the DB, so the asset ETag no longer identifies it.
  headers.delete('ETag');
  headers.set('Cache-Control', 'no-cache');
  return new Response(out.body, { status: out.status, headers });
}
