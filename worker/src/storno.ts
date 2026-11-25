// Cancellation fees from podminky.html ("Storno podmínky"), d = days before arrival:
//   d > 30        → 0
//   15 ≤ d ≤ 30   → fixed fee (2 000 Kč, converted at the locked rate)
//   5 ≤ d < 15    → 30 % of the total price
//   d < 5         → 50 % of the total price (= the whole deposit)
// The fee never exceeds the deposit.
import { addDays, daysBetween } from './dates';

export interface StornoInput {
  arrival: string;
  total_eur: number;
  deposit_eur: number;
  rate_czk: number | null;   // EUR→CZK, locked at approval
}

export interface StornoState {
  daysBefore: number;
  feeEur: number;
  /** 0–1 share of the deposit that is non-refundable today */
  share: number;
  /** when the share next increases (null if it is already final) */
  next: { date: string; share: number } | null;
}

function feeAt(r: StornoInput, d: number, fixedCzk: number, fallbackRate: number): number {
  const rate = r.rate_czk || fallbackRate;
  let fee: number;
  if (d > 30) fee = 0;
  else if (d >= 15) fee = fixedCzk / rate;
  else if (d >= 5) fee = r.total_eur * 0.3;
  else fee = r.total_eur * 0.5;
  return Math.min(Math.round(fee * 100) / 100, r.deposit_eur);
}

export function storno(r: StornoInput, today: string, fixedCzk = 2000, fallbackRate = 25): StornoState {
  const d = daysBetween(today, r.arrival);
  const share = (fee: number) => (r.deposit_eur > 0 ? Math.min(1, fee / r.deposit_eur) : 0);
  const feeEur = feeAt(r, d, fixedCzk, fallbackRate);
  // Thresholds where the bracket changes: d becomes 30, 14, 4.
  const nextD = d > 30 ? 30 : d >= 15 ? 14 : d >= 5 ? 4 : null;
  const next = nextD === null ? null : {
    date: addDays(r.arrival, -nextD),
    share: share(feeAt(r, nextD, fixedCzk, fallbackRate)),
  };
  return { daysBefore: d, feeEur, share: share(feeEur), next };
}
