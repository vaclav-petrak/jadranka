/* Back-office — vanilla JS, talks to /api/admin/*.
   Views: #prehled (board + to-resolve), #rezervace, #hoste, #cenik, #fotky, #nastaveni, #emaily.
   #r=ID opens a reservation's detail panel (used by links in host emails). */
(function () {
  'use strict';

  // ---- Helpers -------------------------------------------------------------

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const view = $('#view');

  // Dev only: ?today=YYYY-MM-DD pretends a different day (the API honours it in dev mode).
  const TODAY_OVERRIDE = new URLSearchParams(location.search).get('today');

  async function api(path, opts = {}) {
    let url = '/api/admin' + path;
    if (TODAY_OVERRIDE && (!opts.method || opts.method === 'GET')) {
      url += (url.includes('?') ? '&' : '?') + 'today=' + TODAY_OVERRIDE;
    }
    const init = { ...opts, headers: { ...(opts.headers || {}) } };
    if (opts.body && !(opts.body instanceof FormData)) {
      init.body = JSON.stringify(opts.body);
      init.headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Chyba ${res.status}`);
    return data;
  }

  const pad = n => String(n).padStart(2, '0');
  const parse = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const iso = date => date.toISOString().slice(0, 10);
  const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  const fmt = s => { if (!s) return '—'; const [y, m, d] = s.split('-').map(Number); return `${d}. ${m}. ${y}`; };
  const fmtShort = s => { const [, m, d] = s.split('-').map(Number); return `${d}. ${m}.`; };
  const fmtTime = ts => ts ? new Date(ts).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const eur = n => `${Number(n || 0).toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} €`;
  const czk = n => `${Math.round(n || 0).toLocaleString('cs-CZ')} Kč`;
  // "1 € = 24,47 Kč (ze dne 23. 12. 2026)"
  const rateText = ({ rate, date }) => `1 € = ${Number(rate).toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} Kč${date ? ` (ze dne ${fmt(date)})` : ''}`;
  const nights = n => `${n} ${n === 1 ? 'noc' : n >= 2 && n <= 4 ? 'noci' : 'nocí'}`;
  const DOW = ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'];

  const STATUS = {
    pending: 'Čeká na potvrzení',
    approved: 'Čeká na zálohu',
    deposit_paid: 'Záloha zaplacena',
    completed: 'Proběhlo',
    denied: 'Zamítnuto',
    cancelled: 'Zrušeno',
    blocked: 'Blokováno',
  };
  const langBadge = r => (r.lang === 'en' ? '<span class="badge lang" title="Host komunikuje anglicky — e-maily mu chodí anglicky">EN</span>' : '');
  const badge = r => r.overdue
    ? `<span class="badge overdue">Záloha po splatnosti</span>`
    : `<span class="badge ${r.status}">${STATUS[r.status]}</span>`;

  let toastTimer;
  function toast(text, isError = false) {
    const t = $('#toast');
    t.textContent = text;
    t.classList.toggle('error', isError);
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, isError ? 6000 : 3000);
  }

  // Shared lookup data
  const store = { apartments: [], aptLabel: id => (store.apartments.find(a => a.id === id) || {}).label || id };

  // ---- Modal ---------------------------------------------------------------

  const modal = $('#modal');
  const modalBody = $('#modal-body');
  function openModal(html, { wide = false } = {}) {
    modalBody.innerHTML = html;
    modalBody.classList.toggle('wide', wide);
    modal.hidden = false;
    const first = modalBody.querySelector('input, textarea, select, button');
    if (first) first.focus();
    return modalBody;
  }
  function closeModal() { modal.hidden = true; modalBody.innerHTML = ''; }
  modal.addEventListener('click', e => {
    if (e.target === modal || e.target.closest('[data-close-modal]')) closeModal();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!modal.hidden) closeModal();
    else if (!drawer.hidden) closeDrawer();
  });

  /** In-page confirmation with an optional message box (no browser dialogs). */
  function ask({ title, text = '', confirm = 'Potvrdit', danger = false, message = null, notify = null, extra = '' }) {
    return new Promise(resolve => {
      const body = openModal(`
        <h3>${esc(title)}</h3>
        ${text ? `<p>${text}</p>` : ''}
        ${extra}
        ${message !== null ? `<label class="field">Zpráva pro hosta (nepovinné)
          <textarea name="message" placeholder="${esc(message)}"></textarea></label>` : ''}
        ${notify !== null ? `<label class="check" style="margin-top:.6rem"><input type="checkbox" name="notify" ${notify ? 'checked' : ''}> Poslat hostovi e-mail</label>` : ''}
        <div class="actions">
          <button type="button" class="btn btn-outline" data-close-modal>Zpět</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : ''}" data-ok>${esc(confirm)}</button>
        </div>`);
      body.querySelector('[data-ok]').addEventListener('click', () => {
        const out = {
          message: body.querySelector('[name="message"]')?.value.trim() || '',
          notify: body.querySelector('[name="notify"]') ? body.querySelector('[name="notify"]').checked : true,
        };
        $$('input, select, textarea', body).forEach(i => { if (i.name && !(i.name in out)) out[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
        closeModal();
        resolve(out);
      });
      body.querySelector('[data-close-modal]').addEventListener('click', () => resolve(null));
    });
  }

  // ---- Router --------------------------------------------------------------

  const VIEWS = { prehled: renderBoardView, rezervace: renderList, hoste: renderGuests, cenik: renderPricing, fotky: renderPhotos, nastaveni: renderSettings, emaily: renderEmails };
  let currentTab = null;

  function route() {
    const hash = location.hash.slice(1);
    const m = hash.match(/(?:^|&)r=(\d+)/);
    const tab = (hash.split('&')[0] || 'prehled').replace(/^r=\d+$/, '') || 'prehled';
    const name = VIEWS[tab] ? tab : 'prehled';
    if (name !== currentTab) {
      currentTab = name;
      $$('.tabs a').forEach(a => a.classList.toggle('active', a.dataset.tab === name));
      VIEWS[name]();
    }
    if (m) openDrawer(Number(m[1]));
  }
  window.addEventListener('hashchange', route);

  /** Re-render the current tab and refresh the pending counter. */
  function refresh() {
    if (currentTab) VIEWS[currentTab]();
    updatePendingCount();
  }

  async function updatePendingCount() {
    try {
      const todo = await api('/todo');
      const n = todo.pending.length + todo.overdue.length;
      const tab = $('.tabs a[data-tab="prehled"]');
      tab.innerHTML = 'Přehled' + (n ? `<span class="count">${n}</span>` : '');
    } catch (e) { /* ignore */ }
  }

  // ---- Board view ----------------------------------------------------------

  let boardYear = null;
  let selection = null;   // { apt, from, to } (inclusive nights) while picking empty cells

  async function renderBoardView() {
    view.innerHTML = `<div class="loading">Načítám…</div>`;
    let todo, board;
    try {
      [todo, board] = await Promise.all([api('/todo'), api('/board' + (boardYear ? `?year=${boardYear}` : ''))]);
    } catch (e) {
      view.innerHTML = `<div class="card empty">${esc(e.message)}</div>`;
      return;
    }
    store.apartments = board.apartments;
    boardYear = board.year;
    selection = null;

    const todoItem = (r, meta) => `<button type="button" class="todo-item" data-open="${r.id}">
      <strong>${esc(r.name || 'Bez jména')} · ${esc(store.aptLabel(r.apartment_id))} ${langBadge(r)}</strong>
      <span class="meta">${fmt(r.arrival)} – ${fmt(r.departure)} · ${nights(r.nights)} · ${eur(r.total_eur)}</span>
      <span class="meta">${meta}</span></button>`;

    const pendingHtml = todo.pending.map(r => todoItem(r, r.pending_hours >= 24
      ? `<span class="late">čeká ${r.pending_hours} h — slíbili jsme odpověď do 24 h</span>`
      : `čeká ${r.pending_hours} h`)).join('') || '<p class="todo-none">Žádné nové poptávky.</p>';
    const overdueHtml = todo.overdue.map(r => todoItem(r, `<span class="late">záloha ${eur(r.deposit_eur)} splatná ${fmt(r.deposit_due)}</span>`)).join('')
      || '<p class="todo-none">Všechny zálohy jsou v pořádku.</p>';
    const arrivalsHtml = todo.arrivals.map(r => todoItem(r, `${badge(r)}`)).join('')
      || '<p class="todo-none">V příštích 7 dnech nikdo nepřijíždí.</p>';

    view.innerHTML = `
      <section class="todo">
        <div class="card"><h3>Nové poptávky <span class="n">${todo.pending.length}</span></h3>${pendingHtml}</div>
        <div class="card"><h3>Zálohy po splatnosti <span class="n">${todo.overdue.length}</span></h3>${overdueHtml}</div>
        <div class="card"><h3>Příjezdy do 7 dnů <span class="n">${todo.arrivals.length}</span></h3>${arrivalsHtml}</div>
      </section>
      <div class="section-head">
        <h2>Obsazenost ${board.year}</h2>
        <select id="board-year" aria-label="Sezóna">${board.years.map(y => `<option ${y === board.year ? 'selected' : ''}>${y}</option>`).join('')}</select>
        <span class="spacer"></span>
        <button type="button" class="btn btn-outline btn-sm" id="jump-today">Dnes</button>
        <button type="button" class="btn btn-sm" id="new-res">+ Nová rezervace / blokace</button>
      </div>
      ${board.priced ? '' : `<div class="panel warn" style="margin-top:0">Pro rok ${board.year} zatím není ceník, takže si hosté přes web nemohou rezervovat.
        Rezervace stálých hostů sem ale zadat můžete (cenu vyplníte ručně), případně vytvořte sezónu v <a href="#cenik">Ceníku</a>.</div>`}
      <div class="board-wrap" id="board-wrap">${boardHtml(board)}</div>
      <div class="legend">
        <span><i class="free"></i>Volno</span>
        <span><i class="pending"></i>Čeká na potvrzení</span>
        <span><i class="approved"></i>Potvrzeno, čeká na zálohu</span>
        <span><i class="overdue"></i>Záloha po splatnosti</span>
        <span><i class="deposit_paid"></i>Záloha zaplacena (% = nevratná část zálohy dnes)</span>
        <span><i class="blocked"></i>Blokováno</span>
      </div>
      <p class="muted small">Klikněte na volný den a pak na poslední noc pobytu ve stejném sloupci — otevře se formulář pro novou rezervaci nebo blokaci.</p>`;

    $$('[data-open]', view).forEach(b => b.addEventListener('click', () => openDrawer(Number(b.dataset.open))));
    $('#board-year').addEventListener('change', e => { boardYear = Number(e.target.value); renderBoardView(); });
    $('#new-res').addEventListener('click', () => newReservationDialog({}));
    $('#jump-today').addEventListener('click', () => scrollToDay(board.today, true));
    bindBoard(board);
    scrollToDay(board.today < board.from ? board.from : board.today, false);
  }

  function boardHtml(board) {
    const apts = board.apartments;
    const days = [];
    for (let d = board.from; d < board.to; d = addDays(d, 1)) days.push(d);
    // Rows: 1 = header, then one row per day. A new month is marked by a bold line only.
    const rowOf = {};
    let row = 2;
    const parts = [`<div class="hd corner" style="grid-row:1;grid-column:1">Den</div>`];
    apts.forEach((a, i) => parts.push(`<div class="hd" style="grid-row:1;grid-column:${i + 2}">${esc(a.label)}</div>`));
    for (const d of days) {
      const dt = parse(d);
      rowOf[d] = row;
      const dow = dt.getUTCDay();
      const cls = [(dow === 0 || dow === 6) ? 'we' : '', d === board.today ? 'today' : '', d < board.today ? 'past' : '',
        dt.getUTCDate() === 1 ? 'mstart' : ''].join(' ');
      parts.push(`<div class="date ${cls}" style="grid-row:${row}" data-day="${d}" title="${fmt(d)}"><span class="dow">${DOW[dow]}</span>${fmtShort(d)}</div>`);
      apts.forEach((a, i) => parts.push(`<div class="cell ${cls}" style="grid-row:${row};grid-column:${i + 2}" data-apt="${a.id}" data-day="${d}"></div>`));
      row++;
    }
    // Bars span the nights [arrival, departure); the departure day stays free for the next guest.
    for (const r of board.reservations) {
      const col = apts.findIndex(a => a.id === r.apartment_id) + 2;
      if (col < 2) continue;
      const first = r.arrival < board.from ? board.from : r.arrival;
      const lastNight = addDays(r.departure, -1) >= board.to ? addDays(board.to, -1) : addDays(r.departure, -1);
      const startRow = rowOf[first];
      const endRow = rowOf[lastNight] + 1;
      if (!startRow || !endRow) continue;
      const cls = r.overdue ? `${r.status} overdue` : r.status;
      let sub;
      if (r.status === 'blocked') sub = esc(r.host_note || 'Blokace');
      else if (r.overdue) sub = 'záloha po splatnosti';
      else if (r.status === 'pending') sub = 'čeká na potvrzení';
      else if (r.status === 'approved') sub = `záloha do ${fmtShort(r.deposit_due)}`;
      else if (r.storno) sub = `nevratné ${Math.round(r.storno.share * 100)} %${r.storno.next ? ` · od ${fmtShort(r.storno.next.date)} ${Math.round(r.storno.next.share * 100)} %` : ''}`;
      else sub = STATUS[r.status];
      const title = `${r.name || STATUS[r.status]} · ${fmt(r.arrival)} – ${fmt(r.departure)} (${nights(r.nights)})`;
      parts.push(`<button type="button" class="bar ${cls}" style="grid-row:${startRow} / ${endRow};grid-column:${col}" data-open="${r.id}" title="${esc(title)}">
        <span class="bar-name">${esc(r.status === 'blocked' ? 'Blokováno' : r.name || '—')}</span>
        <span class="bar-sub">${sub}</span>
        ${r.nights >= 3 ? `<span class="bar-sub">${fmtShort(r.arrival)} – ${fmtShort(r.departure)} · ${nights(r.nights)}</span>` : ''}
      </button>`);
    }
    return `<div class="board" style="--apts:${apts.length}">${parts.join('')}</div>`;
  }

  function scrollToDay(day, smooth) {
    const wrap = $('#board-wrap');
    const el = wrap && wrap.querySelector(`.date[data-day="${day}"]`);
    if (!el) return;
    // 118 = the 40px header + three whole 26px rows, so no day is cut off at the top.
    wrap.scrollTo({ top: Math.max(0, el.offsetTop - 118), behavior: smooth ? 'smooth' : 'auto' });
  }

  function bindBoard(board) {
    const wrap = $('#board-wrap');
    wrap.addEventListener('click', e => {
      const bar = e.target.closest('.bar');
      if (bar) { openDrawer(Number(bar.dataset.open)); return; }
      const cell = e.target.closest('.cell');
      if (!cell) return;
      const { apt, day } = cell.dataset;
      if (!selection || selection.apt !== apt || selection.to) {
        selection = { apt, from: day, to: null };
      } else {
        const [from, to] = day < selection.from ? [day, selection.from] : [selection.from, day];
        selection = { apt, from, to };
      }
      paintSelection();
      if (selection.to) {
        const s = selection;
        newReservationDialog({ apartment_id: s.apt, arrival: s.from, departure: addDays(s.to, 1) });
      }
    });
    wrap.addEventListener('mouseover', e => {
      if (!selection || selection.to) return;
      const cell = e.target.closest('.cell');
      if (!cell || cell.dataset.apt !== selection.apt) return;
      paintSelection(cell.dataset.day);
    });
  }

  function paintSelection(hoverDay) {
    $$('#board-wrap .cell.sel').forEach(c => c.classList.remove('sel'));
    let hint = $('#sel-hint');
    if (!selection) { if (hint) hint.remove(); return; }
    const end = selection.to || hoverDay || selection.from;
    const [a, b] = end < selection.from ? [end, selection.from] : [selection.from, end];
    $$(`#board-wrap .cell[data-apt="${selection.apt}"]`).forEach(c => {
      if (c.dataset.day >= a && c.dataset.day <= b) c.classList.add('sel');
    });
    if (!selection.to) {
      if (!hint) {
        hint = document.createElement('div');
        hint.id = 'sel-hint';
        hint.className = 'sel-hint';
        $('#board-wrap').appendChild(hint);
      }
      hint.innerHTML = `<span><strong>${esc(store.aptLabel(selection.apt))}</strong> · první noc ${fmt(selection.from)} — klikněte na poslední noc pobytu</span>
        <button type="button" class="btn btn-sm btn-outline" id="sel-one">Jen 1 noc</button>
        <button type="button" class="btn-link" style="color:#fff" id="sel-cancel">Zrušit</button>`;
      $('#sel-cancel').onclick = e => { e.stopPropagation(); selection = null; paintSelection(); };
      $('#sel-one').onclick = e => {
        e.stopPropagation();
        const s = selection;
        selection = { ...s, to: s.from };
        paintSelection();
        newReservationDialog({ apartment_id: s.apt, arrival: s.from, departure: addDays(s.from, 1) });
      };
    } else if (hint) hint.remove();
  }

  function newReservationDialog(pre) {
    const aptOptions = store.apartments.map(a => `<option value="${a.id}" ${a.id === pre.apartment_id ? 'selected' : ''}>${esc(a.label)}</option>`).join('');
    const body = openModal(`
      <h3>Nová rezervace nebo blokace</h3>
      <form id="new-form" class="grid-form">
        <label class="field full">Typ
          <select name="kind">
            <option value="manual">Rezervace (telefon, e-mail, stálý host…)</option>
            <option value="block">Blokace termínu (vlastní pobyt, údržba…)</option>
          </select></label>
        <label class="field">Apartmán<select name="apartment_id">${aptOptions}</select></label>
        <label class="field">Příjezd<input type="date" name="arrival" value="${pre.arrival || ''}" required></label>
        <label class="field">Odjezd<input type="date" name="departure" value="${pre.departure || ''}" required></label>
        <div class="full guest-fields grid-form">
          <label class="field">Jméno<input name="name" autocomplete="off"></label>
          <label class="field">E-mail<input type="email" name="email" autocomplete="off"></label>
          <label class="field">Telefon<input name="phone" autocomplete="off" placeholder="+420 777 123 456"></label>
          <label class="field">Jazyk e-mailů<select name="lang"><option value="cs">čeština</option><option value="en">angličtina</option></select></label>
          <label class="field">Cena celkem (€)<input type="number" name="total_eur" min="0" step="1" placeholder="podle ceníku"><span class="muted small" style="font-weight:400">Prázdné = podle ceníku. Pro roky bez ceníku vyplňte.</span></label>
          <label class="field">Stav
            <select name="status">
              <option value="approved">Potvrzeno, čeká na zálohu</option>
              <option value="deposit_paid">Záloha už zaplacena</option>
            </select></label>
          <label class="check full"><input type="checkbox" name="notify"> Poslat hostovi e-mail (potvrzení s platebními údaji / potvrzení přijetí zálohy)</label>
        </div>
        <label class="field full">Interní poznámka<textarea name="host_note" placeholder="${pre.kind === 'block' ? 'Např. rodina, malování' : ''}"></textarea></label>
        <p class="muted small full" id="nights-info"></p>
        <div class="form-error full" id="new-error" hidden></div>
      </form>
      <div class="actions">
        <button type="button" class="btn btn-outline" data-close-modal>Zrušit</button>
        <button type="button" class="btn" id="new-save">Uložit</button>
      </div>`);
    const form = $('#new-form', body);
    const sync = () => {
      const isBlock = form.kind.value === 'block';
      $('.guest-fields', body).hidden = isBlock;
      const a = form.arrival.value, d = form.departure.value;
      $('#nights-info', body).textContent = a && d && d > a ? `${nights(daysBetween(a, d))} (${fmt(a)} – ${fmt(d)}, den odjezdu je volný pro dalšího hosta)` : '';
    };
    form.addEventListener('input', sync);
    sync();
    $('#new-save', body).addEventListener('click', async () => {
      const f = form;
      const payload = {
        kind: f.kind.value, apartment_id: f.apartment_id.value, arrival: f.arrival.value, departure: f.departure.value,
        host_note: f.host_note.value,
      };
      if (payload.kind === 'manual') {
        Object.assign(payload, { name: f.name.value, email: f.email.value, phone: f.phone.value, status: f.status.value, notify: f.notify.checked, lang: f.lang.value });
        if (f.total_eur.value !== '') payload.total_eur = Number(f.total_eur.value);
      }
      try {
        const { reservation } = await api('/reservations', { method: 'POST', body: payload });
        closeModal();
        toast(payload.kind === 'block' ? 'Termín zablokován.' : 'Rezervace uložena.');
        selection = null;
        refresh();
        openDrawer(reservation.id);
      } catch (e) {
        const err = $('#new-error', body);
        err.textContent = e.message;
        err.hidden = false;
      }
    });
  }

  // ---- Reservation drawer --------------------------------------------------

  const drawer = $('#drawer');
  const drawerBody = $('#drawer-body');
  const scrim = $('#scrim');
  let drawerId = null;

  function closeDrawer() {
    drawer.hidden = true;
    scrim.hidden = true;
    drawerId = null;
    if (/r=\d+/.test(location.hash)) {
      history.replaceState(null, '', '#' + (currentTab || 'prehled'));
    }
  }
  scrim.addEventListener('click', closeDrawer);

  async function openDrawer(id) {
    drawerId = id;
    drawer.hidden = false;
    scrim.hidden = false;
    drawerBody.innerHTML = '<div class="loading">Načítám…</div>';
    let data;
    try {
      data = await api(`/reservations/${id}`);
      if (!store.apartments.length) store.apartments = (await api('/pricing')).apartments;
    } catch (e) {
      drawerBody.innerHTML = `<button class="close" aria-label="Zavřít">×</button><p>${esc(e.message)}</p>`;
      $('.close', drawerBody).onclick = closeDrawer;
      return;
    }
    if (drawerId !== id) return;
    renderDrawer(data);
  }

  function renderDrawer({ reservation: r, events, emails, message_subject: messageSubject }) {
    const isBlock = r.status === 'blocked';
    const remainder = r.total_eur - r.deposit_eur;
    const actionPanel = [];

    if (r.status === 'pending') {
      actionPanel.push(`<div class="panel highlight"><h3>Poptávka čeká na vaše rozhodnutí</h3>
        <p class="small">Přišla ${fmtTime(r.created_at)} (před ${r.pending_hours} h). Po potvrzení dostane host e-mail s platebními údaji.</p>
        <div class="actions"><button class="btn" data-act="approve">Potvrdit</button><button class="btn btn-danger" data-act="deny">Zamítnout</button></div></div>`);
    }
    if (r.status === 'approved') {
      actionPanel.push(`<div class="panel ${r.overdue ? 'warn' : 'highlight'}"><h3>${r.overdue ? 'Záloha je po splatnosti' : 'Čekáme na zálohu'}</h3>
        <p class="small">Záloha <strong>${eur(r.deposit_eur)}</strong> (nebo ${czk(r.deposit_czk)}), VS <strong>${esc(r.vs)}</strong>, splatnost <strong>${fmt(r.deposit_due)}</strong>${r.reminded_at ? ` · připomínka odeslána ${fmtTime(r.reminded_at)}` : ''}.</p>
        <p class="small">Kurz: <strong>${rateText(r.rate)}</strong>.</p>
        <div class="actions"><button class="btn btn-paid" data-act="paid">Záloha přišla</button>
        <button class="btn btn-outline" data-act="resend">Znovu poslat platební údaje</button>
        <button class="btn btn-danger" data-act="cancel">${r.overdue ? 'Zrušit (nezaplaceno)' : 'Zrušit rezervaci'}</button></div></div>`);
    }
    if (r.status === 'deposit_paid' && r.storno) {
      const s = r.storno;
      const keep = Math.min(s.feeEur, r.paid_currency === 'EUR' ? r.paid_amount : r.deposit_eur);
      actionPanel.push(`<div class="panel"><h3>Záloha zaplacena</h3>
        <p class="small">Přijato ${r.paid_currency === 'CZK' ? czk(r.paid_amount) : eur(r.paid_amount)} dne ${fmt(r.paid_at)}. Na místě doplatí ${eur(remainder)}.</p>
        <p class="small">Kurz: <strong>${rateText(r.rate)}</strong>.</p>
        <p class="small" style="margin-bottom:0">${s.daysBefore < 0 ? 'Pobyt už začal' : `Kdyby host zrušil dnes (${s.daysBefore === 0 ? 'v den příjezdu' : `${s.daysBefore} ${s.daysBefore === 1 ? 'den' : s.daysBefore <= 4 ? 'dny' : 'dní'} před příjezdem`})`}: nevratné <strong>${Math.round(s.share * 100)} % zálohy</strong> (${eur(s.feeEur)}), vrátit ${eur(Math.max(0, r.deposit_eur - keep))}.</p>
        <div class="storno-meter"><div style="width:${Math.round(s.share * 100)}%"></div></div>
        ${s.next ? `<p class="small muted">Od ${fmt(s.next.date)} bude nevratné ${Math.round(s.next.share * 100)} %.</p>` : ''}
        <div class="actions"><button class="btn btn-outline" data-act="resend">Znovu poslat potvrzení</button>
        <button class="btn btn-danger" data-act="cancel">Zrušit rezervaci</button></div></div>`);
    }
    if (isBlock) {
      actionPanel.push(`<div class="panel"><h3>Blokovaný termín</h3><div class="actions"><button class="btn btn-danger" data-act="unblock">Zrušit blokaci</button></div></div>`);
    }

    const timeline = [
      ...events.filter(e => e.kind !== 'email').map(e => ({ at: e.at, html: `<li class="${e.kind}"><span class="t">${fmtTime(e.at)} · ${esc(e.actor)}</span>${esc(EVENT_LABELS[e.kind] || e.kind)}${e.message ? ` — ${esc(e.message)}` : ''}</li>` })),
      ...emails.map(m => ({ at: m.created_at, html: `<li class="email ${m.error ? 'err' : ''}"><span class="t">${fmtTime(m.created_at)} · e-mail → ${esc(m.to_addr)}${m.error ? ' · NEODESLÁNO' : ''}</span><button class="btn-link" data-mail="${m.id}">${esc(m.subject)}</button>${m.error ? `<br><span class="small">${esc(m.error)}</span>` : ''}</li>` })),
    ].sort((a, b) => a.at.localeCompare(b.at)).map(x => x.html).join('');

    const aptOptions = store.apartments.map(a => `<option value="${a.id}" ${a.id === r.apartment_id ? 'selected' : ''}>${esc(a.label)}</option>`).join('');

    drawerBody.innerHTML = `
      <button class="close" aria-label="Zavřít">×</button>
      <h2>${esc(isBlock ? 'Blokace' : r.name || 'Bez jména')}</h2>
      <div class="row">${badge(r)} ${langBadge(r)} ${r.vs ? `<span class="muted small">VS ${esc(r.vs)}</span>` : ''} <span class="muted small">${r.source === 'web' ? 'z webu' : r.source === 'manual' ? 'zadáno ručně' : ''}</span></div>
      <dl class="kv">
        <dt>Apartmán</dt><dd><strong>${esc(store.aptLabel(r.apartment_id))}</strong></dd>
        <dt>Termín</dt><dd>${fmt(r.arrival)} – ${fmt(r.departure)} · ${nights(r.nights)}</dd>
        ${isBlock ? '' : `
        <dt>Cena</dt><dd>${eur(r.total_eur)} · záloha ${eur(r.deposit_eur)} (${czk(r.deposit_czk)})</dd>
        ${r.rate.locked || r.status === 'pending' ? `<dt>Kurz</dt><dd>${rateText(r.rate)}<br><span class="muted small">${r.rate.locked ? 'zafixován při potvrzení' : 'aktuální, zafixuje se při potvrzení'}</span></dd>` : ''}
        <dt>E-mail</dt><dd>${r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : '—'}</dd>
        <dt>Telefon</dt><dd>${r.phone ? `<a href="tel:${esc(r.phone.replace(/\s/g, ''))}">${esc(r.phone)}</a>` : '—'}</dd>`}
        ${r.host_note ? `<dt>Poznámka</dt><dd style="white-space:pre-wrap">${esc(r.host_note)}</dd>` : ''}
      </dl>
      ${r.message ? `<div class="small muted">Zpráva od hosta:</div><div class="guest-msg">${esc(r.message)}</div>` : ''}
      ${actionPanel.join('')}
      ${!isBlock && r.email ? `<div class="panel"><h3>Napsat hostovi</h3>
        <form id="msg-form">
          ${r.lang === 'en' ? '<p class="small" style="margin:0 0 .5rem"><strong>Host komunikuje anglicky</strong> — napište zprávu anglicky (oslovení a podpis se doplní anglicky automaticky).</p>' : ''}
          <label class="field">Předmět<input name="subject" value="${esc(messageSubject || '')}"></label>
          <label class="field" style="margin-top:.5rem">Zpráva<textarea name="text" placeholder="${r.lang === 'en' ? 'E.g. The gate code is … We look forward to seeing you!' : 'Např. Posíláme kód k bráně: … Těšíme se na vás!'}"></textarea></label>
          <div class="row" style="margin-top:.5rem"><button class="btn btn-sm">Odeslat e-mail</button>
          <span class="muted small">Půjde na ${esc(r.email)}, odpověď přijde na info@. Zpráva se uloží do historie.</span></div>
        </form></div>` : ''}
      <details class="edit"><summary>Upravit údaje</summary>
        <form id="edit-form" class="grid-form">
          <label class="field">Apartmán<select name="apartment_id">${aptOptions}</select></label>
          <label class="field">Příjezd<input type="date" name="arrival" value="${r.arrival}"></label>
          <label class="field">Odjezd<input type="date" name="departure" value="${r.departure}"></label>
          ${isBlock ? '' : `
          <label class="field">Cena celkem (€)<input type="number" name="total_eur" value="${r.total_eur}" min="0"></label>
          <label class="field">Záloha (€)<input type="number" name="deposit_eur" value="${r.deposit_eur}" min="0"></label>
          <label class="field">Splatnost zálohy<input type="date" name="deposit_due" value="${r.deposit_due || ''}"></label>
          <label class="field">Jméno<input name="name" value="${esc(r.name)}"></label>
          <label class="field">E-mail<input type="email" name="email" value="${esc(r.email)}"></label>
          <label class="field">Telefon<input name="phone" value="${esc(r.phone)}"></label>
          <label class="field">Jazyk e-mailů<select name="lang"><option value="cs" ${r.lang !== 'en' ? 'selected' : ''}>čeština</option><option value="en" ${r.lang === 'en' ? 'selected' : ''}>angličtina</option></select></label>`}
          <label class="field full">Interní poznámka<textarea name="host_note">${esc(r.host_note)}</textarea></label>
          <div class="full"><button type="submit" class="btn btn-sm">Uložit změny</button>
          <span class="muted small"> Při změně termínu se cena přepočítá podle ceníku, pokud ji nezměníte ručně.</span></div>
        </form>
      </details>
      <div class="panel"><h3>Historie</h3>
        <ul class="timeline">${timeline || '<li>Zatím nic.</li>'}</ul>
        <form id="note-form" class="row" style="margin-top:.7rem">
          <input name="text" placeholder="Přidat poznámku do historie…" style="flex:1">
          <button class="btn btn-sm btn-outline">Přidat</button>
        </form>
      </div>`;

    $('.close', drawerBody).onclick = closeDrawer;
    $$('[data-mail]', drawerBody).forEach(b => b.addEventListener('click', () => previewMail(b.dataset.mail)));
    $$('[data-act]', drawerBody).forEach(b => b.addEventListener('click', () => doAction(r, b.dataset.act)));

    $('#edit-form', drawerBody).addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      const body = { apartment_id: f.apartment_id.value, arrival: f.arrival.value, departure: f.departure.value, host_note: f.host_note.value };
      if (!isBlock) {
        Object.assign(body, { name: f.name.value, email: f.email.value, phone: f.phone.value, deposit_due: f.deposit_due.value || null, lang: f.lang.value });
        // Only send prices edited by hand, so a date change can re-price from the price list.
        if (Number(f.total_eur.value) !== r.total_eur) body.total_eur = Number(f.total_eur.value);
        if (Number(f.deposit_eur.value) !== r.deposit_eur) body.deposit_eur = Number(f.deposit_eur.value);
      }
      try {
        await api(`/reservations/${r.id}`, { method: 'PATCH', body });
        toast('Uloženo.');
        refresh();
        openDrawer(r.id);
      } catch (err) { toast(err.message, true); }
    });

    const msgForm = $('#msg-form', drawerBody);
    if (msgForm) msgForm.addEventListener('submit', async e => {
      e.preventDefault();
      const subject = msgForm.subject.value.trim();
      const text = msgForm.text.value.trim();
      if (!text) { msgForm.text.focus(); return; }
      const btn = msgForm.querySelector('button');
      btn.disabled = true;
      try {
        await api(`/reservations/${r.id}/message`, { method: 'POST', body: { subject, text } });
        toast('Zpráva odeslána.');
        openDrawer(r.id);
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
      }
    });

    $('#note-form', drawerBody).addEventListener('submit', async e => {
      e.preventDefault();
      const text = e.target.text.value.trim();
      if (!text) return;
      try {
        await api(`/reservations/${r.id}/note`, { method: 'POST', body: { text } });
        openDrawer(r.id);
      } catch (err) { toast(err.message, true); }
    });
  }

  const EVENT_LABELS = {
    created: 'Vytvořeno', approved: 'Potvrzeno', denied: 'Zamítnuto', paid: 'Záloha přijata',
    cancelled: 'Zrušeno', edited: 'Upraveno', note: 'Poznámka', reminder: 'Připomínka zálohy', message: 'Zpráva hostovi',
  };

  async function doAction(r, act) {
    let input, path, body;
    if (act === 'approve') {
      input = await ask({ title: 'Potvrdit rezervaci?', text: `${esc(r.name)}, ${fmt(r.arrival)} – ${fmt(r.departure)}. Host dostane e-mail s platebními údaji (záloha ${eur(r.deposit_eur)})${r.lang === 'en' ? ' — <strong>anglicky</strong>, zprávu pište anglicky' : ''}.`, confirm: 'Potvrdit', message: r.lang === 'en' ? 'E.g. We look forward to welcoming you!' : 'Např. Těšíme se na vás!', notify: true });
      path = 'approve';
    } else if (act === 'deny') {
      input = await ask({ title: 'Zamítnout poptávku?', text: `Termín se znovu uvolní.${r.lang === 'en' ? ' Host dostane e-mail <strong>anglicky</strong>, zprávu pište anglicky.' : ''}`, confirm: 'Zamítnout', danger: true, message: 'Např. V tomto termínu je bohužel obsazeno, ale od 18. 7. máme volno.', notify: true });
      path = 'deny';
    } else if (act === 'cancel' || act === 'unblock') {
      const s = r.storno;
      const text = act === 'unblock' ? 'Termín se znovu uvolní.'
        : s ? `Podle storno podmínek propadá ${eur(s.feeEur)} (${Math.round(s.share * 100)} % zálohy). Vrácení peněz proveďte ručně.`
        : 'Termín se znovu uvolní.';
      input = await ask({ title: act === 'unblock' ? 'Zrušit blokaci?' : 'Zrušit rezervaci?', text, confirm: act === 'unblock' ? 'Zrušit blokaci' : 'Zrušit rezervaci', danger: true,
        message: act === 'unblock' ? null : (s ? `Např. Rezervaci jsme zrušili. Vrátíme vám ${eur(Math.max(0, r.deposit_eur - s.feeEur))}.` : 'Např. Záloha nedorazila, proto jsme rezervaci zrušili.'),
        notify: act === 'unblock' ? null : !!r.email });
      if (input && act === 'unblock') input.notify = false;
      path = 'cancel';
    } else if (act === 'paid') {
      input = await ask({
        title: 'Záloha přišla', confirm: 'Uložit', notify: true,
        extra: `<div class="grid-form">
          <label class="field">Měna<select name="currency"><option value="EUR">EUR</option><option value="CZK">CZK</option></select></label>
          <label class="field">Částka<input type="number" name="amount" step="0.01" value="${r.deposit_eur}"></label>
          <label class="field">Datum<input type="date" name="date" value="${iso(new Date())}"></label></div>
          <p class="muted small">Očekáváno ${eur(r.deposit_eur)} nebo ${czk(r.deposit_czk)}, kurz ${rateText(r.rate)}. Host dostane potvrzení o přijetí zálohy.</p>`,
      });
      if (input) body = { amount: Number(input.amount), currency: input.currency, date: input.date, notify: input.notify };
      path = 'paid';
    } else if (act === 'resend') {
      try {
        const res = await api(`/reservations/${r.id}/resend`, { method: 'POST', body: {} });
        toast(res.ok ? 'E-mail odeslán.' : `Nepodařilo se: ${res.error}`, !res.ok);
        openDrawer(r.id);
      } catch (e) { toast(e.message, true); }
      return;
    }
    if (!input) return;
    try {
      await api(`/reservations/${r.id}/${path}`, { method: 'POST', body: body || { message: input.message, notify: input.notify } });
      toast('Hotovo.');
      refresh();
      openDrawer(r.id);
    } catch (e) { toast(e.message, true); }
  }

  // Wire currency switch in the "paid" dialog: switching to CZK pre-fills the CZK amount.
  modal.addEventListener('change', e => {
    if (e.target.name !== 'currency' || drawerId === null) return;
    const amount = modalBody.querySelector('[name="amount"]');
    api(`/reservations/${drawerId}`).then(({ reservation: r }) => {
      amount.value = e.target.value === 'CZK' ? r.deposit_czk : r.deposit_eur;
    });
  });

  async function previewMail(id) {
    try {
      const m = await api(`/outbox/${id}`);
      const body = openModal(`<h3>${esc(m.subject)}</h3>
        <p class="muted small">Komu: ${esc(m.to_addr)} · ${fmtTime(m.created_at)}${m.error ? ` · <span style="color:var(--st-overdue)">${esc(m.error)}</span>` : ''}</p>
        <iframe sandbox title="Náhled e-mailu"></iframe>
        <div class="actions"><button class="btn" data-close-modal>Zavřít</button></div>`, { wide: true });
      $('iframe', body).srcdoc = m.html;
    } catch (e) { toast(e.message, true); }
  }

  // ---- Reservations list ---------------------------------------------------

  let listFilter = { status: '', q: '' };
  async function renderList() {
    view.innerHTML = `
      <div class="section-head"><h2>Rezervace</h2><span class="spacer"></span>
        <select id="f-status" aria-label="Stav"><option value="">Všechny stavy</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${listFilter.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <input id="f-q" type="search" placeholder="Hledat jméno, e-mail, VS…" value="${esc(listFilter.q)}">
      </div>
      <div id="list-body" class="loading">Načítám…</div>`;
    const load = async () => {
      const qs = new URLSearchParams(listFilter).toString();
      const [{ reservations }, pricing] = await Promise.all([api('/reservations?' + qs), store.apartments.length ? null : api('/pricing')]);
      if (pricing) store.apartments = pricing.apartments;
      const el = $('#list-body');
      el.className = 'table-scroll';
      el.innerHTML = reservations.length ? `<table class="list"><thead><tr>
          <th>VS</th><th>Host</th><th>Apartmán</th><th>Termín</th><th>Stav</th><th class="num">Cena</th><th>Vytvořeno</th></tr></thead><tbody>
          ${reservations.map(r => `<tr data-open="${r.id}">
            <td>${esc(r.vs)}</td><td><strong>${esc(r.status === 'blocked' ? 'Blokace' : r.name)}</strong> ${langBadge(r)}<br><span class="muted small">${esc(r.email)}</span></td>
            <td>${esc(store.aptLabel(r.apartment_id))}</td><td>${fmt(r.arrival)} – ${fmt(r.departure)}<br><span class="muted small">${nights(r.nights)}</span></td>
            <td>${badge(r)}</td><td class="num">${r.status === 'blocked' ? '' : eur(r.total_eur)}</td><td class="small muted">${fmtTime(r.created_at)}</td></tr>`).join('')}
        </tbody></table>` : '<div class="card empty">Nic nenalezeno.</div>';
      $$('[data-open]', el).forEach(tr => tr.addEventListener('click', () => openDrawer(Number(tr.dataset.open))));
    };
    $('#f-status').addEventListener('change', e => { listFilter.status = e.target.value; load(); });
    let t;
    $('#f-q').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { listFilter.q = e.target.value; load(); }, 250); });
    load().catch(e => { $('#list-body').innerHTML = `<div class="card empty">${esc(e.message)}</div>`; });
  }

  // ---- Guests ----------------------------------------------------------------

  const countryNames = new Intl.DisplayNames(['cs'], { type: 'region' });
  const GUEST_FILTERS = {
    all: ['Všichni', () => true],
    next: ['Přijedou', g => g.stays.some(s => !s.past)],
    past: ['Už u nás byli', g => g.past_count > 0],
    back: ['Vracejí se', g => g.stays.length > 1],
  };
  let guestFilter = { kind: 'all', q: '' };

  async function renderGuests() {
    view.innerHTML = '<div class="loading">Načítám…</div>';
    let guests, countries;
    try {
      const [data, pricing] = await Promise.all([api('/guests'), store.apartments.length ? null : api('/pricing')]);
      ({ guests, countries } = data);
      if (pricing) store.apartments = pricing.apartments;
    } catch (e) { view.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
    if (currentTab !== 'hoste') return;

    view.innerHTML = `
      <div class="section-head"><h2>Hosté</h2><span class="muted small" id="g-count"></span></div>
      <div class="row" style="margin-bottom:1rem">
        <input id="g-q" type="search" placeholder="Hledat jméno, e-mail, telefon, poznámku…" aria-label="Hledat hosta" style="flex:1;min-width:200px;max-width:340px" value="${esc(guestFilter.q)}">
        ${Object.entries(GUEST_FILTERS).map(([k, [label]]) => `<button type="button" class="btn btn-outline btn-sm toggle" data-kind="${k}">${label}</button>`).join('')}
      </div>
      <div id="g-body" class="table-scroll"></div>`;

    const stay = s => s ? `${fmt(s.arrival)} – ${fmt(s.departure)}<br><span class="muted small">${esc(store.aptLabel(s.apartment_id))}</span>` : '—';
    const draw = () => {
      const q = guestFilter.q.trim().toLowerCase();
      const digits = /^[\d\s+]+$/.test(q) ? q.replace(/\s/g, '') : '';
      const rows = guests.filter(g => GUEST_FILTERS[guestFilter.kind][1](g)
        && (`${g.name} ${g.email} ${g.phone} ${g.note} ${g.nationality ? countryNames.of(g.nationality) : ''}`.toLowerCase().includes(q)
          || (digits && g.phone.replace(/\s/g, '').includes(digits))));
      $$('[data-kind]', view).forEach(b => b.setAttribute('aria-pressed', b.dataset.kind === guestFilter.kind));
      $('#g-count').textContent = `Zobrazeno: ${rows.length} z ${guests.length}`;
      $('#g-body').innerHTML = rows.length ? `<table class="list"><thead><tr>
          <th>Host</th><th>Národnost</th><th>Kontakt</th><th class="num">Proběhlé pobyty</th><th>Naposledy</th><th>Příště</th><th class="num">Celkem</th></tr></thead><tbody>
        ${rows.map(g => `<tr data-guest="${guests.indexOf(g)}">
          <td><button type="button" class="btn-link">${esc(g.name || 'Bez jména')}</button> ${langBadge(g)}${g.note ? `<br><span class="muted small">${esc(g.note.length > 60 ? g.note.slice(0, 60) + '…' : g.note)}</span>` : ''}</td>
          <td>${g.nationality ? `<span title="${esc(countryNames.of(g.nationality))}${g.nationality_set ? '' : ' — odhad podle předvolby'}">${g.nationality}${g.nationality_set ? '' : ' <span class="muted small">odhad</span>'}</span>` : '—'}</td>
          <td>${g.email ? `<a href="mailto:${esc(g.email)}">${esc(g.email)}</a><br>` : ''}${esc(g.phone) || (g.email ? '' : '—')}</td>
          <td class="num">${g.past_count}</td>
          <td>${stay(g.stays.filter(s => s.past).pop())}</td>
          <td>${stay(g.stays.find(s => !s.past))}</td>
          <td class="num">${eur(g.past_total_eur)}</td></tr>`).join('')}
        </tbody></table>` : '<div class="card empty">Nikdo neodpovídá hledání.</div>';
    };
    draw();
    $('#g-q').addEventListener('input', e => { guestFilter.q = e.target.value; draw(); });
    $$('[data-kind]', view).forEach(b => b.addEventListener('click', () => { guestFilter.kind = b.dataset.kind; draw(); }));
    $('#g-body').addEventListener('click', e => {
      const tr = e.target.closest('[data-guest]');
      if (tr && !e.target.closest('a')) openGuest(guests[Number(tr.dataset.guest)], countries);
    });
  }

  function openGuest(g, countries) {
    drawerId = null;
    drawer.hidden = false;
    scrim.hidden = false;
    const options = countries.map(code => [code, countryNames.of(code)]).sort((a, b) => a[1].localeCompare(b[1], 'cs'));
    drawerBody.innerHTML = `
      <button class="close" aria-label="Zavřít">×</button>
      <h2>${esc(g.name || 'Bez jména')}</h2>
      <div class="row">${langBadge(g)}</div>
      <dl class="kv">
        <dt>E-mail</dt><dd>${g.email ? `<a href="mailto:${esc(g.email)}">${esc(g.email)}</a>` : '—'}</dd>
        <dt>Telefon</dt><dd>${g.phone ? `<a href="tel:${esc(g.phone.replace(/\s/g, ''))}">${esc(g.phone)}</a>` : '—'}</dd>
        <dt>Proběhlé pobyty</dt><dd>${g.past_count} · celkem ${eur(g.past_total_eur)}</dd>
      </dl>
      <form id="guest-form" class="panel">
        <label class="field">Národnost
          <select name="nationality">
            <option value="">${g.nationality_estimate ? `${esc(countryNames.of(g.nationality_estimate))} (odhad podle předvolby)` : 'Neznámá (telefon nemá předvolbu)'}</option>
            ${options.map(([code, label]) => `<option value="${code}" ${g.nationality_set && g.nationality === code ? 'selected' : ''}>${esc(label)} (${code})</option>`).join('')}
          </select></label>
        <label class="field" style="margin-top:.7rem">Poznámka o hostovi
          <textarea name="note" maxlength="5000" placeholder="Např. jezdí se psem, chce přízemí">${esc(g.note)}</textarea></label>
        <div class="actions"><button class="btn btn-sm">Uložit</button><span class="muted small">Poznámku vidíte jen vy, host ne.</span></div>
      </form>
      <div class="panel"><h3>Pobyty</h3>
        ${[...g.stays].reverse().map(s => `<button type="button" class="todo-item" data-stay="${s.id}">
          <strong>${fmt(s.arrival)} – ${fmt(s.departure)}</strong>
          <span class="meta">${esc(store.aptLabel(s.apartment_id))} · ${eur(s.total_eur)} ${badge(s)}</span></button>`).join('')}
      </div>`;
    $('.close', drawerBody).onclick = closeDrawer;
    $$('[data-stay]', drawerBody).forEach(b => b.addEventListener('click', () => openDrawer(Number(b.dataset.stay))));
    $('#guest-form', drawerBody).addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      try {
        await api('/guests', { method: 'PUT', body: { key: g.key, nationality: f.nationality.value || null, note: f.note.value } });
        toast('Uloženo.');
        closeDrawer();
        renderGuests();
      } catch (err) { toast(err.message, true); }
    });
  }

  // ---- Pricing -------------------------------------------------------------

  let pricingYear = null;
  async function renderPricing() {
    view.innerHTML = '<div class="loading">Načítám…</div>';
    let cfg;
    try { cfg = await api('/pricing'); } catch (e) { view.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
    store.apartments = cfg.apartments;
    const years = cfg.years.map(y => y.year);
    if (!pricingYear || !years.includes(pricingYear)) pricingYear = years[years.length - 1];
    const sy = cfg.years.find(y => y.year === pricingYear) || { open_from: '', open_to: '' };
    const tiers = cfg.tiers.filter(t => t.year === pricingYear);
    const price = (apt, tier) => (cfg.prices.find(p => p.apartment_id === apt && p.year === pricingYear && p.tier === tier) || {}).eur_per_night ?? '';
    const nextYear = Math.max(...years, new Date().getFullYear()) + 1;

    view.innerHTML = `
      <div class="section-head"><h2>Ceník a sezóna</h2>
        <select id="p-year" aria-label="Rok">${years.map(y => `<option ${y === pricingYear ? 'selected' : ''}>${y}</option>`).join('')}</select>
        <span class="spacer"></span>
        <button class="btn btn-outline btn-sm" id="p-copy">Vytvořit sezónu ${nextYear} (kopie ${years[years.length - 1]})</button>
      </div>
      <form id="p-form">
        <div class="card" style="margin-bottom:1rem">
          <h3>Rezervovatelné období ${pricingYear}</h3>
          <p class="muted small">Hosté si mohou vybrat noci jen v tomto období (a jen v cenových pásmech níže).</p>
          <div class="row"><label class="field">První noc<input type="date" name="open_from" value="${sy.open_from}"></label>
          <label class="field">Poslední noc<input type="date" name="open_to" value="${sy.open_to}"></label></div>
        </div>
        <div class="card" style="margin-bottom:1rem">
          <h3>Cenová pásma</h3>
          <div class="table-scroll"><table class="list tier-table"><thead><tr><th>Název</th><th>Od</th><th>Do (včetně)</th></tr></thead><tbody>
          ${tiers.map(t => `<tr data-tier="${esc(t.tier)}"><td><input type="text" name="label" value="${esc(t.label)}"></td>
            <td><input type="date" name="date_from" value="${t.date_from}"></td><td><input type="date" name="date_to" value="${t.date_to}"></td></tr>`).join('')}
          </tbody></table></div>
        </div>
        <div class="card" style="margin-bottom:1rem">
          <h3>Ceny za noc (EUR)</h3>
          <div class="table-scroll"><table class="list price-table"><thead><tr><th>Apartmán</th>${tiers.map(t => `<th class="num">${esc(t.label)}</th>`).join('')}</tr></thead><tbody>
          ${cfg.apartments.map(a => `<tr><td><strong>${esc(a.label)}</strong></td>${tiers.map(t => `<td class="num"><input type="number" min="0" step="1" data-apt="${a.id}" data-tier="${esc(t.tier)}" value="${price(a.id, t.tier)}"></td>`).join('')}</tr>`).join('')}
          </tbody></table></div>
          <p class="muted small">Ceny se hned promítnou do kalendáře, ceníku na stránkách apartmánů i do rozpětí „90–130 EUR“. Už odeslané poptávky a rezervace se nemění.</p>
        </div>
        <button class="btn">Uložit ceník ${pricingYear}</button>
      </form>`;

    $('#p-year').addEventListener('change', e => { pricingYear = Number(e.target.value); renderPricing(); });
    $('#p-copy').addEventListener('click', async () => {
      try {
        await api(`/pricing/${nextYear}/copy`, { method: 'POST', body: { from: years[years.length - 1] } });
        pricingYear = nextYear;
        toast(`Sezóna ${nextYear} vytvořena — zkontrolujte data a ceny.`);
        renderPricing();
      } catch (e) { toast(e.message, true); }
    });
    $('#p-form').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      const body = {
        open_from: f.open_from.value, open_to: f.open_to.value,
        tiers: $$('tr[data-tier]', f).map(tr => ({ tier: tr.dataset.tier, label: $('[name="label"]', tr).value, date_from: $('[name="date_from"]', tr).value, date_to: $('[name="date_to"]', tr).value })),
        prices: $$('input[data-apt]', f).filter(i => i.value !== '').map(i => ({ apartment_id: i.dataset.apt, tier: i.dataset.tier, eur_per_night: Number(i.value) })),
      };
      try {
        await api(`/pricing/${pricingYear}`, { method: 'PUT', body });
        toast('Ceník uložen.');
      } catch (err) { toast(err.message, true); }
    });
  }

  // ---- Photos --------------------------------------------------------------

  let photoScope = null;
  async function renderPhotos() {
    view.innerHTML = '<div class="loading">Načítám…</div>';
    let data;
    try { data = await api('/photos'); } catch (e) { view.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
    const scopes = data.scopes;
    if (!photoScope || !scopes.some(s => s.scope === photoScope)) photoScope = scopes[0] && scopes[0].scope;
    const pages = [...new Set(scopes.map(s => s.page))];
    const pageName = p => p === 'index.html' ? 'Hlavní stránka — galerie' : 'Stránky apartmánů';
    const groups = [...new Set(pages.map(pageName))];
    const photos = data.photos.filter(p => p.scope === photoScope);
    const scope = scopes.find(s => s.scope === photoScope);
    const src = p => '/' + (p.thumb || p.src.replace(/^photos\//, 'photos/small/'));

    view.innerHTML = `
      <div class="section-head"><h2>Fotky</h2>
        <select id="ph-scope" aria-label="Galerie">${groups.map(g => `<optgroup label="${esc(g)}">${scopes.filter(s => pageName(s.page) === g).map(s => `<option value="${esc(s.scope)}" ${s.scope === photoScope ? 'selected' : ''}>${esc(s.label)} (${data.photos.filter(p => p.scope === s.scope).length})</option>`).join('')}</optgroup>`).join('')}</select>
        <span class="spacer"></span>
        ${scope ? `<a class="small" href="/${esc(scope.page)}" target="_blank" rel="noopener">Zobrazit stránku ↗</a>` : ''}
      </div>
      <label class="upload-zone" id="ph-drop">
        <strong>Přidat fotky</strong> — přetáhněte sem soubory nebo klikněte pro výběr (JPEG, PNG, WebP).
        Fotky se před nahráním zmenší na max. 2000 px.
        <input type="file" id="ph-file" accept="image/jpeg,image/png,image/webp" multiple hidden>
      </label>
      <p class="muted small">Každá fotka má popisek česky a anglicky (pro anglickou verzi webu; když chybí, použije se český). Pořadí změníte přetažením fotky (nebo šipkami). Popisek se zobrazuje v prohlížeči fotek a čtou ho vyhledávače i čtečky obrazovky. Skrytá fotka zůstane uložená, ale na webu se neukáže.</p>
      <div class="photo-grid" id="ph-grid">
        ${photos.map((p, i) => `
          <div class="photo ${p.visible ? '' : 'hidden-photo'}" draggable="true" data-id="${p.id}">
            <div class="img"><img src="${esc(src(p))}" alt="" loading="lazy"><span class="pos">${i + 1}</span></div>
            <div class="body">
              <textarea data-alt aria-label="Popisek česky" placeholder="Popisek česky">${esc(p.alt)}</textarea>
              <textarea data-alt-en aria-label="Popisek anglicky" placeholder="English caption" lang="en">${esc(p.alt_en)}</textarea>
              <div class="tools">
                <button type="button" class="btn btn-outline" data-move="-1" aria-label="Posunout dopředu">←</button>
                <button type="button" class="btn btn-outline" data-move="1" aria-label="Posunout dozadu">→</button>
                <span class="spacer"></span>
                <label class="check small"><input type="checkbox" data-visible ${p.visible ? 'checked' : ''}> na webu</label>
                <button type="button" class="btn btn-outline" data-del aria-label="Smazat">✕</button>
              </div>
            </div>
          </div>`).join('') || '<div class="card empty">V této galerii zatím nejsou žádné fotky.</div>'}
      </div>`;

    $('#ph-scope').addEventListener('change', e => { photoScope = e.target.value; renderPhotos(); });

    // Upload
    const drop = $('#ph-drop');
    const fileInput = $('#ph-file');
    const upload = async files => {
      const list = [...files].filter(f => /^image\/(jpeg|png|webp)$/.test(f.type));
      if (!list.length) return;
      let done = 0;
      for (const f of list) {
        toast(`Nahrávám ${++done}/${list.length}…`);
        try {
          const [full, thumb] = await Promise.all([resize(f, 2000), resize(f, 640)]);
          const fd = new FormData();
          fd.set('scope', photoScope);
          fd.set('file', full, f.name.replace(/\.\w+$/, '.jpg'));
          fd.set('thumb', thumb, 'thumb.jpg');
          fd.set('alt', '');
          await api('/photos', { method: 'POST', body: fd });
        } catch (e) { toast(`${f.name}: ${e.message}`, true); return; }
      }
      toast('Nahráno. Doplňte prosím popisky.');
      renderPhotos();
    };
    fileInput.addEventListener('change', () => upload(fileInput.files));
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); drop.classList.add('over'); } }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, () => drop.classList.remove('over')));
    drop.addEventListener('drop', e => { if (e.dataTransfer.files.length) { e.preventDefault(); upload(e.dataTransfer.files); } });

    // Edit / toggle / delete / move
    const grid = $('#ph-grid');
    grid.addEventListener('change', async e => {
      const card = e.target.closest('.photo');
      if (!card) return;
      const id = card.dataset.id;
      try {
        if (e.target.matches('[data-alt]')) { await api(`/photos/${id}`, { method: 'PATCH', body: { alt: e.target.value } }); toast('Popisek uložen.'); }
        if (e.target.matches('[data-alt-en]')) { await api(`/photos/${id}`, { method: 'PATCH', body: { alt_en: e.target.value } }); toast('Anglický popisek uložen.'); }
        if (e.target.matches('[data-visible]')) { await api(`/photos/${id}`, { method: 'PATCH', body: { visible: e.target.checked } }); card.classList.toggle('hidden-photo', !e.target.checked); }
      } catch (err) { toast(err.message, true); }
    });
    grid.addEventListener('click', async e => {
      const card = e.target.closest('.photo');
      if (!card) return;
      if (e.target.closest('[data-del]')) {
        const ok = await ask({ title: 'Smazat fotku?', text: 'Fotka zmizí z webu. Nahrané fotky se smažou i z úložiště; původní fotky z webu zůstanou v repozitáři.', confirm: 'Smazat', danger: true });
        if (!ok) return;
        try { await api(`/photos/${card.dataset.id}`, { method: 'DELETE' }); renderPhotos(); } catch (err) { toast(err.message, true); }
      }
      const mv = e.target.closest('[data-move]');
      if (mv) {
        const sib = Number(mv.dataset.move) < 0 ? card.previousElementSibling : card.nextElementSibling;
        if (!sib) return;
        if (Number(mv.dataset.move) < 0) grid.insertBefore(card, sib); else grid.insertBefore(sib, card);
        saveOrder();
      }
    });

    // Drag & drop reorder
    let dragged = null;
    grid.addEventListener('dragstart', e => {
      dragged = e.target.closest('.photo');
      if (!dragged) return;
      dragged.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });
    grid.addEventListener('dragover', e => {
      if (!dragged) return;
      e.preventDefault();
      const over = e.target.closest('.photo');
      $$('.drop-before', grid).forEach(c => c.classList.remove('drop-before'));
      if (over && over !== dragged) over.classList.add('drop-before');
    });
    grid.addEventListener('drop', e => {
      if (!dragged) return;
      e.preventDefault();
      const over = e.target.closest('.photo');
      if (over && over !== dragged) grid.insertBefore(dragged, over);
      saveOrder();
    });
    grid.addEventListener('dragend', () => {
      if (dragged) dragged.classList.remove('dragging');
      $$('.drop-before', grid).forEach(c => c.classList.remove('drop-before'));
      dragged = null;
    });

    async function saveOrder() {
      const ids = $$('.photo', grid).map(c => Number(c.dataset.id));
      $$('.photo .pos', grid).forEach((el, i) => { el.textContent = i + 1; });
      try { await api('/photos/reorder', { method: 'POST', body: { scope: photoScope, ids } }); toast('Pořadí uloženo.'); }
      catch (err) { toast(err.message, true); }
    }
  }

  /** Downscale an image file to max `size` px (long edge) as JPEG. */
  function resize(file, size) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(img.src);
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Obrázek nelze zpracovat.'))), 'image/jpeg', 0.85);
      };
      img.onerror = () => reject(new Error('Soubor není obrázek.'));
      img.src = URL.createObjectURL(file);
    });
  }

  // ---- Settings ------------------------------------------------------------

  async function renderSettings() {
    view.innerHTML = '<div class="loading">Načítám…</div>';
    let s;
    try { s = await api('/settings'); } catch (e) { view.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
    const field = (name, label, hint = '', type = 'text') => `<label class="field">${label}
      <input type="${type}" name="${name}" value="${esc(s[name])}" ${type === 'number' ? 'step="any"' : ''}>${hint ? `<span class="muted small" style="font-weight:400">${hint}</span>` : ''}</label>`;
    view.innerHTML = `
      <div class="section-head"><h2>Nastavení</h2></div>
      <form id="s-form">
        <div class="card" style="margin-bottom:1rem"><h3>Platební údaje (v e-mailu s potvrzením)</h3>
          <div class="grid-form">
            ${field('account_holder', 'Majitel účtu')}
            ${field('iban_eur', 'IBAN pro platby v EUR', 'Pro QR platbu v eurech (SEPA).')}
            ${field('bic_eur', 'BIC / SWIFT')}
            ${field('account_czk', 'Číslo účtu v Kč', 'Např. 123456789/0800')}
            ${field('iban_czk', 'IBAN účtu v Kč', 'Pro českou QR platbu.')}
          </div>
          ${!s.iban_eur && !s.account_czk ? '<p class="form-error">Bez platebních údajů dostanou hosté jen větu, že údaje pošlete zvlášť.</p>' : ''}
        </div>
        <div class="card" style="margin-bottom:1rem"><h3>Pravidla</h3>
          <div class="grid-form">
            ${field('deposit_pct', 'Záloha (% z ceny)', '', 'number')}
            ${field('deposit_days', 'Splatnost zálohy (dní od potvrzení)', '', 'number')}
            ${field('reminder_days_before', 'Připomínka (dní před splatností)', '', 'number')}
            ${field('storno_fixed_czk', 'Storno 30–15 dní předem (Kč)', '', 'number')}
            ${field('eur_czk', 'Kurz EUR/CZK', `Aktualizuje se denně podle ČNB${s.eur_czk_date ? ` (naposledy ${fmt(s.eur_czk_date)})` : ''}. Hostovi se kurz zafixuje při potvrzení.`, 'number')}
            ${field('host_email', 'E-mail pro nové poptávky', '', 'email')}
          </div>
        </div>
        <button class="btn">Uložit nastavení</button>
      </form>`;
    $('#s-form').addEventListener('submit', async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      try { await api('/settings', { method: 'PUT', body }); toast('Nastavení uloženo.'); renderSettings(); }
      catch (err) { toast(err.message, true); }
    });
  }

  // ---- Emails --------------------------------------------------------------

  async function renderEmails() {
    view.innerHTML = '<div class="loading">Načítám…</div>';
    try {
      const { emails } = await api('/outbox');
      view.innerHTML = `<div class="section-head"><h2>Odeslané e-maily</h2><span class="muted small">posledních 100</span></div>
        ${emails.length ? `<div class="table-scroll"><table class="list"><thead><tr><th>Kdy</th><th>Komu</th><th>Předmět</th><th>Stav</th></tr></thead><tbody>
        ${emails.map(m => `<tr data-mail="${m.id}"><td class="small">${fmtTime(m.created_at)}</td><td>${esc(m.to_addr)}</td><td>${esc(m.subject)}</td>
          <td>${m.error ? `<span class="badge overdue" title="${esc(m.error)}">chyba</span>` : m.sent_at ? '<span class="badge deposit_paid">odesláno</span>' : '<span class="badge pending">čeká</span>'}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="card empty">Zatím žádné e-maily.</div>'}`;
      $$('[data-mail]', view).forEach(tr => tr.addEventListener('click', () => previewMail(tr.dataset.mail)));
    } catch (e) { view.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
  }

  // ---- Start ---------------------------------------------------------------

  api('/me').then(me => {
    $('#who').textContent = me.dev ? `vývoj · ${me.today}` : me.email;
  }).catch(() => {
    view.innerHTML = '<div class="card empty">Nejste přihlášeni. Obnovte stránku a přihlaste se.</div>';
  });
  route();
  updatePendingCount();
})();
