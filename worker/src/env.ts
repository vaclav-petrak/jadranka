export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS: Fetcher;
  SITE_URL: string;
  MAIL_FROM: string;
  MAIL_REPLY_TO: string;
  TURNSTILE_SITE_KEY: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  // "1" on a staging copy: every Worker response gets X-Robots-Tag: noindex
  NOINDEX?: string;
  // secrets
  LINK_SECRET: string;
  TURNSTILE_SECRET?: string;
  RESEND_API_KEY?: string;
  // local development only: skips Access + Turnstile, never sends real email
  DEV_MODE?: string;
}

export const isDev = (env: Env) => env.DEV_MODE === '1';

export type Lang = 'cs' | 'en';
export const asLang = (v: unknown): Lang => (v === 'en' ? 'en' : 'cs');

export type Status =
  | 'pending' | 'approved' | 'deposit_paid' | 'completed'
  | 'denied' | 'cancelled' | 'blocked';

/** Statuses whose nights are occupied (block new requests). */
export const ACTIVE_STATUSES: Status[] = ['pending', 'approved', 'deposit_paid', 'completed', 'blocked'];

export interface Reservation {
  id: number;
  vs: string | null;
  apartment_id: string;
  arrival: string;
  departure: string;
  nights: number;
  total_eur: number;
  deposit_eur: number;
  name: string;
  email: string;
  phone: string;
  message: string;
  status: Status;
  source: 'web' | 'manual' | 'block';
  deposit_due: string | null;
  rate_czk: number | null;
  rate_date: string | null;   // day the locked rate is from
  paid_amount: number | null;
  paid_currency: 'EUR' | 'CZK' | null;
  paid_at: string | null;
  reminded_at: string | null;
  host_nudged_at: string | null;
  host_note: string;
  lang: Lang;
  created_at: string;
  updated_at: string;
}
