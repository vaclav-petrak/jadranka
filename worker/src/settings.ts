export interface Settings {
  host_email: string;
  deposit_pct: number;
  deposit_days: number;
  reminder_days_before: number;
  eur_czk: number;
  eur_czk_date: string;
  account_holder: string;
  iban_eur: string;
  bic_eur: string;
  account_czk: string;
  iban_czk: string;
  storno_fixed_czk: number;
}

const NUMERIC: (keyof Settings)[] = ['deposit_pct', 'deposit_days', 'reminder_days_before', 'eur_czk', 'storno_fixed_czk'];

export const EDITABLE_SETTINGS: (keyof Settings)[] = [
  'host_email', 'account_holder', 'iban_eur', 'bic_eur', 'account_czk', 'iban_czk',
  'deposit_pct', 'deposit_days', 'reminder_days_before', 'eur_czk', 'storno_fixed_czk',
];

export async function loadSettings(db: D1Database): Promise<Settings> {
  const { results } = await db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const s: Record<string, string | number> = {
    host_email: '', deposit_pct: 50, deposit_days: 14, reminder_days_before: 3, eur_czk: 25,
    eur_czk_date: '', account_holder: '', iban_eur: '', bic_eur: '', account_czk: '', iban_czk: '',
    storno_fixed_czk: 2000,
  };
  for (const { key, value } of results) {
    s[key] = NUMERIC.includes(key as keyof Settings) ? Number(value) : value;
  }
  return s as unknown as Settings;
}

export async function saveSettings(db: D1Database, values: Partial<Record<keyof Settings, string | number>>) {
  const stmts = Object.entries(values).map(([k, v]) =>
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(k, String(v)));
  if (stmts.length) await db.batch(stmts);
}
