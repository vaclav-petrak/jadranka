import { describe, expect, it } from 'vitest';
import { storno } from '../src/storno';
import { quote, displayYear, type PricingConfig } from '../src/pricing';
import { signLink, verifyLink } from '../src/tokens';
import { parseCnbRate, spaydPayload, epcPayload, ascii } from '../src/payments';
import { addDays, daysBetween, nightsCz } from '../src/dates';
import { phoneCountry, validPhone } from '../src/phone';
import type { Reservation } from '../src/env';
import type { Settings } from '../src/settings';

const cfg: PricingConfig = {
  apartments: [{ id: 'a1', label: 'Apartmán 1', sort: 0 }],
  years: [{ year: 2027, open_from: '2027-05-15', open_to: '2027-10-31' }],
  tiers: [
    { year: 2027, tier: 'low', label: '', date_from: '2027-05-01', date_to: '2027-06-30' },
    { year: 2027, tier: 'peak', label: '', date_from: '2027-07-01', date_to: '2027-09-03' },
  ],
  prices: [
    { apartment_id: 'a1', year: 2027, tier: 'low', eur_per_night: 90 },
    { apartment_id: 'a1', year: 2027, tier: 'peak', eur_per_night: 130 },
  ],
};

describe('dates', () => {
  it('adds days across months and counts nights', () => {
    expect(addDays('2027-06-30', 1)).toBe('2027-07-01');
    expect(daysBetween('2027-07-03', '2027-07-10')).toBe(7);
    expect([1, 2, 5].map(nightsCz)).toEqual(['1 noc', '2 noci', '5 nocí']);
  });
});

describe('pricing', () => {
  it('sums nights across a tier boundary (departure night not charged)', () => {
    expect(quote(cfg, 'a1', '2027-06-28', '2027-07-03')).toEqual({ ok: true, nights: 5, total: 3 * 90 + 2 * 130 });
  });
  it('rejects nights outside the open window or tiers', () => {
    expect(quote(cfg, 'a1', '2027-05-10', '2027-05-17').ok).toBe(false);   // before open_from
    expect(quote(cfg, 'a1', '2027-09-03', '2027-09-05').ok).toBe(false);   // no tier after 09-03
    expect(quote(cfg, 'a1', '2027-07-03', '2027-07-03').ok).toBe(false);   // zero nights
    expect(quote(cfg, 'xx', '2027-07-03', '2027-07-05').ok).toBe(false);
  });
  it('shows the first season that has not ended', () => {
    expect(displayYear(cfg, '2026-11-25')).toBe(2027);
    expect(displayYear(cfg, '2028-01-01')).toBe(2027);
  });
});

describe('storno (deposit = 50 % of 1000 €, 2 000 Kč at 25 Kč/€ = 80 €)', () => {
  const r = { arrival: '2027-07-31', total_eur: 1000, deposit_eur: 500, rate_czk: 25 };
  const at = (today: string) => storno(r, today);
  it('is free more than 30 days before arrival', () => {
    expect(at('2027-06-30')).toMatchObject({ daysBefore: 31, feeEur: 0, share: 0, next: { date: '2027-07-01', share: 0.16 } });
  });
  it('charges the fixed fee 30–15 days before', () => {
    expect(at('2027-07-01')).toMatchObject({ daysBefore: 30, feeEur: 80, share: 0.16 });
    expect(at('2027-07-16')).toMatchObject({ daysBefore: 15, feeEur: 80, next: { date: '2027-07-17', share: 0.6 } });
  });
  it('charges 30 % of the total 14–5 days before', () => {
    expect(at('2027-07-17')).toMatchObject({ daysBefore: 14, feeEur: 300, share: 0.6 });
    expect(at('2027-07-26')).toMatchObject({ daysBefore: 5, share: 0.6, next: { date: '2027-07-27', share: 1 } });
  });
  it('keeps the whole deposit less than 5 days before', () => {
    expect(at('2027-07-27')).toMatchObject({ daysBefore: 4, feeEur: 500, share: 1, next: null });
  });
});

describe('signed links', () => {
  it('round-trips, rejects tampering and expiry', async () => {
    const t = await signLink('s', { id: 7, a: 'approve', exp: Math.floor(Date.now() / 1000) + 60 });
    expect(await verifyLink('s', t)).toMatchObject({ id: 7, a: 'approve' });
    expect(await verifyLink('other', t)).toBeNull();
    // change the payload (id 7 → 8) but keep the old signature
    const [, sig] = t.split('.');
    const forged = btoa(JSON.stringify({ id: 8, a: 'approve', exp: Math.floor(Date.now() / 1000) + 60 })).replace(/=+$/, '');
    expect(await verifyLink('s', `${forged}.${sig}`)).toBeNull();
    const old = await signLink('s', { id: 7, a: 'approve', exp: 1 });
    expect(await verifyLink('s', old)).toBeNull();
  });
});

describe('payments', () => {
  it('parses the ČNB daily rate file', () => {
    const txt = '25.11.2026 #228\nzemě|měna|množství|kód|kurz\nEMU|euro|1|EUR|24,330\nJaponsko|jen|100|JPY|15,123\n';
    expect(parseCnbRate(txt)).toEqual({ date: '2026-11-25', rate: 24.33 });
  });
  it('builds QR payment payloads without diacritics', () => {
    const s = { account_holder: 'Účet Žluťoučký', iban_eur: 'CZ65 0800 0000 1920 0014 5399', bic_eur: '', iban_czk: 'CZ6508000000192000145399', eur_czk: 25 } as Settings;
    const r = { vs: '2700001', name: 'Jana Testová', deposit_eur: 455, rate_czk: 24.5 } as Reservation;
    expect(spaydPayload(s, r)).toBe('SPD*1.0*ACC:CZ6508000000192000145399*AM:11148.00*CC:CZK*X-VS:2700001*MSG:Zaloha Jana Testova');
    expect(epcPayload(s, r)!.split('\n')).toEqual(['BCD', '002', '1', 'SCT', '', 'Ucet Zlutoucky', 'CZ6508000000192000145399', 'EUR455.00', '', '', 'Zaloha 2700001 Jana Testova']);
    expect(ascii('Příliš*žluťoučký')).toBe('Priliszlutoucky');
  });
});

describe('phone prefix', () => {
  it.each([['+420 777 111 222', 'CZ'], ['00421 900 111 222', 'SK'], ['+385 91 123 4567', 'HR'], ['+44 (0)7700 900123', 'GB'], ['+7 701 111 2233', 'KZ'], ['+1 212 555 0100', 'US']])(
    '%s → %s', (n, c) => { expect(phoneCountry(n)).toBe(c); expect(validPhone(n)).toBe(true); });
  it.each(['777 111 222', '420 777 111 222', '+777 111 222', '+420 777 111', '+420 call me 777111222', '+999 777 111 222', ''])(
    'rejects %s', n => expect(validPhone(n)).toBe(false));
});
