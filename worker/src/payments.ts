// Payment instructions: amounts, QR payloads (EPC/SEPA for EUR, QR Platba/SPAYD for CZK)
// and the daily ČNB EUR/CZK rate.
import qrcode from 'qrcode-generator';
import type { Reservation } from './env';
import type { Settings } from './settings';
import { saveSettings } from './settings';

/** Strip diacritics and characters QR payment formats do not like. */
export const ascii = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '').replace(/\*/g, '');

export const compactIban = (s: string) => s.replace(/\s+/g, '').toUpperCase();

export const depositCzk = (r: Pick<Reservation, 'deposit_eur' | 'rate_czk'>, fallbackRate: number) =>
  Math.round(r.deposit_eur * (r.rate_czk || fallbackRate));

/** The rate behind the CZK amounts: locked at approval, until then today's one. */
export const rateInfo = (r: Pick<Reservation, 'rate_czk' | 'rate_date'>, s: Pick<Settings, 'eur_czk' | 'eur_czk_date'>) =>
  r.rate_czk
    ? { rate: r.rate_czk, date: r.rate_date, locked: true }
    : { rate: s.eur_czk, date: s.eur_czk_date || null, locked: false };

export const fmtEur = (n: number) => `${n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} €`;
export const fmtCzk = (n: number) => `${Math.round(n).toLocaleString('cs-CZ')} Kč`;

/** EPC QR ("SEPA QR") payload — understood by most EU banking apps. */
export function epcPayload(s: Settings, r: Reservation): string | null {
  if (!s.iban_eur || !s.account_holder) return null;
  return [
    'BCD', '002', '1', 'SCT',
    ascii(s.bic_eur).replace(/\s/g, ''),
    ascii(s.account_holder).slice(0, 70),
    compactIban(s.iban_eur),
    `EUR${r.deposit_eur.toFixed(2)}`,
    '', '',
    ascii(`Zaloha ${r.vs} ${r.name}`).slice(0, 140),
  ].join('\n');
}

/** Czech QR Platba (SPAYD) payload. */
export function spaydPayload(s: Settings, r: Reservation): string | null {
  if (!s.iban_czk) return null;
  const amount = depositCzk(r, s.eur_czk);
  return [
    'SPD', '1.0',
    `ACC:${compactIban(s.iban_czk)}`,
    `AM:${amount.toFixed(2)}`,
    'CC:CZK',
    `X-VS:${r.vs}`,
    `MSG:${ascii(`Zaloha ${r.name}`).slice(0, 60)}`,
  ].join('*');
}

/** GIF bytes of a QR code. */
export function qrGif(payload: string, cellSize = 5): Uint8Array {
  const qr = qrcode(0, 'M');
  qr.addData(payload, 'Byte');
  qr.make();
  const dataUrl = qr.createDataURL(cellSize, cellSize * 4);
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}

/** Parse ČNB "denní kurz" text for EUR → CZK. */
export function parseCnbRate(txt: string): { date: string; rate: number } | null {
  const head = txt.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  const line = txt.split('\n').find(l => l.split('|')[3] === 'EUR');
  if (!head || !line) return null;
  const [, , amount, , rate] = line.split('|');
  const value = Number(rate.replace(',', '.')) / Number(amount);
  if (!Number.isFinite(value) || value <= 0) return null;
  return { date: `${head[3]}-${head[2]}-${head[1]}`, rate: value };
}

const CNB_URL = 'https://www.cnb.cz/cs/financni-trhy/devizovy-trh/kurzy-devizoveho-trhu/kurzy-devizoveho-trhu/denni_kurz.txt';

export async function refreshCnbRate(db: D1Database): Promise<{ date: string; rate: number } | null> {
  const res = await fetch(CNB_URL);
  if (!res.ok) return null;
  const parsed = parseCnbRate(await res.text());
  if (parsed) await saveSettings(db, { eur_czk: parsed.rate, eur_czk_date: parsed.date });
  return parsed;
}
