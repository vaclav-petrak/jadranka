// Calendar-day helpers on 'YYYY-MM-DD' strings (UTC arithmetic, no TZ drift).

const DAY = 86_400_000;

export const parseIso = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
export const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => toIso(parseIso(iso) + n * DAY);
export const daysBetween = (from: string, to: string) => Math.round((parseIso(to) - parseIso(from)) / DAY);
export const isIsoDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && toIso(parseIso(s)) === s;

/** Today's date in Europe/Prague (the house's calendar). */
export function todayPrague(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(now);
}

/** '2026-07-04' → '4. 7. 2026' */
export const fmtCz = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d}. ${m}. ${y}`;
};
/** '2026-07-04' → '4. 7.' */
export const fmtCzShort = (iso: string) => {
  const [, m, d] = iso.split('-').map(Number);
  return `${d}. ${m}.`;
};

export const nightsCz = (n: number) => `${n} ${n === 1 ? 'noc' : n >= 2 && n <= 4 ? 'noci' : 'nocí'}`;

export const nowIso = (now: Date = new Date()) => now.toISOString();
