import { addDays, daysBetween, todayPrague } from './dates';

export interface SeasonYear { year: number; open_from: string; open_to: string }
export interface Tier { year: number; tier: string; label: string; date_from: string; date_to: string }
export interface Price { apartment_id: string; year: number; tier: string; eur_per_night: number }
export interface Apartment { id: string; label: string; sort: number }

export interface PricingConfig {
  apartments: Apartment[];
  years: SeasonYear[];
  tiers: Tier[];
  prices: Price[];
}

export async function loadPricing(db: D1Database): Promise<PricingConfig> {
  const [apartments, years, tiers, prices] = await db.batch([
    db.prepare('SELECT id, label, sort FROM apartments ORDER BY sort'),
    db.prepare('SELECT year, open_from, open_to FROM season_years ORDER BY year'),
    db.prepare('SELECT year, tier, label, date_from, date_to FROM seasons ORDER BY year, date_from'),
    db.prepare('SELECT apartment_id, year, tier, eur_per_night FROM prices'),
  ]);
  return {
    apartments: apartments.results as unknown as Apartment[],
    years: years.results as unknown as SeasonYear[],
    tiers: tiers.results as unknown as Tier[],
    prices: prices.results as unknown as Price[],
  };
}

/** Nightly price for an apartment on a given night, or null when not bookable. */
export function nightPrice(cfg: PricingConfig, apartmentId: string, night: string): number | null {
  const sy = cfg.years.find(y => night >= y.open_from && night <= y.open_to);
  if (!sy) return null;
  const tier = cfg.tiers.find(t => t.year === sy.year && night >= t.date_from && night <= t.date_to);
  if (!tier) return null;
  const p = cfg.prices.find(p => p.apartment_id === apartmentId && p.year === tier.year && p.tier === tier.tier);
  return p ? p.eur_per_night : null;
}

export type Quote =
  | { ok: true; nights: number; total: number }
  | { ok: false; error: string };

/** Price of a stay [arrival, departure). Every night must be bookable. */
export function quote(cfg: PricingConfig, apartmentId: string, arrival: string, departure: string): Quote {
  if (!cfg.apartments.some(a => a.id === apartmentId)) return { ok: false, error: 'Neznámý apartmán.' };
  const nights = daysBetween(arrival, departure);
  if (nights < 1) return { ok: false, error: 'Odjezd musí být po příjezdu.' };
  if (nights > 60) return { ok: false, error: 'Pobyt je příliš dlouhý.' };
  let total = 0;
  for (let d = arrival; d < departure; d = addDays(d, 1)) {
    const p = nightPrice(cfg, apartmentId, d);
    if (p === null) return { ok: false, error: 'Vybraný termín je mimo sezónu.' };
    total += p;
  }
  return { ok: true, nights, total };
}

export const depositFor = (total: number, pct: number) => Math.ceil((total * pct) / 100);

/** The season year shown on the public pages: the first one that hasn't ended yet. */
export function displayYear(cfg: PricingConfig, today = todayPrague()): number | null {
  if (!cfg.years.length) return null;
  const upcoming = cfg.years.find(y => y.open_to >= today);
  return (upcoming ?? cfg.years[cfg.years.length - 1]).year;
}

export function priceRange(cfg: PricingConfig, apartmentId: string, year: number): [number, number] | null {
  const ps = cfg.prices.filter(p => p.apartment_id === apartmentId && p.year === year).map(p => p.eur_per_night);
  return ps.length ? [Math.min(...ps), Math.max(...ps)] : null;
}
