import type { Env } from './env';
import { isDev } from './env';
import { nowIso } from './dates';

export interface Mail {
  kind: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  reservationId?: number;
}

/**
 * Store every email in the outbox (audit + dev inbox) and send it via Resend
 * when an API key is configured. Never throws: a failed send is recorded.
 */
export async function sendMail(env: Env, mail: Mail): Promise<{ ok: boolean; error?: string }> {
  const created = nowIso();
  const row = await env.DB.prepare(
    `INSERT INTO outbox (reservation_id, kind, to_addr, subject, html, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  ).bind(mail.reservationId ?? null, mail.kind, mail.to, mail.subject, mail.html, mail.text, created)
    .first<{ id: number }>();

  let error: string | undefined;
  if (!mail.to) {
    error = 'Chybí e-mailová adresa příjemce.';
  } else if (env.RESEND_API_KEY && !isDev(env)) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: env.MAIL_FROM,
          to: [mail.to],
          reply_to: env.MAIL_REPLY_TO,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
        }),
      });
      if (!res.ok) error = `Resend ${res.status}: ${(await res.text()).slice(0, 300)}`;
    } catch (e) {
      error = `Resend: ${(e as Error).message}`;
    }
  } else {
    console.log(`[mail:${mail.kind}] → ${mail.to}: ${mail.subject}`);
  }

  await env.DB.prepare('UPDATE outbox SET sent_at = ?, error = ? WHERE id = ?')
    .bind(error ? null : nowIso(), error ?? null, row!.id).run();
  if (mail.reservationId) {
    await env.DB.prepare('INSERT INTO events (reservation_id, at, kind, actor, message) VALUES (?, ?, ?, ?, ?)')
      .bind(mail.reservationId, nowIso(), 'email', 'system',
        `${mail.subject} → ${mail.to}${error ? ` (CHYBA: ${error})` : ''}`).run();
  }
  return error ? { ok: false, error } : { ok: true };
}
