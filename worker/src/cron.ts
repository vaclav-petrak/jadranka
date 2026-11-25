// Hourly housekeeping:
//  - deposit reminder to the guest N days before the due date (once)
//  - nudge the host about requests pending for more than 20 hours (once)
//  - mark finished paid stays as completed
//  - refresh the ČNB EUR/CZK rate (once per day, after it is published ~14:30)
import type { Env, Reservation } from './env';
import { addDays, nowIso, todayPrague } from './dates';
import { loadSettings } from './settings';
import { refreshCnbRate } from './payments';
import { logEvent, notify } from './reservations';

export async function runCron(env: Env, now = new Date()) {
  const db = env.DB;
  const today = todayPrague(now);
  const s = await loadSettings(db);
  const report: Record<string, number | string> = {};

  // Deposit reminders
  const reminderDay = addDays(today, s.reminder_days_before);
  const { results: dueSoon } = await db.prepare(
    `SELECT * FROM reservations WHERE status = 'approved' AND reminded_at IS NULL
     AND deposit_due IS NOT NULL AND deposit_due <= ? AND deposit_due >= ? AND email != ''`,
  ).bind(reminderDay, today).all<Reservation>();
  for (const r of dueSoon) {
    await notify(env, r, 'guest_deposit_reminder');
    await db.prepare('UPDATE reservations SET reminded_at = ? WHERE id = ?').bind(nowIso(now), r.id).run();
    await logEvent(db, r.id, 'reminder', 'system', 'Připomínka zálohy odeslána');
  }
  report.reminders = dueSoon.length;

  // Host nudges
  const cutoff = new Date(now.getTime() - 20 * 3_600_000).toISOString();
  const { results: stale } = await db.prepare(
    `SELECT * FROM reservations WHERE status = 'pending' AND host_nudged_at IS NULL AND created_at <= ?`,
  ).bind(cutoff).all<Reservation>();
  for (const r of stale) {
    await notify(env, r, 'host_nudge');
    await db.prepare('UPDATE reservations SET host_nudged_at = ? WHERE id = ?').bind(nowIso(now), r.id).run();
  }
  report.nudges = stale.length;

  // Completed stays
  const done = await db.prepare(
    `UPDATE reservations SET status = 'completed', updated_at = ? WHERE status = 'deposit_paid' AND departure <= ?`,
  ).bind(nowIso(now), today).run();
  report.completed = done.meta.changes;

  // Exchange rate
  if (s.eur_czk_date !== today && now.getUTCHours() >= 13) {
    try {
      const rate = await refreshCnbRate(db);
      report.rate = rate ? `${rate.rate} (${rate.date})` : 'unavailable';
    } catch (e) {
      report.rate = `error: ${(e as Error).message}`;
    }
  }
  return report;
}
