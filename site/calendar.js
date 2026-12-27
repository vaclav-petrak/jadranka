/* ============================================================
   Rezervační kalendář (index.html + apartman-*.html)
   Sezóna, ceny i obsazenost se načítají z API (/api/config,
   /api/availability); poptávka se odesílá na /api/reservations.

   Pobyty jsou polootevřené intervaly [příjezd, odjezd): den odjezdu
   jednoho hosta může být dnem příjezdu dalšího.

   Použití: <div class="cal-preview" data-calendar data-apartment="a1"></div>
   (volitelně data-show-select="false" pro skrytí výběru apartmánu)
   ============================================================ */
(function () {
  'use strict';


  // ---- Jazyk (podle <html lang>) -------------------------------

  const LANG = document.documentElement.lang === 'en' ? 'en' : 'cs';
  const LOCALE = LANG === 'en' ? 'en-GB' : 'cs-CZ';
  const T = {
    cs: {
      unavailable: 'Rezervace momentálně nejsou k dispozici.',
      selectApt: 'Výběr apartmánu', prevMonth: 'Předchozí měsíc', nextMonth: 'Další měsíc',
      free: 'Volné', booked: 'Obsazeno',
      name: 'Jméno a příjmení', nameErr: 'Zadejte prosím jméno.',
      email: 'E-mail', emailErr: 'Zadejte platný e-mail.',
      phone: 'Telefon (s předvolbou)', phoneErr: 'Zadejte číslo i s předvolbou, např. +420 777 123 456.',
      message: 'Text vašeho dotazu…', messagePh: 'Text vašeho dotazu',
      consent: 'Souhlasím s <a href="podminky.html" target="_blank" rel="noopener">podmínkami ubytování</a>.',
      consentErr: 'Bez souhlasu s podmínkami nelze poptávku odeslat.',
      submit: 'Odeslat poptávku', sending: 'Odesílám…',
      thanks: 'Děkujeme za vaši poptávku!',
      thanksText: 'Shrnutí jsme vám poslali e-mailem. Rezervaci potvrdíme do 24 hodin a spolu s potvrzením pošleme údaje k platbě zálohy.',
      newRequest: 'Nová poptávka',
      weekdays: ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'],
      today: ' (dnes)', dayFree: (p, note) => `volné, ${p} € za noc${note}`, dayCheckout: 'lze zvolit jako den odjezdu', checkout: 'odjezd',
      states: { booked: 'obsazeno', out: 'mimo sezónu', past: 'nelze rezervovat' },
      clear: 'Zrušit výběr', pickDeparture: d => `Příjezd: <strong>${d}</strong> — vyberte den odjezdu`,
      loadFail: 'Obsazenost se nepodařilo načíst. Zkuste prosím obnovit stránku.',
      rangeTaken: 'Vybraný termín obsahuje obsazené dny — vyberte prosím jiný.',
      waitCaptcha: 'Počkejte prosím na dokončení ověření (zaškrtávací políčko výše).',
      netFail: 'Poptávku se nepodařilo odeslat. Zkontrolujte připojení a zkuste to znovu.',
      sendFail: 'Poptávku se nepodařilo odeslat. Zkuste to prosím znovu.',
      calFail: 'Kalendář se nepodařilo načíst. Napište nám prosím na <a href="mailto:info@apartmanyjadranka.cz">info@apartmanyjadranka.cz</a>.',
      codes: {},
      nights: n => `${n} ${n === 1 ? 'noc' : n <= 4 ? 'noci' : 'nocí'}`,
      date: s => { const [y, m, d] = s.split('-').map(Number); return `${d}. ${m}. ${y}`; },
      apt: label => label,
      eur: n => `${n} €`,
    },
    en: {
      unavailable: 'Bookings are not available at the moment.',
      selectApt: 'Choose an apartment', prevMonth: 'Previous month', nextMonth: 'Next month',
      free: 'Available', booked: 'Booked',
      name: 'Full name', nameErr: 'Please enter your name.',
      email: 'Email', emailErr: 'Please enter a valid email address.',
      phone: 'Phone (with country code)', phoneErr: 'Please include the country code, e.g. +44 7700 900123.',
      message: 'Your message…', messagePh: 'Your message',
      consent: 'I agree to the <a href="podminky.html" target="_blank" rel="noopener">terms of stay</a>.',
      consentErr: 'You need to agree to the terms to send the request.',
      submit: 'Send booking request', sending: 'Sending…',
      thanks: 'Thank you for your booking request!',
      thanksText: 'We have sent you a summary by email. We will confirm your booking within 24 hours and send you the details for paying the deposit.',
      newRequest: 'New request',
      weekdays: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
      today: ' (today)', dayFree: (p, note) => `available, €${p} per night${note}`, dayCheckout: 'can be chosen as departure day', checkout: 'check-out',
      states: { booked: 'booked', out: 'outside the season', past: 'not available' },
      clear: 'Clear selection', pickDeparture: d => `Arrival: <strong>${d}</strong> — now choose your departure day`,
      loadFail: 'We could not load availability. Please refresh the page.',
      rangeTaken: 'The selected dates include booked days — please choose different dates.',
      waitCaptcha: 'Please wait until the verification (checkbox above) is complete.',
      netFail: 'The request could not be sent. Please check your connection and try again.',
      sendFail: 'The request could not be sent. Please try again.',
      calFail: 'The calendar could not be loaded. Please write to us at <a href="mailto:info@apartmanyjadranka.cz">info@apartmanyjadranka.cz</a>.',
      codes: {
        taken: 'Sorry, these dates have just been booked by someone else. Please choose different dates.',
        invalid: 'Please check the selected dates and the form.',
        phone: 'Please enter your phone number with a valid country code, e.g. +44 7700 900123.',
        captcha: 'The anti-spam check failed. Please refresh the page and try again.',
      },
      nights: n => `${n} ${n === 1 ? 'night' : 'nights'}`,
      date: s => { const [y, m, d] = s.split('-').map(Number); return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`; },
      apt: label => label.replace(/^Apartmán\b/, 'Apartment'),
      eur: n => `€${n}`,
    },
  }[LANG];
  // Server error → message in the page language (Czech server messages are used as-is)
  const errorText = res => (LANG === 'cs' ? res.error : T.codes[res.code]) || T.sendFail;

  // ---- Data z API --------------------------------------------

  let configPromise = null;
  function loadConfig() {
    if (!configPromise) {
      configPromise = fetch('/api/config').then(r => {
        if (!r.ok) throw new Error('config ' + r.status);
        return r.json();
      });
    }
    return configPromise;
  }

  async function loadStays(apartmentId) {
    const r = await fetch(`/api/availability?apartment=${encodeURIComponent(apartmentId)}`);
    if (!r.ok) throw new Error('availability ' + r.status);
    return (await r.json()).stays;
  }

  async function submitReservation(payload) {
    const r = await fetch('/api/reservations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, ...data };
  }

  // Cloudflare Turnstile (ochrana proti robotům) — načte se jen když je nastavený klíč.
  let turnstilePromise = null;
  function loadTurnstile() {
    if (!turnstilePromise) {
      turnstilePromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        s.async = true;
        s.onload = () => resolve(window.turnstile);
        s.onerror = reject;
        document.head.appendChild(s);
      });
    }
    return turnstilePromise;
  }

  // ---- Datumové pomůcky (lokální čas, žádné toISOString) ------

  const pad = n => String(n).padStart(2, '0');
  const toIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (isoStr, n) => { const d = fromIso(isoStr); d.setDate(d.getDate() + n); return toIso(d); };
  const daysBetween = (a, b) => Math.round((fromIso(b) - fromIso(a)) / 864e5);
  const fmtCz = T.date;
  const nightsCz = T.nights;

  // ---- Komponenta --------------------------------------------

  function initCalendar(container, { apartmentId = 'a1', showSelect = true } = {}, cfg) {
    const TODAY = cfg.today || toIso(new Date());
    // Rezervovat lze ve všech sezónách, které mají v ceníku ceny (i rok či dva dopředu).
    const seasons = cfg.years.filter(y => y.open_to >= TODAY);
    if (!seasons.length && cfg.years.length) seasons.push(cfg.years[cfg.years.length - 1]); // vše proběhlo – ukázat poslední
    if (!seasons.length) { container.textContent = T.unavailable; return; }
    const APARTMENTS = cfg.apartments;
    const apartment = id => APARTMENTS.find(a => a.id === id) || APARTMENTS[0];
    if (!APARTMENTS.some(a => a.id === apartmentId)) apartmentId = APARTMENTS[0].id;

    function priceFor(aptId, night) {
      const season = seasons.find(s => night >= s.open_from && night <= s.open_to);
      if (!season) return null;
      const tier = cfg.tiers.find(t => t.year === season.year && night >= t.date_from && night <= t.date_to);
      if (!tier) return null;
      const p = cfg.prices.find(p => p.apartment_id === aptId && p.year === season.year && p.tier === tier.tier);
      return p ? p.eur_per_night : null;
    }

    // Cena pobytu: noci od příjezdu do dne před odjezdem (zvládá hranice pásem)
    function totalFor(aptId, from, to) {
      let sum = 0;
      for (let d = from; d < to; d = addDays(d, 1)) sum += priceFor(aptId, d) || 0;
      return sum;
    }

    // Zobrazují se jen měsíce sezón, které ještě neproběhly celé; mezisezóna se přeskakuje.
    const months = []; // [{ y, m }]
    for (const s of seasons) {
      const from = fromIso(s.open_from), to = fromIso(s.open_to);
      for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
        const lastDay = toIso(new Date(d.getFullYear(), d.getMonth() + 1, 0));
        if (lastDay >= TODAY) months.push({ y: d.getFullYear(), m: d.getMonth() });
      }
    }
    if (months.length === 0) { // vše už proběhlo – ukázat poslední měsíc
      const last = fromIso(seasons[seasons.length - 1].open_to);
      months.push({ y: last.getFullYear(), m: last.getMonth() });
    }

    // Na desktopu vždy dva měsíce vedle sebe (nikdy jeden samostatný),
    // na mobilu jeden — podle stejného zlomu jako CSS (768px).
    const twoUp = window.matchMedia('(min-width: 769px)');
    const maxIndex = () => Math.max(0, twoUp.matches ? months.length - 2 : months.length - 1);

    const state = {
      apartmentId,
      monthIndex: 0, // months[0] je aktuální (nebo první nadcházející) měsíc
      selStart: null,
      selEnd: null,
      booked: new Set(),   // obsazené noci
      turnstileToken: '',
      turnstileId: null,
      sending: false,
    };

    container.innerHTML = `
      <div class="cal-header">
        <div class="cal-controls">
          ${showSelect ? `<select class="cal-filter" aria-label="${T.selectApt}">
            ${APARTMENTS.map(a => `<option value="${a.id}"${a.id === state.apartmentId ? ' selected' : ''}>${T.apt(a.label)}</option>`).join('')}
          </select>` : ''}
          <div class="cal-nav">
            <button type="button" class="cal-prev" aria-label="${T.prevMonth}">&#8249;</button>
            <button type="button" class="cal-next" aria-label="${T.nextMonth}">&#8250;</button>
          </div>
        </div>
      </div>
      <div class="cal-body"></div>
      <div class="cal-msg" hidden></div>
      <div class="cal-summary" hidden></div>
      <div class="cal-legend">
        <div class="cal-legend-item"><span class="cal-legend-dot cal-legend-dot--free"></span>${T.free}</div>
        <div class="cal-legend-item"><span class="cal-legend-dot cal-legend-dot--booked"></span>${T.booked}</div>
      </div>
      <div class="res-form-wrap" hidden>
        <form class="res-form" novalidate>
          <div class="res-summary"></div>
          <label class="res-field">${T.name}
            <input type="text" name="name" autocomplete="name">
            <span class="res-field-error">${T.nameErr}</span>
          </label>
          <label class="res-field">${T.email}
            <input type="email" name="email" autocomplete="email">
            <span class="res-field-error">${T.emailErr}</span>
          </label>
          <label class="res-field">${T.phone}
            <input type="tel" name="phone" autocomplete="tel" placeholder="${LANG === 'cs' ? '+420 777 123 456' : '+44 7700 900123'}">
            <span class="res-field-error">${T.phoneErr}</span>
          </label>
          <label class="res-field res-full">${T.message}
            <textarea name="message" rows="4" placeholder="${T.messagePh}"></textarea>
          </label>
          <label class="res-hp" aria-hidden="true" style="position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden">
            Web <input type="text" name="website" tabindex="-1" autocomplete="off">
          </label>
          <label class="res-consent res-full">
            <input type="checkbox" name="consent">
            <span>${T.consent}</span>
            <span class="res-field-error">${T.consentErr}</span>
          </label>
          <div class="res-turnstile res-full"></div>
          <div class="res-error res-full" role="alert" hidden></div>
          <div class="res-actions res-full">
            <button type="submit" class="btn btn-primary">${T.submit}</button>
          </div>
        </form>
        <div class="res-success" hidden>
          <h3>${T.thanks}</h3>
          <p>${T.thanksText}</p>
          <p class="res-success-dates"></p>
          <button type="button" class="btn btn-outline res-reset">${T.newRequest}</button>
        </div>
      </div>
    `;

    const el = sel => container.querySelector(sel);
    const bodyEl = el('.cal-body');
    const msgEl = el('.cal-msg');
    const summaryEl = el('.cal-summary');
    const prevBtn = el('.cal-prev');
    const nextBtn = el('.cal-next');
    const selectEl = el('.cal-filter');
    const formWrap = el('.res-form-wrap');
    const form = el('.res-form');
    const resSummary = el('.res-summary');
    const successEl = el('.res-success');
    const errorEl = el('.res-error');
    const submitBtn = form.querySelector('button[type="submit"]');

    // Stav noci (den příjezdu = první noc)
    function classify(isoDate) {
      if (priceFor(state.apartmentId, isoDate) === null) return 'out';
      if (isoDate < TODAY) return 'past';
      if (state.booked.has(isoDate)) return 'booked';
      return 'available';
    }

    // Všechny noci [from, to) jsou volné
    function nightsFree(from, to) {
      for (let d = from; d < to; d = addDays(d, 1)) {
        if (classify(d) !== 'available') return false;
      }
      return true;
    }

    // Den lze zvolit jako odjezd (i když je to den příjezdu dalšího hosta)
    const canCheckout = d => !!state.selStart && !state.selEnd && d > state.selStart && nightsFree(state.selStart, d);

    function selectionClass(isoDate) {
      if (!state.selStart) return '';
      if (isoDate === state.selStart) return ' sel-start';
      if (!state.selEnd) return '';
      if (isoDate === state.selEnd) return ' sel-end';
      if (isoDate > state.selStart && isoDate < state.selEnd) return ' in-range';
      return '';
    }

    function buildMonthPanel({ y: YEAR, m: month }) {
      const first = new Date(YEAR, month, 1);
      const label = first.toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' });
      const title = label.charAt(0).toUpperCase() + label.slice(1);

      const cells = T.weekdays
        .map(n => `<div class="cal-day-name">${n}</div>`);

      const lead = (first.getDay() + 6) % 7; // týden začíná pondělím
      for (let i = 0; i < lead; i++) cells.push('<div class="cal-day empty"></div>');

      const dayCount = new Date(YEAR, month + 1, 0).getDate();
      for (let day = 1; day <= dayCount; day++) {
        const isoDate = toIso(new Date(YEAR, month, day));
        const cls = classify(isoDate);
        const dateCz = fromIso(isoDate).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long' });
        const todayCls = isoDate === TODAY ? ' today' : '';
        if (cls === 'available') {
          const price = priceFor(state.apartmentId, isoDate);
          const todayNote = isoDate === TODAY ? T.today : '';
          cells.push(
            `<button type="button" class="cal-day available${selectionClass(isoDate)}${todayCls}" data-date="${isoDate}" aria-label="${dateCz} — ${T.dayFree(price, todayNote)}">` +
            `<span class="cal-day-num">${day}</span><span class="cal-day-price">${T.eur(price)}</span></button>`
          );
        } else if (canCheckout(isoDate) || isoDate === state.selEnd) {
          // Obsazený / mimosezónní den, ve který ale lze odjet
          cells.push(
            `<button type="button" class="cal-day ${cls} checkout${selectionClass(isoDate)}${todayCls}" data-date="${isoDate}" aria-label="${dateCz} — ${T.dayCheckout}">` +
            `<span class="cal-day-num">${day}</span><span class="cal-day-price">${T.checkout}</span></button>`
          );
        } else {
          const stateLabels = T.states;
          const priceCell = cls === 'past' ? '<span class="cal-day-price">–</span>' : '';
          cells.push(
            `<button type="button" class="cal-day ${cls}${todayCls}" disabled aria-label="${dateCz} — ${stateLabels[cls]}">` +
            `<span class="cal-day-num">${day}</span>${priceCell}</button>`
          );
        }
      }
      return `<div class="cal-month-block">` +
        `<div class="cal-month-label">${title}</div>` +
        `<div class="cal-grid">${cells.join('')}</div></div>`;
    }

    function renderMonths() {
      // Přepočet po změně velikosti okna (desktop zobrazí dvojici, mobil jeden)
      if (state.monthIndex > maxIndex()) state.monthIndex = maxIndex();
      prevBtn.disabled = state.monthIndex === 0;
      nextBtn.disabled = state.monthIndex >= maxIndex();
      // Vykreslíme aktuální měsíc a (pokud existuje) i následující;
      // na mobilu druhý panel skryje CSS.
      let html = buildMonthPanel(months[state.monthIndex]);
      if (state.monthIndex + 1 < months.length) {
        html += buildMonthPanel(months[state.monthIndex + 1]);
      }
      bodyEl.innerHTML = html;
    }

    function renderSummary() {
      if (!state.selStart) {
        summaryEl.hidden = true;
        return;
      }
      summaryEl.hidden = false;
      const clearBtn = `<button type="button" class="cal-summary-clear">${T.clear}</button>`;
      if (!state.selEnd) {
        summaryEl.innerHTML =
          `${T.pickDeparture(fmtCz(state.selStart))} ${clearBtn}`;
      } else {
        const nights = daysBetween(state.selStart, state.selEnd);
        const total = totalFor(state.apartmentId, state.selStart, state.selEnd);
        summaryEl.innerHTML =
          `<strong>${fmtCz(state.selStart)} – ${fmtCz(state.selEnd)}</strong> · ${nightsCz(nights)} · ${T.eur(total)} ${clearBtn}`;
      }
    }

    function updateForm() {
      if (state.selStart && state.selEnd) {
        const nights = daysBetween(state.selStart, state.selEnd);
        const total = totalFor(state.apartmentId, state.selStart, state.selEnd);
        resSummary.textContent =
          `${T.apt(apartment(state.apartmentId).label)} · ${fmtCz(state.selStart)} – ${fmtCz(state.selEnd)} · ${nightsCz(nights)} · ${T.eur(total)}`;
        form.hidden = false;
        successEl.hidden = true;
        formWrap.hidden = false;
        mountTurnstile();
      } else {
        formWrap.hidden = true;
      }
    }

    function update() {
      renderMonths();
      renderSummary();
      updateForm();
    }

    let msgTimer = null;
    function flashMsg(text) {
      msgEl.textContent = text;
      msgEl.hidden = false;
      clearTimeout(msgTimer);
      msgTimer = setTimeout(() => { msgEl.hidden = true; }, 5000);
    }

    function clearSelection() {
      state.selStart = null;
      state.selEnd = null;
      update();
    }

    async function reloadStays() {
      try {
        const stays = await loadStays(state.apartmentId);
        const set = new Set();
        for (const s of stays) for (let d = s.arrival; d < s.departure; d = addDays(d, 1)) set.add(d);
        state.booked = set;
      } catch (e) {
        flashMsg(T.loadFail);
      }
    }

    // --- Turnstile ---

    async function mountTurnstile() {
      if (!cfg.turnstileSiteKey || state.turnstileId !== null) return;
      state.turnstileId = 'pending';
      try {
        const ts = await loadTurnstile();
        state.turnstileId = ts.render(el('.res-turnstile'), {
          sitekey: cfg.turnstileSiteKey,
          language: LANG,
          callback: token => { state.turnstileToken = token; },
          'expired-callback': () => { state.turnstileToken = ''; },
        });
      } catch (e) {
        state.turnstileId = null;
      }
    }

    // --- Výběr rozsahu ---

    bodyEl.addEventListener('click', e => {
      const btn = e.target.closest('.cal-day[data-date]');
      if (!btn || btn.disabled) return;
      const d = btn.dataset.date;
      const available = classify(d) === 'available';

      if (!state.selStart || state.selEnd) {
        if (!available) return;
        state.selStart = d;
        state.selEnd = null;
      } else if (d === state.selStart) {
        state.selStart = null;
      } else if (d < state.selStart) {
        if (available) state.selStart = d;
      } else if (nightsFree(state.selStart, d)) {
        state.selEnd = d;
      } else if (available) {
        state.selStart = d;
        state.selEnd = null;
        flashMsg(T.rangeTaken);
      }
      update();
    });

    // Náhled rozsahu při najetí myší (jen přepínání tříd, bez překreslení)
    function clearPreview() {
      bodyEl.querySelectorAll('.preview').forEach(c => c.classList.remove('preview'));
    }

    bodyEl.addEventListener('mouseover', e => {
      clearPreview();
      if (!state.selStart || state.selEnd) return;
      const btn = e.target.closest('.cal-day[data-date]');
      if (!btn || btn.disabled) return;
      const d = btn.dataset.date;
      if (d <= state.selStart || !nightsFree(state.selStart, d)) return;
      bodyEl.querySelectorAll('.cal-day[data-date]').forEach(c => {
        const cd = c.dataset.date;
        if (cd > state.selStart && cd <= d) c.classList.add('preview');
      });
    });
    bodyEl.addEventListener('mouseleave', clearPreview);

    summaryEl.addEventListener('click', e => {
      if (e.target.closest('.cal-summary-clear')) clearSelection();
    });

    // --- Navigace a výběr apartmánu ---

    prevBtn.addEventListener('click', () => {
      state.monthIndex = Math.max(0, state.monthIndex - 1);
      renderMonths();
    });
    nextBtn.addEventListener('click', () => {
      state.monthIndex = Math.min(maxIndex(), state.monthIndex + 1);
      renderMonths();
    });

    // Po překročení zlomu (desktop ↔ mobil) překreslit a doladit rozsah
    twoUp.addEventListener('change', renderMonths);

    if (selectEl) {
      selectEl.addEventListener('change', async () => {
        state.apartmentId = selectEl.value;
        state.selStart = null;
        state.selEnd = null;
        await reloadStays();
        update();
      });
    }

    // --- Formulář ---

    const VALIDATORS = {
      name: v => v.trim().length > 0,
      email: v => /^\S+@\S+\.\S+$/.test(v.trim()),
      phone: v => /^(\+|00)[1-9]\d{8,14}$/.test(v.replace(/\(0\)/g, '').replace(/[\s()./-]/g, '')),
    };

    function showError(text) {
      errorEl.textContent = text;
      errorEl.hidden = !text;
    }

    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (state.sending) return;
      showError('');
      let firstInvalid = null;
      for (const [name, isValid] of Object.entries(VALIDATORS)) {
        const input = form.elements[name];
        const ok = isValid(input.value);
        input.closest('.res-field').classList.toggle('invalid', !ok);
        if (!ok && !firstInvalid) firstInvalid = input;
      }
      const consent = form.elements.consent;
      const consentOk = consent.checked;
      consent.closest('.res-consent').classList.toggle('invalid', !consentOk);
      if (!consentOk && !firstInvalid) firstInvalid = consent;
      if (firstInvalid) {
        firstInvalid.focus();
        return;
      }
      if (cfg.turnstileSiteKey && !state.turnstileToken) {
        showError(T.waitCaptcha);
        return;
      }

      const payload = {
        apartmentId: state.apartmentId,
        from: state.selStart,
        to: state.selEnd,
        name: form.elements.name.value.trim(),
        email: form.elements.email.value.trim(),
        phone: form.elements.phone.value.trim(),
        message: form.elements.message.value.trim(),
        consent: form.elements.consent.checked,
        website: form.elements.website.value,
        turnstileToken: state.turnstileToken,
        lang: LANG,
      };

      state.sending = true;
      submitBtn.disabled = true;
      submitBtn.textContent = T.sending;
      let res;
      try {
        res = await submitReservation(payload);
      } catch (err) {
        res = { ok: false, error: T.netFail, code: 'net' };
      }
      state.sending = false;
      submitBtn.disabled = false;
      submitBtn.textContent = T.submit;
      if (window.turnstile && state.turnstileId && state.turnstileId !== 'pending') {
        window.turnstile.reset(state.turnstileId);
        state.turnstileToken = '';
      }

      if (res.ok) {
        el('.res-success-dates').textContent = resSummary.textContent;
        form.hidden = true;
        successEl.hidden = false;
        await reloadStays();
        renderMonths();
      } else {
        showError(res.code === 'net' ? res.error : errorText(res));
        if (res.status === 409) {
          // Termín mezitím někdo obsadil — obnovit kalendář
          await reloadStays();
          state.selStart = null;
          state.selEnd = null;
          renderMonths();
          renderSummary();
        }
      }
    });

    // Chybové zvýraznění zmizí, jakmile uživatel pole opraví
    form.addEventListener('input', e => {
      const field = e.target.closest('.res-field, .res-consent');
      if (field) field.classList.remove('invalid');
    });

    el('.res-reset').addEventListener('click', () => {
      form.reset();
      showError('');
      state.selStart = null;
      state.selEnd = null;
      update();
    });

    // --- Start ---

    reloadStays().then(update);
  }

  // Auto-inicializace všech kalendářů na stránce
  const mounts = document.querySelectorAll('[data-calendar]');
  if (mounts.length) {
    loadConfig().then(cfg => {
      mounts.forEach(elm => {
        initCalendar(elm, {
          apartmentId: elm.dataset.apartment || 'a1',
          showSelect: elm.dataset.showSelect !== 'false',
        }, cfg);
      });
    }).catch(() => {
      mounts.forEach(elm => {
        elm.innerHTML = `<p class="cal-msg">${T.calFail}</p>`;
      });
    });
  }
})();
