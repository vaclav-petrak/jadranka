// Email templates. Guest emails follow the guest's language (reservation.lang:
// the language of the website they booked on); host emails are always Czech.
// Every template returns { subject, html, text }.
import type { Lang, Reservation } from './env';
import type { Settings } from './settings';
import { depositCzk, rateInfo } from './payments';

export interface MailContent { subject: string; html: string; text: string }

export interface MailCtx {
  r: Reservation;
  apartmentLabel: string;   // Czech label from the DB ("Apartmán 1")
  settings: Settings;
  siteUrl: string;
}

export const esc = (s: unknown) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nl2br = (s: string) => esc(s).replace(/\n/g, '<br>');

const C = { sea: '#1a6b7a', seaDeep: '#0e4650', sand: '#f5f0e8', sandLight: '#faf7f2', stone: '#d4cfc5', ink: '#1a1a18', inkLight: '#4a4a45', terracotta: '#c4694a' };

// ---------------------------------------------------------------------------
// Language-dependent formatting

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(iso: string, lang: Lang): string {
  const [y, m, d] = iso.split('-').map(Number);
  return lang === 'en' ? `${d} ${MONTHS_EN[m - 1]} ${y}` : `${d}. ${m}. ${y}`;
}
export function fmtDateShort(iso: string, lang: Lang): string {
  const [, m, d] = iso.split('-').map(Number);
  return lang === 'en' ? `${d} ${MONTHS_EN[m - 1]}` : `${d}. ${m}.`;
}
export const fmtNights = (n: number, lang: Lang) => lang === 'en'
  ? `${n} ${n === 1 ? 'night' : 'nights'}`
  : `${n} ${n === 1 ? 'noc' : n >= 2 && n <= 4 ? 'noci' : 'nocí'}`;
export const fmtEurL = (n: number, lang: Lang) => lang === 'en'
  ? `€${n.toLocaleString('en-GB', { maximumFractionDigits: 2 })}`
  : `${n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} €`;
export const fmtCzkL = (n: number, lang: Lang) => lang === 'en'
  ? `CZK ${Math.round(n).toLocaleString('en-GB')}`
  : `${Math.round(n).toLocaleString('cs-CZ')} Kč`;
/** "1 € = 24,47 Kč (ze dne 23. 12. 2026)"; the date is left out when unknown. */
export function fmtRate({ rate, date }: { rate: number; date: string | null }, lang: Lang): string {
  const n = rate.toLocaleString(lang === 'en' ? 'en-GB' : 'cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  return lang === 'en'
    ? `€1 = CZK ${n}${date ? ` (as of ${fmtDate(date, lang)})` : ''}`
    : `1 € = ${n} Kč${date ? ` (ze dne ${fmtDate(date, lang)})` : ''}`;
}
/** "Apartmán 1" → "Apartment 1" for English emails. */
export const aptName = (label: string, lang: Lang) => lang === 'en' ? label.replace(/^Apartmán\b/, 'Apartment') : label;

// ---------------------------------------------------------------------------
// Strings

const S = {
  cs: {
    hello: (name: string) => `Dobrý den${name ? `, ${name}` : ''},`,
    apartment: 'Apartmán', arrival: 'Příjezd', departure: 'Odjezd', length: 'Délka pobytu',
    total: 'Cena celkem', deposit: 'Záloha (50 %)', bookingNo: 'Číslo rezervace', dates: 'Termín',
    arrivalTime: '14:00–20:00', departureTime: 'do 10:00',
    signoff: 'Těšíme se na vás', regards: 'S pozdravem', wishes: 'S přáním hezkého dne',
    footer: 'Apartmány Jadranka · Dražica 22, Zubovići, Otok Pag, Hrvatska',
    yourMessage: 'Vaše zpráva:', replyHint: 'Pokud byste chtěli cokoliv upřesnit, stačí odpovědět na tento e-mail.',
    canReply: 'Na tento e-mail můžete přímo odpovědět.',
    vs: 'Variabilní symbol', due: 'Splatnost', amount: 'Částka', holder: 'Příjemce', accNo: 'Číslo účtu',
    payEur: 'Platba v eurech', payCzk: 'Platba v korunách',
    rateNote: (rate: string) => `Částka v korunách je přepočtena kurzem ${rate}.`,
    qrEur: 'QR platba v EUR', qrCzk: 'QR platba v Kč',
    noAccounts: 'Platební údaje vám zašleme v samostatném e-mailu.',
    remainder: (x: string) => `Zbytek ceny (${x}) doplatíte na místě, nejpozději v den odjezdu do 10:00.`,
    // received
    receivedSubject: (stay: string) => `Poptávka přijata — ${stay}`,
    receivedTitle: 'Poptávka přijata', receivedHeading: 'Vaše poptávka',
    receivedIntro: 'děkujeme za vaši poptávku. Termín jsme pro vás předběžně podrželi a <strong>rezervaci potvrdíme do 24 hodin</strong>. Spolu s potvrzením vám pošleme údaje k platbě zálohy.',
    // approved
    approvedSubject: (vs: string) => `Rezervace potvrzena — prosíme o zálohu (VS ${vs})`,
    approvedTitle: 'Rezervace potvrzena', yourBooking: 'Vaše rezervace', payDeposit: 'Platba zálohy',
    approvedIntro: 's radostí potvrzujeme vaši rezervaci. Aby byla závazná, prosíme o zaplacení zálohy podle údajů níže.',
    approvedTerms: (link: string) => `Pokud by záloha do data splatnosti nedorazila, museli bychom rezervaci bohužel zrušit. Storno podmínky najdete v ${link}.`,
    termsLink: 'podmínkách ubytování',
    // denied
    deniedSubject: (stay: string) => `K vaší poptávce — ${stay}`, deniedTitle: 'K vaší poptávce',
    deniedIntro: (dates: string, apt: string) => `děkujeme za zájem o pobyt u nás. Je nám líto, ale v termínu ${dates} vás v apartmánu ${apt} bohužel ubytovat nemůžeme.`,
    deniedOther: (link: string) => `Volné termíny ostatních apartmánů najdete v ${link}. Budeme rádi, když to zkusíte znovu.`,
    calendarLink: 'kalendáři obsazenosti',
    // reminder
    reminderSubject: (vs: string, due: string) => `Připomínka zálohy — VS ${vs}, splatnost ${due}`,
    reminderTitle: 'Připomínka zálohy',
    reminderIntro: (stay: string, due: string) => `dovolujeme si připomenout zálohu za pobyt (${stay}), která je splatná <strong>${due}</strong>.`,
    reminderPaid: 'Pokud jste již zaplatili, děkujeme — platba se k nám možná ještě nedostala a tento e-mail můžete ignorovat.',
    // paid
    paidSubject: (stay: string) => `Záloha přijata — těšíme se na vás (${stay})`, paidTitle: 'Záloha přijata',
    paidIntro: (amount: string) => `děkujeme, záloha ${amount} k nám dorazila a vaše rezervace je tímto <strong>závazná</strong>.`,
    paidRest: (x: string) => `Zbytek ceny (${x}) doplatíte na místě, nejpozději v den odjezdu do 10:00. Pokud byste přijížděli po 20:00, dejte nám prosím vědět.`,
    // cancelled
    cancelledSubject: (stay: string) => `Rezervace zrušena — ${stay}`, cancelledTitle: 'Rezervace zrušena',
    cancelledIntro: (stay: string, vs: string) => `vaše rezervace (${stay}, VS ${vs}) byla zrušena.`,
    cancelledHelp: 'Kdybyste měli jakýkoliv dotaz, stačí odpovědět na tento e-mail.',
    // message
    messageSubject: (stay: string) => `K vaší rezervaci — ${stay}`, messageTitle: 'Zpráva k rezervaci',
    termsPath: '/podminky.html', calendarPath: '/#kalendar',
  },
  en: {
    hello: (name: string) => `Dear ${name || 'guest'},`,
    apartment: 'Apartment', arrival: 'Arrival', departure: 'Departure', length: 'Length of stay',
    total: 'Total price', deposit: 'Deposit (50%)', bookingNo: 'Booking number', dates: 'Dates',
    arrivalTime: '2–8 pm', departureTime: 'by 10 am',
    signoff: 'We look forward to welcoming you', regards: 'Kind regards', wishes: 'Best wishes',
    footer: 'Apartmány Jadranka · Dražica 22, Zubovići, Island of Pag, Croatia',
    yourMessage: 'Your message:', replyHint: 'If you would like to add or change anything, simply reply to this email.',
    canReply: 'You can reply directly to this email.',
    vs: 'Payment reference (variable symbol)', due: 'Due date', amount: 'Amount', holder: 'Beneficiary', accNo: 'Account number',
    payEur: 'Payment in euros', payCzk: 'Payment in Czech crowns',
    rateNote: (rate: string) => `The CZK amount is converted at the exchange rate ${rate}.`,
    qrEur: 'QR payment in EUR', qrCzk: 'QR payment in CZK',
    noAccounts: 'We will send you the payment details in a separate email.',
    remainder: (x: string) => `The rest of the price (${x}) is paid on site, at the latest on the day of departure by 10 am.`,
    receivedSubject: (stay: string) => `Booking request received — ${stay}`,
    receivedTitle: 'Booking request received', receivedHeading: 'Your request',
    receivedIntro: 'thank you for your booking request. We are holding the dates for you and <strong>will confirm your booking within 24 hours</strong>, together with the details for paying the deposit.',
    approvedSubject: (vs: string) => `Booking confirmed — deposit payment (ref. ${vs})`,
    approvedTitle: 'Booking confirmed', yourBooking: 'Your booking', payDeposit: 'Deposit payment',
    approvedIntro: 'we are happy to confirm your booking. To make it binding, please pay the deposit using the details below.',
    approvedTerms: (link: string) => `If the deposit does not arrive by the due date, we would unfortunately have to cancel the booking. You can find the cancellation policy in our ${link}.`,
    termsLink: 'terms of stay',
    deniedSubject: (stay: string) => `About your booking request — ${stay}`, deniedTitle: 'About your booking request',
    deniedIntro: (dates: string, apt: string) => `thank you for your interest in staying with us. Unfortunately, we are unable to accommodate you in ${apt} on ${dates}.`,
    deniedOther: (link: string) => `You can find free dates in our other apartments in the ${link}. We would be glad if you tried again.`,
    calendarLink: 'availability calendar',
    reminderSubject: (vs: string, due: string) => `Deposit reminder — ref. ${vs}, due ${due}`,
    reminderTitle: 'Deposit reminder',
    reminderIntro: (stay: string, due: string) => `this is a friendly reminder that the deposit for your stay (${stay}) is due on <strong>${due}</strong>.`,
    reminderPaid: 'If you have already paid, thank you — the payment may not have reached us yet, and you can ignore this email.',
    paidSubject: (stay: string) => `Deposit received — see you soon (${stay})`, paidTitle: 'Deposit received',
    paidIntro: (amount: string) => `thank you, we have received your deposit of ${amount} and your booking is now <strong>confirmed</strong>.`,
    paidRest: (x: string) => `The rest of the price (${x}) is paid on site, at the latest on the day of departure by 10 am. If you expect to arrive after 8 pm, please let us know.`,
    cancelledSubject: (stay: string) => `Booking cancelled — ${stay}`, cancelledTitle: 'Booking cancelled',
    cancelledIntro: (stay: string, vs: string) => `your booking (${stay}, ref. ${vs}) has been cancelled.`,
    cancelledHelp: 'If you have any questions, simply reply to this email.',
    messageSubject: (stay: string) => `About your booking — ${stay}`, messageTitle: 'About your booking',
    termsPath: '/en/podminky.html', calendarPath: '/en/#kalendar',
  },
};

// ---------------------------------------------------------------------------
// Building blocks

function layout(title: string, body: string, footer: string, lang: Lang = 'cs'): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title></head>
<body style="margin:0;background:${C.sandLight};font-family:Helvetica,Arial,sans-serif;color:${C.ink};font-size:15px;line-height:1.55">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.sandLight}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border:1px solid ${C.stone};border-radius:6px">
<tr><td style="padding:22px 28px;border-bottom:3px solid ${C.sea};font-family:Georgia,serif;font-size:22px;color:${C.seaDeep}">Apartmány Jadranka</td></tr>
<tr><td style="padding:24px 28px">${body}</td></tr>
<tr><td style="padding:16px 28px;background:${C.sand};font-size:12px;color:${C.inkLight}">${esc(footer)}<br>info@apartmanyjadranka.cz · +420 777 654 579</td></tr>
</table></td></tr></table></body></html>`;
}

const p = (html: string) => `<p style="margin:0 0 14px">${html}</p>`;
const h = (text: string) => `<h2 style="margin:22px 0 10px;font-family:Georgia,serif;font-weight:normal;font-size:19px;color:${C.seaDeep}">${esc(text)}</h2>`;
const link = (href: string, text: string) => `<a href="${esc(href)}" style="color:${C.sea}">${esc(text)}</a>`;
const button = (href: string, label: string, color = C.sea) =>
  `<a href="${esc(href)}" style="display:inline-block;padding:11px 22px;margin:4px 8px 4px 0;background:${color};color:#fff;text-decoration:none;border-radius:4px;font-weight:bold">${esc(label)}</a>`;

function table(rows: [string, string][]): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 14px">${rows.map(([k, v]) =>
    `<tr><td style="padding:6px 12px 6px 0;color:${C.inkLight};border-bottom:1px solid ${C.sand};white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:6px 0;border-bottom:1px solid ${C.sand}">${v}</td></tr>`).join('')}</table>`;
}
const textTable = (rows: [string, string][]) => rows.map(([k, v]) => `${k}: ${v.replace(/<[^>]+>/g, '')}`).join('\n');
const strip = (html: string) => html.replace(/<[^>]+>/g, '');

const quoteBox = (msg: string) =>
  `<div style="margin:0 0 16px;padding:12px 16px;background:${C.sand};border-left:3px solid ${C.terracotta}">${nl2br(msg)}</div>`;

function stayRows(c: MailCtx, lang: Lang): [string, string][] {
  const { r } = c;
  const t = S[lang];
  return [
    [t.apartment, esc(aptName(c.apartmentLabel, lang))],
    [t.arrival, `${fmtDate(r.arrival, lang)} (${t.arrivalTime})`],
    [t.departure, `${fmtDate(r.departure, lang)} (${t.departureTime})`],
    [t.length, fmtNights(r.nights, lang)],
    [t.total, `<strong>${fmtEurL(r.total_eur, lang)}</strong>`],
    [t.deposit, fmtEurL(r.deposit_eur, lang)],
  ];
}

const stayShort = (c: MailCtx, lang: Lang) =>
  `${aptName(c.apartmentLabel, lang)}, ${fmtDateShort(c.r.arrival, lang)}–${fmtDate(c.r.departure, lang)}`;
const signature = (text: string) => `<p style="margin:20px 0 0">${esc(text)}<br><strong>Apartmány Jadranka</strong></p>`;
const signatureText = (text: string) => `\n\n${text}\nApartmány Jadranka`;

/** A guest email in the guest's language. */
function guestMail(c: MailCtx, subject: string, title: string, parts: { html: string; text: string }[], sign: string): MailContent {
  const lang = c.r.lang;
  const t = S[lang];
  const hello = t.hello(c.r.name);
  return {
    subject,
    html: layout(title, p(esc(hello)) + parts.map(x => x.html).join('') + signature(sign), t.footer, lang),
    text: `${hello}\n\n${parts.map(x => x.text).filter(Boolean).join('\n\n')}${signatureText(sign)}`,
  };
}
const para = (html: string) => ({ html: p(html), text: strip(html) });
const heading = (text: string) => ({ html: h(text), text });
const rowsPart = (rows: [string, string][]) => ({ html: table(rows), text: textTable(rows) });
const quotePart = (msg: string) => (msg ? { html: quoteBox(msg), text: msg } : { html: '', text: '' });

// ---------------------------------------------------------------------------
// Payment block

export interface PaymentLinks { qrEur: string | null; qrCzk: string | null }

function paymentBlock(c: MailCtx, links: PaymentLinks): { html: string; text: string } {
  const { r, settings: s } = c;
  const lang = r.lang;
  const t = S[lang];
  const czk = depositCzk(r, s.eur_czk);
  const parts: string[] = [];
  const textParts: string[] = [];
  const common: [string, string][] = [
    [t.vs, `<strong>${esc(r.vs)}</strong>`],
    [t.due, `<strong>${r.deposit_due ? fmtDate(r.deposit_due, lang) : '—'}</strong>`],
  ];
  parts.push(table(common));
  textParts.push(textTable(common));
  const qr = (src: string | null, alt: string) => src
    ? `<p style="margin:0 0 14px"><img src="${esc(src)}" alt="${esc(alt)}" width="180" height="180" style="display:block;border:1px solid ${C.stone}"></p>` : '';

  if (s.iban_eur) {
    const rows: [string, string][] = [
      [t.amount, `<strong>${fmtEurL(r.deposit_eur, lang)}</strong>`],
      [t.holder, esc(s.account_holder)],
      ['IBAN', esc(s.iban_eur)],
      ...(s.bic_eur ? [['BIC / SWIFT', esc(s.bic_eur)] as [string, string]] : []),
    ];
    parts.push(`<h3 style="margin:16px 0 6px;font-size:15px">${esc(t.payEur)}</h3>${table(rows)}${qr(links.qrEur, t.qrEur)}`);
    textParts.push(`\n${t.payEur}\n${textTable(rows)}`);
  }
  if (s.account_czk || s.iban_czk) {
    const rows: [string, string][] = [
      [t.amount, `<strong>${fmtCzkL(czk, lang)}</strong>`],
      [t.holder, esc(s.account_holder)],
      ...(s.account_czk ? [[t.accNo, esc(s.account_czk)] as [string, string]] : []),
      ...(s.iban_czk ? [['IBAN', esc(s.iban_czk)] as [string, string]] : []),
    ];
    const rateNote = t.rateNote(fmtRate(rateInfo(r, s), lang));
    parts.push(`<h3 style="margin:16px 0 6px;font-size:15px">${esc(t.payCzk)}</h3>${table(rows)}${qr(links.qrCzk, t.qrCzk)}` +
      `<p style="margin:0 0 14px;font-size:13px;color:${C.inkLight}">${esc(rateNote)}</p>`);
    textParts.push(`\n${t.payCzk}\n${textTable(rows)}\n${rateNote}`);
  }
  if (!s.iban_eur && !s.account_czk && !s.iban_czk) {
    parts.push(p(t.noAccounts));
    textParts.push(t.noAccounts);
  }
  const tail = t.remainder(fmtEurL(r.total_eur - r.deposit_eur, lang));
  parts.push(p(tail));
  textParts.push(`\n${tail}`);
  return {
    html: `<div style="margin:0 0 16px;padding:4px 18px 4px;border:1px solid ${C.stone};border-radius:6px">${parts.join('')}</div>`,
    text: textParts.join('\n'),
  };
}

// ---------------------------------------------------------------------------
// Guest emails

export function guestReceived(c: MailCtx): MailContent {
  const lang = c.r.lang, t = S[lang];
  return guestMail(c, t.receivedSubject(stayShort(c, lang)), t.receivedTitle, [
    para(t.receivedIntro), heading(t.receivedHeading), rowsPart(stayRows(c, lang)),
    ...(c.r.message ? [para(t.yourMessage), quotePart(c.r.message)] : []),
    para(t.replyHint),
  ], t.signoff);
}

export function guestApproved(c: MailCtx, links: PaymentLinks, hostMessage = ''): MailContent {
  const lang = c.r.lang, t = S[lang];
  const terms = `${c.siteUrl}${t.termsPath}`;
  return guestMail(c, t.approvedSubject(c.r.vs ?? ''), t.approvedTitle, [
    para(t.approvedIntro), quotePart(hostMessage),
    heading(t.yourBooking), rowsPart(stayRows(c, lang)),
    heading(t.payDeposit), paymentBlock(c, links),
    { html: p(t.approvedTerms(link(terms, t.termsLink))), text: `${t.approvedTerms(t.termsLink)} ${terms}` },
  ], t.signoff);
}

export function guestDenied(c: MailCtx, hostMessage = ''): MailContent {
  const lang = c.r.lang, t = S[lang];
  const cal = `${c.siteUrl}${t.calendarPath}`;
  const dates = `${fmtDate(c.r.arrival, lang)} – ${fmtDate(c.r.departure, lang)}`;
  return guestMail(c, t.deniedSubject(stayShort(c, lang)), t.deniedTitle, [
    para(esc(t.deniedIntro(dates, aptName(c.apartmentLabel, lang)))), quotePart(hostMessage),
    { html: p(t.deniedOther(link(cal, t.calendarLink))), text: `${t.deniedOther(t.calendarLink)}: ${cal}` },
  ], t.wishes);
}

export function guestDepositReminder(c: MailCtx, links: PaymentLinks): MailContent {
  const lang = c.r.lang, t = S[lang];
  const due = c.r.deposit_due ? fmtDate(c.r.deposit_due, lang) : '';
  return guestMail(c, t.reminderSubject(c.r.vs ?? '', due), t.reminderTitle, [
    para(t.reminderIntro(esc(stayShort(c, lang)), due)), paymentBlock(c, links), para(t.reminderPaid),
  ], t.signoff);
}

export function guestPaid(c: MailCtx): MailContent {
  const { r } = c;
  const lang = r.lang, t = S[lang];
  const paid = r.paid_currency === 'CZK' ? fmtCzkL(r.paid_amount ?? 0, lang) : fmtEurL(r.paid_amount ?? r.deposit_eur, lang);
  return guestMail(c, t.paidSubject(stayShort(c, lang)), t.paidTitle, [
    para(t.paidIntro(paid)),
    ...(r.paid_currency === 'CZK' ? [para(t.rateNote(fmtRate(rateInfo(r, c.settings), lang)))] : []),
    rowsPart(stayRows(c, lang)), para(t.paidRest(fmtEurL(r.total_eur - r.deposit_eur, lang))),
  ], t.signoff);
}

export function guestCancelled(c: MailCtx, hostMessage = ''): MailContent {
  const lang = c.r.lang, t = S[lang];
  return guestMail(c, t.cancelledSubject(stayShort(c, lang)), t.cancelledTitle, [
    para(esc(t.cancelledIntro(stayShort(c, lang), c.r.vs ?? ''))), quotePart(hostMessage), para(t.cancelledHelp),
  ], t.regards);
}

/** Free-form message from the host about a reservation (sent from the back-office). */
export function guestMessage(c: MailCtx, subject: string, text: string): MailContent {
  const lang = c.r.lang, t = S[lang];
  const rows: [string, string][] = [
    [t.apartment, esc(aptName(c.apartmentLabel, lang))],
    [t.dates, `${fmtDate(c.r.arrival, lang)} – ${fmtDate(c.r.departure, lang)} (${fmtNights(c.r.nights, lang)})`],
    ...(c.r.vs ? [[t.bookingNo, esc(c.r.vs)] as [string, string]] : []),
  ];
  const mail = guestMail(c, subject || t.messageSubject(stayShort(c, lang)), t.messageTitle,
    [{ html: `<div style="margin:0 0 16px">${nl2br(text)}</div>`, text }], t.regards);
  const info = `<div style="margin:22px 0 0;padding-top:12px;border-top:1px solid ${C.sand};font-size:13px;color:${C.inkLight}">${table(rows)}${esc(t.canReply)}</div>`;
  return {
    subject: mail.subject,
    html: mail.html.replace('<tr><td style="padding:16px 28px;background', `<tr><td style="padding:0 28px 24px">${info}</td></tr><tr><td style="padding:16px 28px;background`),
    text: `${mail.text}\n\n---\n${textTable(rows)}\n${t.canReply}`,
  };
}

/** Default subject of a host message, in the guest's language (shown in the back-office). */
export const defaultMessageSubject = (c: MailCtx) => S[c.r.lang].messageSubject(stayShort(c, c.r.lang));

// ---------------------------------------------------------------------------
// Host emails (always Czech)

export interface HostLinks { approve: string; deny: string; admin: string }

export function hostNew(c: MailCtx, links: HostLinks, opts: { reminder?: boolean } = {}): MailContent {
  const { r } = c;
  const rows: [string, string][] = [
    ...stayRows(c, 'cs'),
    ['Host', `<strong>${esc(r.name)}</strong>`],
    ['E-mail', `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>`],
    ['Telefon', `<a href="tel:${esc(r.phone.replace(/\s/g, ''))}">${esc(r.phone)}</a>`],
    ['Jazyk', r.lang === 'en' ? '<strong>angličtina</strong> (e-maily hostovi jdou anglicky)' : 'čeština'],
    ['Číslo rezervace', esc(r.vs)],
  ];
  const lead = opts.reminder
    ? 'Tato poptávka stále čeká na vyřízení — host dostal příslib odpovědi do 24 hodin.'
    : 'Přišla nová poptávka z webu. Termín je v kalendáři předběžně blokovaný.';
  return {
    subject: `${opts.reminder ? 'Připomínka: ' : ''}Nová poptávka${r.lang === 'en' ? ' [EN]' : ''}: ${stayShort(c, 'cs')} (${r.name})`,
    html: layout('Nová poptávka', p(lead) + table(rows) +
      (r.message ? p('Zpráva od hosta:') + quoteBox(r.message) : '') +
      `<p style="margin:18px 0">${button(links.approve, 'Potvrdit rezervaci')}${button(links.deny, 'Zamítnout', C.terracotta)}</p>` +
      p(`<span style="font-size:13px;color:${C.inkLight}">Po potvrzení dostane host automaticky e-mail s platebními údaji${r.lang === 'en' ? ' (anglicky — případnou zprávu pro hosta pište anglicky)' : ''}. Na další stránce můžete připsat vlastní zprávu.</span>`) +
      p(link(links.admin, 'Otevřít v administraci →')), S.cs.footer),
    text: `${lead}\n\n${textTable(rows)}\n${r.message ? `\nZpráva od hosta:\n${r.message}\n` : ''}\nPotvrdit: ${links.approve}\nZamítnout: ${links.deny}\nAdministrace: ${links.admin}`,
  };
}
