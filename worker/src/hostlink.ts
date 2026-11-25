// /r/:token — one-click approve/deny from the host's email.
// GET shows a confirmation page (email scanners only ever GET); POST performs the action.
import type { Env } from './env';
import { esc } from './emails';
import { fmtCz, nightsCz } from './dates';
import { verifyLink } from './tokens';
import * as R from './reservations';

function page(title: string, body: string): Response {
  const html = `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} — Apartmány Jadranka</title>
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;600&family=DM+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  :root { --sand:#f5f0e8; --sand-light:#faf7f2; --stone:#d4cfc5; --sea:#1a6b7a; --sea-deep:#0e4650; --terracotta:#c4694a; --ink:#1a1a18; --ink-light:#4a4a45; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--sand-light); color:var(--ink); font:16px/1.55 'DM Sans',system-ui,sans-serif; }
  main { max-width:560px; margin:40px auto; padding:0 16px; }
  .card { background:#fff; border:1px solid var(--stone); border-radius:8px; padding:28px; }
  h1 { font-family:'Cormorant Garamond',Georgia,serif; font-weight:600; color:var(--sea-deep); font-size:30px; margin:0 0 16px; }
  dl { display:grid; grid-template-columns:auto 1fr; gap:6px 16px; margin:0 0 20px; }
  dt { color:var(--ink-light); } dd { margin:0; }
  textarea { width:100%; min-height:110px; padding:10px; font:inherit; border:1px solid var(--stone); border-radius:6px; }
  label { display:block; margin:0 0 6px; font-weight:500; }
  .hint { font-size:14px; color:var(--ink-light); margin:6px 0 18px; }
  button { font:inherit; font-weight:600; border:0; border-radius:6px; padding:12px 22px; color:#fff; background:var(--sea); cursor:pointer; }
  button.deny { background:var(--terracotta); }
  .msg { padding:12px 16px; background:var(--sand); border-left:3px solid var(--sea); margin:0 0 16px; }
  a { color:var(--sea); }
</style></head><body><main><div class="card">${body}</div></main></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
}

async function summary(env: Env, r: NonNullable<Awaited<ReturnType<typeof R.getReservation>>>) {
  const apt = await env.DB.prepare('SELECT label FROM apartments WHERE id = ?').bind(r.apartment_id).first<{ label: string }>();
  return `<dl>
    <dt>Host</dt><dd><strong>${esc(r.name)}</strong></dd>
    <dt>Apartmán</dt><dd>${esc(apt?.label ?? r.apartment_id)}</dd>
    <dt>Termín</dt><dd>${fmtCz(r.arrival)} – ${fmtCz(r.departure)} (${nightsCz(r.nights)})</dd>
    <dt>Cena</dt><dd>${r.total_eur} € (záloha ${r.deposit_eur} €)</dd>
    <dt>Kontakt</dt><dd>${esc(r.email)}<br>${esc(r.phone)}</dd>
    ${r.lang === 'en' ? '<dt>Jazyk</dt><dd><strong>angličtina</strong> — hostovi jdou e-maily anglicky, zprávu pište anglicky</dd>' : ''}
  </dl>${r.message ? `<div class="msg">${esc(r.message).replace(/\n/g, '<br>')}</div>` : ''}`;
}

export async function hostLink(env: Env, req: Request, token: string): Promise<Response> {
  const p = await verifyLink(env.LINK_SECRET, token);
  if (!p || (p.a !== 'approve' && p.a !== 'deny')) {
    return page('Neplatný odkaz', `<h1>Odkaz je neplatný</h1><p>Odkaz vypršel nebo je poškozený. Rezervaci vyřiďte v <a href="/admin/">administraci</a>.</p>`);
  }
  const r = await R.getReservation(env.DB, p.id);
  if (!r) return page('Nenalezeno', '<h1>Rezervace neexistuje</h1>');
  const adminLink = `<p><a href="/admin/#r=${r.id}">Otevřít v administraci →</a></p>`;

  if (r.status !== 'pending') {
    return page('Již vyřízeno', `<h1>Už je vyřízeno</h1><p>Tato poptávka je ve stavu <strong>${R.STATUS_LABELS[r.status]}</strong>.</p>${await summary(env, r)}${adminLink}`);
  }

  const approve = p.a === 'approve';
  if (req.method === 'POST') {
    const form = await req.formData();
    const message = String(form.get('message') ?? '').trim().slice(0, 2000);
    try {
      if (approve) await R.approve(env, r.id, 'host (e-mail)', message);
      else await R.deny(env, r.id, 'host (e-mail)', message);
    } catch (e) {
      return page('Chyba', `<h1>Nepodařilo se</h1><p>${esc((e as Error).message)}</p>${adminLink}`);
    }
    return page('Hotovo', `<h1>${approve ? 'Rezervace potvrzena' : 'Poptávka zamítnuta'}</h1>
      <p>${approve ? 'Hostovi jsme poslali potvrzení s platebními údaji.' : 'Hostovi jsme poslali odpověď a termín je znovu volný.'}</p>${await summary(env, r)}${adminLink}`);
  }

  return page(approve ? 'Potvrdit rezervaci' : 'Zamítnout poptávku', `
    <h1>${approve ? 'Potvrdit rezervaci?' : 'Zamítnout poptávku?'}</h1>
    ${await summary(env, r)}
    <form method="post">
      <label for="message">Zpráva pro hosta (nepovinné)</label>
      <textarea id="message" name="message" placeholder="${r.lang === 'en'
        ? (approve ? 'E.g. We look forward to welcoming you! You can park right next to the house.' : 'E.g. Unfortunately these dates are taken, but we have availability from 18 July.')
        : (approve ? 'Např. Těšíme se na vás! Parkovat můžete přímo u domu.' : 'Např. V tomto termínu je bohužel obsazeno, ale od 18. 7. máme volno.')}"></textarea>
      <p class="hint">${approve ? 'Host dostane e-mail s potvrzením a údaji k platbě zálohy.' : 'Host dostane e-mail, že ho v tomto termínu nemůžeme ubytovat.'}</p>
      <button type="submit" class="${approve ? '' : 'deny'}">${approve ? 'Potvrdit a odeslat' : 'Zamítnout a odeslat'}</button>
    </form>${adminLink}`);
}
