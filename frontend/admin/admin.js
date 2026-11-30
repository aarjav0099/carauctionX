(() => {
'use strict';

/* ------------------------------------------------------------- utilities */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
const fmt = (iso) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const pad = (n) => String(n).padStart(2, '0');
const toLocal = (d) => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const LABEL = { live: 'Live Now', upcoming: 'Upcoming', closed: 'Closed', paused: 'Paused' };
const pill = (st) => `<span class="pill pill-${st}">${st === 'live' ? '<i class="dot"></i>' : ''}${LABEL[st] || st}</span>`;
const root = $('#root');
let me = null;

async function api(path, opts = {}) {
  const o = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (opts.body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
  const r = await fetch('/api' + path, o);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = r.status; throw e; }
  return data;
}
function toast(msg, bad) {
  const el = document.createElement('div');
  el.className = 'toast' + (bad ? ' bad' : '');
  el.textContent = msg;
  $('#toast-root').appendChild(el);
  setTimeout(() => el.remove(), 3800);
}
function closeModal() { $('#modal-root').innerHTML = ''; }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

function formModal({ title, html, wide, submitLabel = 'Save', onSubmit }) {
  const mr = $('#modal-root');
  mr.innerHTML = `<div class="overlay"><div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><h2>${esc(title)}</h2>
    <form id="mForm" novalidate>${html}<p class="err" id="mErr" role="alert"></p>
    <div class="row-btns"><button type="button" class="btn" id="mCancel">Cancel</button><button class="btn btn-dark" type="submit">${esc(submitLabel)}</button></div></form></div></div>`;
  $('#mCancel').onclick = closeModal;
  const form = $('#mForm');
  const first = $('input:not([type=hidden]), select, textarea', form); if (first) first.focus();
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = $('button[type=submit]', form); btn.disabled = true; $('#mErr').textContent = '';
    try { await onSubmit(form, new FormData(form)); } catch (e) { $('#mErr').textContent = e.message; btn.disabled = false; }
  });
  return form;
}
function info(title, html, action) {
  $('#modal-root').innerHTML = `<div class="overlay"><div class="modal wide" role="dialog" aria-modal="true"><h2>${esc(title)}</h2>${html}<div class="row-btns">${action ? `<button class="btn btn-dark" id="infoAction"${action.disabled ? ' disabled' : ''}>${esc(action.label)}</button>` : ''}<button class="btn ${action ? '' : 'btn-dark'}" id="okInfo">Close</button></div></div></div>`;
  $('#okInfo').onclick = closeModal;
  if (action) {
    const button = $('#infoAction'), checks = $$('[data-identity-check]');
    const update = () => { button.disabled = action.disabled || (checks.length > 0 && checks.some((input) => !input.checked)); };
    checks.forEach((input) => input.addEventListener('change', update));
    update();
    button.onclick = action.onClick;
  }
}
function ask(title, text, okLabel, danger) {
  return new Promise((resolve) => {
    $('#modal-root').innerHTML = `<div class="overlay"><div class="modal" role="dialog" aria-modal="true"><h2>${esc(title)}</h2><p class="sub">${esc(text)}</p><div class="row-btns"><button class="btn" id="no">Cancel</button><button class="btn ${danger ? 'btn-danger' : 'btn-dark'}" id="yes">${esc(okLabel)}</button></div></div></div>`;
    $('#no').onclick = () => { closeModal(); resolve(false); };
    $('#yes').onclick = () => { closeModal(); resolve(true); };
  });
}
const opts = (arr, cur, extra) => {
  const list = [...arr]; if (cur && !list.includes(cur)) list.unshift(cur);
  return (extra || '') + list.map((x) => `<option value="${esc(x)}"${x === cur ? ' selected' : ''}>${esc(x)}</option>`).join('');
};

/* ------------------------------------------------------------ auth + shell */
async function start() {
  let d = { user: null };
  try { d = await api('/me'); } catch { /* ignore */ }
  if (d.user && d.user.role === 'admin') { me = d.user; shell(); } else loginScreen(d.user);
}
function loginScreen(user) {
  root.innerHTML = `<div class="login"><div class="panel"><a class="logo" href="/" style="display:block;margin-bottom:6px"><b>CarAuction</b> X</a><p class="sub" style="margin-bottom:20px">Admin panel. Log in with your admin account.</p>
    ${user ? '<p class="err">This account does not have admin access. Log in with the admin account.</p>' : ''}
    <form id="lf" novalidate><div class="field"><label for="le">Email</label><input id="le" name="email" type="email" autocomplete="username"></div>
    <div class="field"><label for="lp">Password</label><input id="lp" name="password" type="password" autocomplete="current-password"></div>
    <p class="err" id="lerr" role="alert"></p><button class="btn btn-dark btn-block" type="submit">Log in</button></form></div></div>`;
  $('#le').focus();
  $('#lf').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      const d = await api('/auth/login', { method: 'POST', body: Object.fromEntries(new FormData(ev.target)) });
      if (d.user.role !== 'admin') { await api('/auth/logout', { method: 'POST' }); throw new Error('This account does not have admin access.'); }
      me = d.user; shell();
    } catch (e) { $('#lerr').textContent = e.message; }
  });
}
const NAV = [['dashboard', 'Dashboard'], ['events', 'Events'], ['vehicles', 'Vehicles'], ['sellers', 'Banks / Sellers'], ['filters', 'Filters & lists'], ['users', 'Users'], ['bids', 'Bids'], ['activity', 'Admin activity'], ['settings', 'Settings']];
function shell() {
  root.innerHTML = `<div class="shell"><aside class="side"><a class="logo" href="/"><b>CarAuction</b> X<small>Admin panel</small></a>
    ${NAV.map(([k, l]) => `<a class="item" href="#${k}" data-page="${k}">${l}</a>`).join('')}
    <span class="sp"></span><a class="item" href="/" target="_blank" rel="noopener">View website</a>
    <p class="small">${esc(me.email)}</p><button class="link" id="out" style="text-align:left;padding:6px 12px">Log out</button></aside>
    <main class="content" id="main"></main></div>`;
  $('#out').onclick = async () => { await api('/auth/logout', { method: 'POST' }); location.hash = ''; loginScreen(null); };
  window.addEventListener('hashchange', go);
  go();
}
const pages = {};
async function go() {
  const key = location.hash.slice(1) || 'dashboard';
  const page = pages[key] ? key : 'dashboard';
  $$('.side [data-page]').forEach((a) => a.setAttribute('aria-current', a.dataset.page === page ? 'page' : 'false'));
  const main = $('#main'); if (!main) return;
  try { await pages[page](main); } catch (e) {
    if (e.status === 401 || e.status === 403) return loginScreen(null);
    main.innerHTML = `<div class="panel empty"><h2>This page did not load</h2><p>${esc(e.message)}</p></div>`;
  }
}

/* ------------------------------------------------------- event controls */
function controls(e) {
  const b = (a, l, cls = '', extra = '') => `<button class="btn btn-sm ${cls}" data-act="${a}" data-id="${e.id}" ${extra}>${l}</button>`;
  if (e.status === 'closed') return `<div class="ctl">${b('extend', 'Reopen for 1 day', '', 'data-hours="24"')}</div>`;
  let h = '';
  if (e.status === 'upcoming') h += b('golive', 'Go live now', 'btn-dark');
  if (e.status === 'live') h += b('pause', 'Pause bidding');
  if (e.status === 'paused') h += b('resume', 'Resume bidding', 'btn-dark');
  h += b('extend', '+1 hour', '', 'data-hours="1"') + b('extend', '+1 day', '', 'data-hours="24"') + b('close', 'Close now', 'btn-danger');
  return `<div class="ctl">${h}</div>`;
}
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-act]'); if (!b) return;
  const { act, id, hours } = b.dataset;
  if (act === 'close' && !(await ask('Close this event now?', 'Bidding stops immediately and winners are decided. You can reopen it later.', 'Close event', true))) return;
  b.disabled = true;
  try {
    await api(`/admin/events/${id}/action`, { method: 'POST', body: { action: act, hours: hours ? Number(hours) : undefined } });
    toast('Event updated.'); go();
  } catch (e) { toast(e.message, true); b.disabled = false; }
});

/* ------------------------------------------------------------ dashboard */
pages.dashboard = async (main) => {
  const [sum, evs, activityData] = await Promise.all([api('/admin/summary'), api('/admin/events'), api('/admin/activity?limit=5')]);
  const c = sum.counts;
  const stat = (k, n) => `<div class="panel stat"><div class="k">${k}</div><div class="n">${n}</div></div>`;
  const active = evs.events.filter((e) => e.status !== 'closed').sort((a, b) => Date.parse(a.end) - Date.parse(b.end));
  main.innerHTML = `
    <div class="ph"><h1>Dashboard</h1>
      <label class="switch"><input type="checkbox" id="bidSwitch" ${sum.settings.biddingEnabled ? 'checked' : ''}><span class="sl"></span><span id="bidLbl">Bidding is ${sum.settings.biddingEnabled ? 'on' : 'off'} site-wide</span></label></div>
    <div class="cards4">${stat('Live events', c.live + c.paused)}${stat('Upcoming', c.upcoming)}${stat('Closed', c.closed)}${stat('Vehicles', sum.vehicles)}${stat('Registered users', sum.users)}${stat('Total bids', sum.bids)}</div>
    <h2 class="sec2">Live controls</h2>
    <div class="panel tblwrap">${active.length ? `<table class="tbl"><thead><tr><th>Event</th><th>Status</th><th>Ends</th><th>Vehicles</th><th>Controls</th></tr></thead><tbody>${active.map((e) => `<tr><td><div class="t">${esc(e.title)}</div><div class="m">${esc(e.sellerName)} &middot; ${esc(e.location)}</div></td><td>${pill(e.status)}</td><td>${fmt(e.end)}</td><td>${e.vehicleCount}</td><td>${controls(e)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty"><p>No live or upcoming events. Create one in Events.</p></div>'}</div>
    <h2 class="sec2">Recent bids</h2>
    <div class="panel tblwrap">${sum.recentBids.length ? `<table class="tbl"><thead><tr><th>Vehicle</th><th>Bidder</th><th class="num">Amount</th><th>When</th></tr></thead><tbody>${sum.recentBids.map((b) => `<tr><td>${esc(b.vehicle)}</td><td>${esc(b.user)}</td><td class="num t">${inr(b.amount)}</td><td>${fmt(b.at)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty"><p>No bids yet.</p></div>'}</div>
    <h2 class="sec2">Recent admin activity <a class="link" href="#activity">View report</a></h2>
    <div class="panel tblwrap">${activityData.activity.length ? `<table class="tbl"><thead><tr><th>When</th><th>Admin</th><th>Action</th></tr></thead><tbody>${activityData.activity.map((a) => `<tr><td>${fmt(a.at)}</td><td class="t">${esc(a.adminName)}<div class="m">${esc(a.adminEmail)}</div></td><td><span class="pill">${esc(a.method)}</span> <span class="m">${esc(a.path)}</span></td></tr>`).join('')}</tbody></table>` : '<div class="empty"><p>No admin changes recorded yet.</p></div>'}</div>`;
  $('#bidSwitch').onchange = async (e) => {
    try { await api('/admin/settings', { method: 'PUT', body: { biddingEnabled: e.target.checked } }); $('#bidLbl').textContent = `Bidding is ${e.target.checked ? 'on' : 'off'} site-wide`; toast(e.target.checked ? 'Bidding switched on.' : 'Bidding switched off.'); }
    catch (er) { toast(er.message, true); e.target.checked = !e.target.checked; }
  };
};

/* --------------------------------------------------------------- events */
pages.events = async (main) => {
  const d = await api('/admin/events');
  let eventFilter = sessionStorage.getItem('adm_event_filter') || 'all';
  main.innerHTML = `<div class="ph"><h1>Events</h1><div class="acts"><button class="btn btn-dark" id="newEv">Add event</button></div></div>
    <div class="toolbar"><label for="eventStatusFilter">Show</label><select id="eventStatusFilter" aria-label="Filter events"><option value="all"${eventFilter === 'all' ? ' selected' : ''}>All events</option><option value="current"${eventFilter === 'current' ? ' selected' : ''}>Current events</option><option value="expired"${eventFilter === 'expired' ? ' selected' : ''}>Expired events</option></select></div>
    <div class="panel tblwrap" id="eventTable"></div>`;
  const paintEvents = () => {
    const visible = d.events.filter((e) => eventFilter === 'all' || (eventFilter === 'expired' ? e.status === 'closed' : e.status !== 'closed'));
    $('#eventTable').innerHTML = visible.length ? `<table class="tbl"><thead><tr><th>Event</th><th>Status</th><th>Starts</th><th>Ends</th><th>Vehicles</th><th>Controls</th><th></th></tr></thead><tbody>${visible.map((e) => `<tr>
      <td><div class="t">${esc(e.title)}</div><div class="m">${esc(e.sellerName)} &middot; ${esc(e.location)}${e.published === false ? ' &middot; Hidden from website' : ''}</div></td>
      <td>${pill(e.status)}</td><td>${fmt(e.start)}</td><td>${fmt(e.end)}</td><td>${e.vehicleCount}</td><td>${controls(e)}</td>
      <td><div class="acts">${e.status === 'closed' ? `<button class="btn btn-sm btn-dark" data-results="${e.id}">View results</button><a class="btn btn-sm" href="/api/admin/events/${encodeURIComponent(e.id)}/acr.xlsx">Download ACR</a>` : ''}<button class="btn btn-sm" data-edit="${e.id}">Edit</button><button class="btn btn-sm btn-danger" data-del="${e.id}">Delete</button></div></td></tr>`).join('')}</tbody></table>` : `<div class="empty"><p>${d.events.length ? 'No events in this view.' : 'No events yet. Add your first event.'}</p></div>`;
  };
  paintEvents();
  $('#eventStatusFilter').onchange = (e) => { eventFilter = e.target.value; sessionStorage.setItem('adm_event_filter', eventFilter); paintEvents(); };
  $('#newEv').onclick = () => eventModal(null, d);
  main.onclick = async (ev) => {
    const ed = ev.target.closest('[data-edit]'), dl = ev.target.closest('[data-del]'), results = ev.target.closest('[data-results]');
    if (results) {
      results.disabled = true;
      try {
        const { event, vehicles, overallBidAmount } = await api('/admin/events/' + encodeURIComponent(results.dataset.results) + '/results');
        const outcomeLabel = { won: 'Reserve met', reserve_not_met: 'Reserve not met', no_bids: 'No bids', withdrawn: 'Withdrawn' };
        const html = `<p class="sub">${esc(event.sellerName)} &middot; ${esc(event.location)}<br>${fmt(event.start)} – ${fmt(event.end)}</p><p>${esc(event.description || 'No event description.')}</p><p class="result-winner"><b>Sum of vehicle highest bids:</b> ${inr(overallBidAmount || 0)}</p>
          ${vehicles.length ? vehicles.map((v) => `<section class="result-vehicle"><h3>${esc(v.title)}</h3><p class="m">${esc([v.year, v.make, v.model, v.category, v.location].filter(Boolean).join(' · '))}</p>
            <div class="result-summary"><span>Starting price <b>${inr(v.startPrice)}</b></span><span>Reserve <b>${inr(v.reservePrice)}</b></span><span>Highest bid <b>${inr(v.totalBidAmount || 0)}</b></span><span>Outcome <b>${esc(outcomeLabel[v.outcome] || v.outcome || 'Pending')}</b></span></div>
            ${v.winner ? `<p class="result-winner"><b>Winner:</b> ${esc(v.winner.name)}<br><b>Email:</b> ${esc(v.winner.email)}<br><b>Mobile:</b> ${esc(v.winner.phone || 'Not provided')}<br><b>Winning bid:</b> ${inr(v.finalPrice)}</p>` : v.outcome === 'no_bids' ? '<p class="sub">No bids were placed.</p>' : v.outcome === 'reserve_not_met' ? `<p class="sub">No winner. Highest bid: ${v.currentBid ? inr(v.currentBid) : '—'}.</p>` : ''}
            <details><summary>Bid history (${v.bids.length})</summary>${v.bids.length ? `<div class="tblwrap"><table class="tbl"><thead><tr><th>Bidder</th><th class="num">Amount</th><th>Time</th></tr></thead><tbody>${v.bids.map((b) => `<tr><td>${esc(b.bidder)}<div class="m">${esc(b.email)}</div></td><td class="num t">${inr(b.amount)}</td><td>${fmt(b.at)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="sub">No bids.</p>'}</details>
          </section>`).join('') : '<div class="empty"><p>No vehicles were listed for this event.</p></div>'}`;
        info(`Auction results: ${event.title}`, html);
      } catch (er) { toast(er.message, true); results.disabled = false; }
      return;
    }
    if (ed) eventModal(d.events.find((x) => x.id === ed.dataset.edit), d);
    if (dl) {
      const e = d.events.find((x) => x.id === dl.dataset.del);
      if (!(await ask('Delete this event?', `"${e.title}" and its ${e.vehicleCount} vehicle(s), photos and bids will be permanently deleted.`, 'Delete event', true))) return;
      try { await api('/admin/events/' + e.id, { method: 'DELETE' }); toast('Event deleted.'); go(); } catch (er) { toast(er.message, true); }
    }
  };
};
function eventModal(e, d) {
  const ev = e || { title: '', sellerId: '', location: '', categories: [], description: '', published: true, excludedUserIds: [], start: Date.now(), end: Date.now() + 7 * 86400000 };
  if (!d.sellers.length) { info('Add a bank / seller first', '<p class="sub">Every event belongs to a bank or seller. Add one under Banks / Sellers, then come back.</p>'); return; }
  formModal({
    title: e ? 'Edit event' : 'Add event', wide: true,
    html: `<div class="form-grid">
      <div class="field full"><label for="f-title">Event title</label><input id="f-title" name="title" value="${esc(ev.title)}" placeholder="[Partner Bank] Repossessed Cars Auction"></div>
      <div class="field"><label for="f-seller">Bank / Seller</label><select id="f-seller" name="sellerId">${d.sellers.map((s) => `<option value="${s.id}"${s.id === ev.sellerId ? ' selected' : ''}>${esc(s.name)} (${esc(s.type)})</option>`).join('')}</select></div>
      <div class="field"><label for="f-loc">Location</label><select id="f-loc" name="location">${opts(d.lists.locations, ev.location, '<option value="">Select location</option>')}</select></div>
      <div class="field"><label for="f-start">Start time</label><input id="f-start" name="start" type="datetime-local" value="${toLocal(ev.start)}"></div>
      <div class="field"><label for="f-end">End time</label><input id="f-end" name="end" type="datetime-local" value="${toLocal(ev.end)}"></div>
      <div class="field full"><label>Categories shown on this event</label><div class="checks">${[...new Set([...d.lists.categories, ...ev.categories])].map((c) => `<label><input type="checkbox" name="categories" value="${esc(c)}"${ev.categories.includes(c) ? ' checked' : ''}>${esc(c)}</label>`).join('')}</div></div>
      <div class="field full"><label for="f-desc">Description</label><textarea id="f-desc" name="description">${esc(ev.description)}</textarea></div>
      <div class="field full"><label for="f-user-search">Hide this event from selected bidder accounts</label><input id="f-user-search" type="search" placeholder="Find a bidder by name or email"><div class="checks" id="event-user-list" style="max-height:200px;overflow:auto;display:grid;grid-template-columns:1fr 1fr;margin-top:8px">${d.users.length ? d.users.map((u) => `<label data-user-option><input type="checkbox" name="excludedUserIds" value="${esc(u.id)}"${(ev.excludedUserIds || []).includes(u.id) ? ' checked' : ''}>${esc(u.name)} <span class="m">${esc(u.email)}</span></label>`).join('') : '<span class="sub">No bidder accounts yet.</span>'}</div><small>Selected accounts must be signed in to be excluded. Admins can still view the event.</small></div>
      <div class="field full"><label class="switch"><input type="checkbox" name="published"${ev.published !== false ? ' checked' : ''}><span class="sl"></span>Show this event on the website</label></div></div>`,
    onSubmit: async (form, fd) => {
      const start = new Date(fd.get('start')), end = new Date(fd.get('end'));
      if (isNaN(start) || isNaN(end)) throw new Error('Enter valid start and end times.');
      const body = { title: fd.get('title'), sellerId: fd.get('sellerId'), location: fd.get('location'), categories: fd.getAll('categories'), description: fd.get('description'), excludedUserIds: fd.getAll('excludedUserIds'), start: start.toISOString(), end: end.toISOString(), published: fd.get('published') === 'on' };
      await api(e ? '/admin/events/' + e.id : '/admin/events', { method: e ? 'PUT' : 'POST', body });
      closeModal(); toast(e ? 'Event saved.' : 'Event added.'); go();
    },
  });
  $('#f-user-search').addEventListener('input', (event) => {
    const q = event.target.value.trim().toLowerCase();
    $$('#event-user-list [data-user-option]').forEach((item) => { item.hidden = !item.textContent.toLowerCase().includes(q); });
  });
}

/* ------------------------------------------------------------- vehicles */
const CSV_COLS = ['title', 'make', 'model', 'year', 'category', 'fuel', 'transmission', 'km', 'color', 'registration', 'registrationDate', 'chassisNumber', 'engineNumber', 'keyStatus', 'rcStatus', 'challan', 'kitStatus', 'owners', 'location', 'startPrice', 'reservePrice', 'increment', 'description'];
const CSV_ALIAS = { kms: 'km', odometer: 'km', colour: 'color', regno: 'registration', registrationnumber: 'registration', dor: 'registrationDate', dateofregistration: 'registrationDate', chasisnumber: 'chassisNumber', chassisnumber: 'chassisNumber', enginenumber: 'engineNumber', keystatus: 'keyStatus', rcstatus: 'rcStatus', challanamount: 'challan', kit: 'kitStatus', kitstatus: 'kitStatus', startingbid: 'startPrice', startingbidprice: 'startPrice', startbid: 'startPrice', startbidprice: 'startPrice', startingprice: 'startPrice', startingpriceinr: 'startPrice', startprice: 'startPrice', reserve: 'reservePrice', reservebid: 'reservePrice', reserveprice: 'reservePrice', reservepriceinr: 'reservePrice', reservepricers: 'reservePrice', reservepriceinrupees: 'reservePrice', reserverupees: 'reservePrice', reserveamount: 'reservePrice', reserverate: 'reservePrice', upsetprice: 'reservePrice', upsetpriceinr: 'reservePrice', minimumreserve: 'reservePrice', minimumreserveprice: 'reservePrice', bidincrement: 'increment', name: 'title', vehicle: 'title', vehiclename: 'title', manufacturingcompany: 'make' };
function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; }
    else cur += c;
  }
  row.push(cur); if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}
function csvToObjects(text) {
  const rows = parseCSV(text.replace(/^\uFEFF/, ''));
  if (rows.length < 2) throw new Error('The file needs a header row and at least one vehicle row.');
  const map = rows[0].map((h) => { const k = h.toLowerCase().replace(/[^a-z0-9]/g, ''); const exact = CSV_COLS.find((c) => c.toLowerCase() === k); return exact || CSV_ALIAS[k] || null; });
  if (!map.includes('title') && !(map.includes('make') && map.includes('model'))) throw new Error('The header row must include "title" (or both "make" and "model") columns.');
  return rows.slice(1).map((r) => { const o = {}; map.forEach((k, i) => { if (k) o[k] = (r[i] || '').trim(); }); if (!o.title) o.title = [o.make, o.model].filter(Boolean).join(' '); return o; });
}

pages.vehicles = async (main) => {
  const sel = sessionStorage.getItem('adm_ev') || '';
  const d = await api('/admin/vehicles' + (sel ? '?eventId=' + encodeURIComponent(sel) : ''));
  let q = '', st = '';
  const selected = new Set();
  main.innerHTML = `<div class="ph"><h1>Vehicles</h1><div class="acts"><button class="btn" id="imp">Import CSV / Excel</button><button class="btn btn-dark" id="newV">Add vehicle</button></div></div>
    <div class="toolbar"><select id="fe" aria-label="Event"><option value="">All events</option>${d.events.map((e) => `<option value="${e.id}"${e.id === sel ? ' selected' : ''}>${esc(e.title)}</option>`).join('')}</select>
      <input id="fq" type="search" placeholder="Search vehicles" aria-label="Search vehicles"><select id="fs" aria-label="Status"><option value="">Any status</option><option value="active">Active</option><option value="sold">Sold</option><option value="withdrawn">Withdrawn</option></select></div>
    <div class="panel tblwrap" id="vt"></div>`;
  const paint = () => {
    const rows = d.vehicles.filter((v) => (!st || v.status === st) && (!q || [v.title, v.make, v.model, v.registration, v.eventTitle].join(' ').toLowerCase().includes(q)));
    const shown = rows.slice(0, 300), selectedCount = selected.size;
    const bulkBar = `<div class="bulkbar"><span>${selectedCount ? `${selectedCount} vehicle${selectedCount === 1 ? '' : 's'} selected` : 'Select vehicles to use a bulk action'}</span><button class="btn btn-sm btn-danger" id="bulkDelete"${selectedCount ? '' : ' disabled'}>Delete selected</button><button class="btn btn-sm" id="clearSelection"${selectedCount ? '' : ' disabled'}>Clear selection</button></div>`;
    $('#vt').innerHTML = rows.length ? `${bulkBar}<table class="tbl"><thead><tr><th><input type="checkbox" id="selectAllShown" aria-label="Select all shown vehicles"${shown.length && shown.every((v) => selected.has(v.id)) ? ' checked' : ''}></th><th></th><th>Vehicle</th><th>Event</th><th class="num">Start price</th><th class="num">Reserve price</th><th class="num">Current bid</th><th>Status</th><th></th></tr></thead><tbody>${shown.map((v) => `<tr>
      <td><input type="checkbox" data-select-vehicle="${esc(v.id)}" aria-label="Select ${esc(v.title)}"${selected.has(v.id) ? ' checked' : ''}></td>
      <td><img class="th" src="${esc(v.images[0] || '/img/placeholder.svg')}" alt=""></td>
      <td><div class="t">${esc(v.title)}</div><div class="m">${esc(v.category)}${v.year ? ' &middot; ' + v.year : ''}${v.images.length ? ' &middot; ' + v.images.length + ' photo' + (v.images.length > 1 ? 's' : '') : ' &middot; No photos'}</div></td>
      <td>${esc(v.eventTitle)}</td><td class="num">${v.startPrice > 0 ? inr(v.startPrice) : '<span class="m">Not set</span>'}</td><td class="num">${v.reservePrice > 0 ? inr(v.reservePrice) : '<span class="m">None</span>'}</td><td class="num t">${v.currentBid ? inr(v.currentBid) + ' <span class="m">(' + v.bidCount + ')</span>' : '<span class="m">No bids</span>'}</td>
      <td><span class="pill ${v.status === 'active' ? 'pill-live' : 'pill-closed'}">${v.status[0].toUpperCase() + v.status.slice(1)}</span></td>
      <td><div class="acts">${v.status === 'sold' || d.events.some((e) => e.id === v.eventId && e.status === 'closed') ? `<a class="btn btn-sm btn-dark" href="/api/admin/vehicles/${encodeURIComponent(v.id)}/acr.xlsx">Download ACR</a>` : ''}<button class="btn btn-sm" data-edit="${v.id}">Edit</button><button class="btn btn-sm btn-danger" data-del="${v.id}">Delete</button></div></td></tr>`).join('')}</tbody></table>` : `<div class="empty"><p>${d.vehicles.length ? 'No vehicles match your filters.' : 'No vehicles yet. Add one or import a CSV.'}</p></div>`;
  };
  paint();
  $('#fe').onchange = (e) => { sessionStorage.setItem('adm_ev', e.target.value); go(); };
  $('#fq').oninput = (e) => { q = e.target.value.trim().toLowerCase(); selected.clear(); paint(); };
  $('#fs').onchange = (e) => { st = e.target.value; selected.clear(); paint(); };
  $('#newV').onclick = () => vehicleModal(null, d, sel);
  $('#imp').onclick = () => importModal(d, sel);
  $('#vt').onclick = async (ev) => {
    const bulkDelete = ev.target.closest('#bulkDelete'), clearSelection = ev.target.closest('#clearSelection');
    const selectAll = ev.target.closest('#selectAllShown'), selectVehicle = ev.target.closest('[data-select-vehicle]');
    const ed = ev.target.closest('[data-edit]'), dl = ev.target.closest('[data-del]');
    if (selectAll) {
      const rows = d.vehicles.filter((v) => (!st || v.status === st) && (!q || [v.title, v.make, v.model, v.registration, v.eventTitle].join(' ').toLowerCase().includes(q))).slice(0, 300);
      rows.forEach((v) => selectAll.checked ? selected.add(v.id) : selected.delete(v.id)); paint(); return;
    }
    if (selectVehicle) { selectVehicle.checked ? selected.add(selectVehicle.dataset.selectVehicle) : selected.delete(selectVehicle.dataset.selectVehicle); paint(); return; }
    if (clearSelection) { selected.clear(); paint(); return; }
    if (bulkDelete) {
      const ids = [...selected];
      if (!(await ask('Delete selected vehicles?', `${ids.length} vehicle(s), their photos and all associated bids will be permanently deleted. This cannot be undone.`, 'Delete vehicles', true))) return;
      try {
        const result = await api('/admin/vehicles/bulk-delete', { method: 'POST', body: { ids } });
        toast(`Deleted ${result.deleted} vehicle(s).`); go();
      } catch (er) { toast(er.message, true); }
      return;
    }
    if (ed) vehicleModal(d.vehicles.find((x) => x.id === ed.dataset.edit), d, sel);
    if (dl) {
      const v = d.vehicles.find((x) => x.id === dl.dataset.del);
      if (!(await ask('Delete this vehicle?', `"${v.title}", its photos and ${v.bidCount} bid(s) will be permanently deleted. To hide it instead, set its status to Withdrawn.`, 'Delete vehicle', true))) return;
      try { await api('/admin/vehicles/' + v.id, { method: 'DELETE' }); toast('Vehicle deleted.'); go(); } catch (er) { toast(er.message, true); }
    }
  };
};

async function uploadImages(id, files) {
  const fd = new FormData(); [...files].forEach((f) => fd.append('images', f));
  const r = await fetch('/api/admin/vehicles/' + id + '/images', { method: 'POST', body: fd, credentials: 'same-origin' });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Photo upload failed.');
  return data.vehicle;
}

function vehicleModal(v, d, defaultEvent) {
  if (!d.events.length) { info('Add an event first', '<p class="sub">Vehicles are listed inside an event. Create an event under Events, then come back.</p>'); return; }
  const x = v || { eventId: defaultEvent || d.events[0].id, title: '', make: '', model: '', year: '', category: '', fuel: '', transmission: '', km: '', color: '', registration: '', registrationDate: '', chassisNumber: '', engineNumber: '', keyStatus: '', rcStatus: '', challan: '', kitStatus: '', owners: '', location: '', description: '', startPrice: '', reservePrice: '', increment: 1000, status: 'active', images: [] };
  let cur = x;
  const inp = (name, label, extra = '') => `<div class="field"><label for="v-${name}">${label}</label><input id="v-${name}" name="${name}" value="${esc(x[name] == null ? '' : x[name])}" ${extra}></div>`;
  const form = formModal({
    title: v ? 'Edit vehicle' : 'Add vehicle', wide: true,
    html: `<div class="form-grid">
      <div class="field"><label for="v-eventId">Event</label><select id="v-eventId" name="eventId">${d.events.map((e) => `<option value="${e.id}"${e.id === x.eventId ? ' selected' : ''}>${esc(e.title)}</option>`).join('')}</select></div>
      <div class="field"><label for="v-category">Category</label><select id="v-category" name="category">${opts(d.lists.categories, x.category, '<option value="">Select category</option>')}</select></div>
      <div class="field full"><label for="v-title">Title</label><input id="v-title" name="title" value="${esc(x.title)}" placeholder="2019 Maruti Suzuki Swift VDI"></div>
      ${inp('make', 'Make')}${inp('model', 'Model')}${inp('year', 'Year', 'inputmode="numeric"')}
      <div class="field"><label for="v-fuel">Fuel</label><select id="v-fuel" name="fuel">${opts(['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid'], x.fuel, '<option value="">Select</option>')}</select></div>
      <div class="field"><label for="v-transmission">Transmission</label><select id="v-transmission" name="transmission">${opts(['Manual', 'Automatic'], x.transmission, '<option value="">Select</option>')}</select></div>
      ${inp('km', 'Odometer (km)', 'inputmode="numeric"')}${inp('color', 'Colour')}${inp('registration', 'Registration number')}${inp('registrationDate', 'Date of registration')}
      ${inp('chassisNumber', 'Chassis number')}${inp('engineNumber', 'Engine number')}${inp('keyStatus', 'Key status')}${inp('rcStatus', 'RC status')}${inp('challan', 'Challan / dues')}${inp('kitStatus', 'Kit status')}${inp('owners', 'Number of owners', 'inputmode="numeric"')}
      ${inp('location', 'Vehicle location (city, state)')}
      ${inp('startPrice', 'Starting price (₹)', 'inputmode="numeric"')}${inp('reservePrice', 'Reserve price (₹)', 'inputmode="numeric"')}${inp('increment', 'Bid increment (₹)', 'inputmode="numeric"')}
      <div class="field full" style="margin-top:-6px"><div class="help">The reserve price is never shown to bidders. Leave it 0 for no reserve.</div></div>
      <div class="field"><label for="v-status">Status</label><select id="v-status" name="status">${['active', 'sold', 'withdrawn'].map((s) => `<option value="${s}"${s === x.status ? ' selected' : ''}>${{ active: 'Active (open for bidding)', sold: 'Sold', withdrawn: 'Withdrawn (hidden)' }[s]}</option>`).join('')}</select></div>
      <div class="field full"><label for="v-description">Description</label><textarea id="v-description" name="description">${esc(x.description)}</textarea></div>
      <div class="field full"><label>Photos</label>${v ? '<div class="imgs" id="imgs"></div>' : ''}<input type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple><div class="help">JPG, PNG or WebP, up to 8 MB each, up to 20 photos per vehicle. The first photo is the cover.</div></div></div>`,
    onSubmit: async (f, fd) => {
      const body = Object.fromEntries([...fd.entries()].filter(([k]) => k !== 'photos'));
      const files = f.elements.photos.files;
      const res = await api(v ? '/admin/vehicles/' + v.id : '/admin/vehicles', { method: v ? 'PUT' : 'POST', body });
      if (files.length) {
        try { await uploadImages(res.vehicle.id, files); } catch (e) { closeModal(); toast('Vehicle saved, but photos failed: ' + e.message, true); go(); return; }
      }
      closeModal(); toast(v ? 'Vehicle saved.' : 'Vehicle added.'); go();
    },
  });
  $('#v-eventId', form).onchange = (e) => { const ev = d.events.find((q) => q.id === e.target.value); const l = $('#v-location', form); if (ev && !l.value) l.value = ev.location; };
  if (v) {
    const paintImgs = () => {
      $('#imgs', form).innerHTML = cur.images.length ? cur.images.map((u, i) => `<div class="im">${i === 0 ? '<span class="cover">Cover</span>' : ''}<img src="${esc(u)}" alt=""><div class="b">${i ? `<button type="button" data-cover="${esc(u)}">Make cover</button>` : ''}<button type="button" data-rm="${esc(u)}">Remove</button></div></div>`).join('') : '<span class="help">No photos yet.</span>';
    };
    paintImgs();
    $('#imgs', form).onclick = async (ev) => {
      const rm = ev.target.closest('[data-rm]'), cv = ev.target.closest('[data-cover]');
      try {
        if (rm) cur = (await api(`/admin/vehicles/${v.id}/images`, { method: 'DELETE', body: { url: rm.dataset.rm } })).vehicle;
        if (cv) cur = (await api(`/admin/vehicles/${v.id}/cover`, { method: 'POST', body: { url: cv.dataset.cover } })).vehicle;
        if (rm || cv) paintImgs();
      } catch (e) { toast(e.message, true); }
    };
  }
}

function importModal(d, defaultEvent) {
  if (!d.events.length) { info('Add an event first', '<p class="sub">Create an event under Events, then import vehicles into it.</p>'); return; }
  const form = formModal({
    title: 'Import vehicles from CSV or Excel', wide: true, submitLabel: 'Import vehicles',
    html: `<div class="note">Upload a CSV or Excel workbook from a bank. Starting price and reserve price are read separately from each vehicle's own row; no shared price is applied. If either price is missing from the file, the vehicle will still import and you can set it later in Vehicles → Edit. Vehicles without a starting price cannot accept bids until you add one. A blank reserve price means no reserve. Category and bid increment defaults apply only to rows without those columns. Photos can be added afterwards.</div>
      <div class="field"><label for="i-ev">Import into event</label><select id="i-ev" name="eventId">${d.events.map((e) => `<option value="${e.id}"${e.id === defaultEvent ? ' selected' : ''}>${esc(e.title)}</option>`).join('')}</select></div>
      <div class="field"><label for="i-cat">Default category</label><select id="i-cat" name="defaultCategory" required><option value="">Choose a category</option>${d.lists.categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select></div>
      <div class="field"><label for="i-increment">Default bid increment (₹)</label><input id="i-increment" name="defaultIncrement" type="number" min="1" step="1" value="1000" required></div>
      <div class="field"><label for="i-f">CSV or Excel file (.csv, .xlsx)</label><input id="i-f" type="file" name="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required></div>
      <button type="button" class="btn btn-sm" id="tpl">Download CSV template</button>`,
    onSubmit: async (f, fd) => {
      const file = f.elements.file.files[0];
      if (!file) throw new Error('Choose a CSV or Excel file.');
      let res;
      if (/\.xlsx$/i.test(file.name)) {
        const upload = new FormData();
        upload.append('file', file); upload.append('eventId', fd.get('eventId'));
        upload.append('defaultCategory', fd.get('defaultCategory'));
        upload.append('defaultIncrement', fd.get('defaultIncrement'));
        const response = await fetch('/api/admin/vehicles/import-xlsx', { method: 'POST', credentials: 'same-origin', body: upload });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Excel import failed.');
        res = data;
      } else {
        const rows = csvToObjects(await file.text());
        rows.forEach((row) => {
          if (!row.category) row.category = fd.get('defaultCategory');
          if (!row.increment) row.increment = fd.get('defaultIncrement');
        });
        res = await api('/admin/vehicles/import', { method: 'POST', body: { eventId: fd.get('eventId'), rows } });
      }
      closeModal(); go();
      if (res.errors.length) info(`Imported ${res.created} vehicle(s), skipped ${res.errors.length}`, `<p class="sub">These rows were skipped. Fix them in your file and import again.</p><ul>${res.errors.slice(0, 30).map((e) => `<li>Row ${e.row}: ${esc(e.error)}</li>`).join('')}</ul>`);
      else toast(`Imported ${res.created} vehicle(s).`);
    },
  });
  $('#tpl', form).onclick = () => {
    const sample = { title: '2019 Maruti Suzuki Swift VDI', make: 'Maruti Suzuki', model: 'Swift VDI', year: '2019', category: 'Cars', fuel: 'Diesel', transmission: 'Manual', km: '62000', color: 'White', registration: 'CG04XX0000', owners: '1', location: 'Raipur, Chhattisgarh', startPrice: '285000', reservePrice: '320000', increment: '2000', description: 'Well maintained, service history available' };
    const csv = CSV_COLS.join(',') + '\n' + CSV_COLS.map((key) => `"${String(sample[key] || '').replace(/"/g, '""')}"`).join(',') + '\n';
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'carauction-x-vehicles-template.csv'; a.click();
  };
}

/* -------------------------------------------------------------- sellers */
pages.sellers = async (main) => {
  const d = await api('/admin/sellers');
  main.innerHTML = `<div class="ph"><h1>Banks / Sellers</h1><div class="acts"><button class="btn btn-dark" id="newS">Add bank / seller</button></div></div>
    <div class="panel tblwrap">${d.sellers.length ? `<table class="tbl"><thead><tr><th>Name</th><th>Type</th><th>Verified badge</th><th></th></tr></thead><tbody>${d.sellers.map((s) => `<tr><td class="t">${esc(s.name)}</td><td>${esc(s.type)}</td><td>${s.verified ? 'Shown' : 'Hidden'}</td><td><div class="acts"><button class="btn btn-sm" data-edit="${s.id}">Edit</button><button class="btn btn-sm btn-danger" data-del="${s.id}">Delete</button></div></td></tr>`).join('')}</tbody></table>` : '<div class="empty"><p>No banks or sellers yet.</p></div>'}</div>`;
  const modalFor = (s) => formModal({
    title: s ? 'Edit bank / seller' : 'Add bank / seller',
    html: `<div class="field"><label for="s-n">Name</label><input id="s-n" name="name" value="${esc(s ? s.name : '')}"></div>
      <div class="field"><label for="s-t">Type</label><select id="s-t" name="type">${opts(d.lists.sellerTypes, s ? s.type : '')}</select></div>
      <div class="field"><label class="switch"><input type="checkbox" name="verified"${!s || s.verified ? ' checked' : ''}><span class="sl"></span>Show "Verified Institution"</label></div>`,
    onSubmit: async (f, fd) => {
      await api(s ? '/admin/sellers/' + s.id : '/admin/sellers', { method: s ? 'PUT' : 'POST', body: { name: fd.get('name'), type: fd.get('type'), verified: fd.get('verified') === 'on' } });
      closeModal(); toast('Saved.'); go();
    },
  });
  $('#newS').onclick = () => modalFor(null);
  main.onclick = async (ev) => {
    const ed = ev.target.closest('[data-edit]'), dl = ev.target.closest('[data-del]');
    if (ed) modalFor(d.sellers.find((x) => x.id === ed.dataset.edit));
    if (dl && await ask('Delete this bank / seller?', 'This cannot be undone. A seller that still has events cannot be deleted.', 'Delete', true)) {
      try { await api('/admin/sellers/' + dl.dataset.del, { method: 'DELETE' }); toast('Deleted.'); go(); } catch (er) { toast(er.message, true); }
    }
  };
};

/* ------------------------------------------------------ filters & lists */
pages.filters = async (main) => {
  const { lists } = await api('/admin/settings');
  const box = (k, title, help) => `<div class="panel pad"><div class="field" style="margin:0"><label for="l-${k}">${title}</label><textarea id="l-${k}" name="${k}" rows="12">${esc(lists[k].join('\n'))}</textarea><div class="help">${help}</div></div></div>`;
  main.innerHTML = `<div class="ph"><h1>Filters &amp; lists</h1></div>
    <div class="note">These lists fill the dropdowns in the admin forms. On the public website, the Category, Bank / Seller and Location filters automatically show only what your events actually use. Write one item per line. Removing an item here does not change existing events or vehicles.</div>
    <form id="lf2"><div class="two">${box('categories', 'Vehicle categories', 'For example Cars, SUVs, Two-wheelers, Commercial.')}${box('locations', 'Locations', 'States or cities used for events.')}${box('sellerTypes', 'Seller types', 'For example Banks, Insurance, Exchange. Shown as a tag on each event.')}</div>
    <div class="acts" style="margin-top:18px"><button class="btn btn-dark" type="submit">Save lists</button></div></form>`;
  $('#lf2').onsubmit = async (e) => {
    e.preventDefault();
    const body = {}; $$('textarea', e.target).forEach((t) => { body[t.name] = t.value.split('\n'); });
    try { await api('/admin/lists', { method: 'PUT', body }); toast('Lists saved.'); } catch (er) { toast(er.message, true); }
  };
};

/* ---------------------------------------------------------------- users */
pages.users = async (main) => {
  const d = await api('/admin/users');
  const completeIdentity = (u) => u.hasIdentityDetails && u.hasAadhaarDocument && u.hasPanDocument;
  const reviewQueue = d.users.filter((u) => u.hasIdentityDetails || u.hasAadhaarDocument || u.hasPanDocument);
  const userRows = d.users.map((u) => {
    const verified = completeIdentity(u) && u.identityVerifiedByAdmin;
    const canApprove = u.identityWaivedByAdmin || verified;
    const status = u.blocked ? '<span class="pill pill-bad">Blocked</span>'
      : u.approved && u.identityWaivedByAdmin ? '<span class="pill pill-live">Approved · identity exception</span>'
        : u.approved ? '<span class="pill pill-live">Approved</span>'
          : verified ? '<span class="pill pill-paused">Verified · awaiting approval</span>'
            : '<span class="pill pill-paused">Waiting for review</span>';
    return `<tr data-admin-search="${esc(`${u.name} ${u.email} ${u.phone}`.toLowerCase())}"><td class="t">${esc(u.name)}</td><td>${esc(u.email)}<div class="m">${esc(u.phone)}</div></td><td>${esc(u.aadhaarMasked || 'Not added')}<div class="m">${esc(u.panMasked || 'Not added')}</div><div class="m">Aadhaar: ${u.hasAadhaarDocument ? 'uploaded' : 'missing'} · PAN: ${u.hasPanDocument ? 'uploaded' : 'missing'}</div></td><td>${u.subscriptionStart && u.subscriptionEnd ? `${esc(u.subscriptionStart)} to ${esc(u.subscriptionEnd)}` : '<span class="m">Not assigned</span>'}<div><button class="link" data-subscription="${esc(u.id)}" data-start="${esc(u.subscriptionStart || '')}" data-end="${esc(u.subscriptionEnd || '')}">Manage dates</button></div></td><td>${inr(u.availableLimit)}<div><button class="link" data-limit="${esc(u.id)}" data-current="${esc(u.availableLimit || 0)}">Manage limit</button></div></td><td>${inr(u.depositBalance)}<div><button class="link" data-deposit="${esc(u.id)}" data-current="${esc(u.depositBalance || 0)}">Manage deposit</button></div></td><td>${fmt(u.createdAt)}</td><td class="num">${u.bids}</td><td>${status}</td><td><div class="acts">${!u.approved && canApprove ? `<button class="btn btn-sm btn-dark" data-u="${esc(u.id)}" data-k="approved" data-v="1">Approve</button>` : ''}${!(u.hasIdentityDetails && u.hasAadhaarDocument && u.hasPanDocument) && !u.identityWaivedByAdmin ? `<button class="btn btn-sm btn-dark" data-waive="${esc(u.id)}">${u.approved ? 'Allow' : 'Approve'} without identity</button>` : ''}${u.identityWaivedByAdmin ? `<button class="btn btn-sm" data-waive="${esc(u.id)}" data-v="0">Require identity</button>` : ''}<button class="btn btn-sm ${u.blocked ? '' : 'btn-danger'}" data-u="${esc(u.id)}" data-k="blocked" data-v="${u.blocked ? 0 : 1}">${u.blocked ? 'Unblock' : 'Block'}</button></div></td></tr>`;
  }).join('');
  main.innerHTML = `<div class="ph"><h1>Users</h1></div>
    <div class="note">Every new account waits for admin approval. Review the submitted identity details and both documents below before marking them verified and approving the user. An admin may explicitly approve an exception for a user with incomplete identity details.</div>
    <div class="field" style="max-width:440px;margin:18px 0"><label for="adminUserSearch">Search users by name, email, or phone</label><input id="adminUserSearch" type="search" placeholder="Type a name, email, or phone number"></div>
    <h2 class="sec2">Identity review</h2>
    <div class="panel tblwrap">${reviewQueue.length ? `<table class="tbl"><thead><tr><th>User</th><th>Submitted details</th><th>Documents</th><th>Review status</th><th></th></tr></thead><tbody>${reviewQueue.map((u) => `<tr data-admin-search="${esc(`${u.name} ${u.email} ${u.phone}`.toLowerCase())}"><td class="t">${esc(u.name)}<div class="m">${esc(u.email)}</div></td><td>${esc(u.aadhaarMasked || 'Aadhaar not added')}<div class="m">${esc(u.panMasked || 'PAN not added')}</div></td><td><span class="pill ${u.hasAadhaarDocument ? 'pill-live' : 'pill-paused'}">Aadhaar ${u.hasAadhaarDocument ? 'uploaded' : 'missing'}</span><div style="margin-top:5px"><span class="pill ${u.hasPanDocument ? 'pill-live' : 'pill-paused'}">PAN ${u.hasPanDocument ? 'uploaded' : 'missing'}</span></div></td><td>${u.identityVerifiedByAdmin ? `<span class="pill pill-live">Verified</span><div class="m">${u.identityVerifiedAt ? fmt(u.identityVerifiedAt) : ''}</div>` : '<span class="pill pill-paused">Needs review</span>'}</td><td><button class="btn btn-sm btn-dark" data-review-id="${esc(u.id)}">Review details &amp; documents</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty"><p>No identity submissions to review yet.</p></div>'}</div>
    <h2 class="sec2">All users</h2>
    <div class="panel tblwrap">${userRows ? `<table class="tbl"><thead><tr><th>Name</th><th>Contact</th><th>Identity</th><th>Subscription</th><th>Available bid limit</th><th>Deposit left</th><th>Joined</th><th class="num">Bids</th><th>Status</th><th></th></tr></thead><tbody>${userRows}</tbody></table>` : '<div class="empty"><p>No registered users yet.</p></div>'}</div>`;
  $('#adminUserSearch').addEventListener('input', (ev) => {
    const query = ev.target.value.trim().toLowerCase();
    $$('[data-admin-search]', main).forEach((row) => { row.hidden = !row.dataset.adminSearch.includes(query); });
  });
  main.onclick = async (ev) => {
    const waiver = ev.target.closest('[data-waive]');
    if (waiver) {
      try {
        await api('/admin/users/' + waiver.dataset.waive, { method: 'PUT', body: { allowWithoutIdentity: waiver.dataset.v !== '0' } });
        toast(waiver.dataset.v === '0' ? 'Identity documents are required again.' : 'Identity exception approved.'); go();
      } catch (er) { toast(er.message, true); }
      return;
    }
    const review = ev.target.closest('[data-review-id]');
    if (review) {
      try {
        const id = review.dataset.reviewId;
        const user = d.users.find((u) => u.id === id);
        const details = user?.hasIdentityDetails ? await api('/admin/users/' + id + '/identifiers') : {};
        const canVerify = completeIdentity(user);
        const identityPanel = `<div class="profile-grid"><div><small>Aadhaar number</small><b>${esc(details.aadhaar || 'Not submitted')}</b></div><div><small>PAN number</small><b>${esc(details.pan || 'Not submitted')}</b></div></div><div class="profile-grid" style="margin-top:12px"><div><small>Aadhaar document</small>${user?.hasAadhaarDocument ? `<a target="_blank" rel="noopener" href="/api/admin/users/${encodeURIComponent(id)}/documents/aadhaar">Open uploaded Aadhaar</a><label class="m" style="display:block;margin-top:8px"><input type="checkbox" data-identity-check="aadhaar"> I checked this document against the entered details</label>` : '<span class="m">Not uploaded</span>'}</div><div><small>PAN document</small>${user?.hasPanDocument ? `<a target="_blank" rel="noopener" href="/api/admin/users/${encodeURIComponent(id)}/documents/pan">Open uploaded PAN</a><label class="m" style="display:block;margin-top:8px"><input type="checkbox" data-identity-check="pan"> I checked this document against the entered details</label>` : '<span class="m">Not uploaded</span>'}</div></div>${user?.identityVerifiedByAdmin ? `<p class="sub" style="margin-top:14px">Verified ${user.identityVerifiedAt ? `on ${esc(fmt(user.identityVerifiedAt))}` : ''}.</p>` : canVerify ? '<p class="sub" style="margin-top:14px">Open both documents, compare them with the numbers above, then tick both boxes to verify.</p>' : '<p class="sub" style="margin-top:14px">Both identity numbers and both documents are required before verification.</p>'}`;
        info('Review bidder identity', identityPanel, canVerify && !user.identityVerifiedByAdmin ? { label: 'Verify details and documents', onClick: async () => { try { await api('/admin/users/' + id + '/identity-review', { method: 'PUT', body: { verified: true } }); closeModal(); toast('Identity verified. You can now approve this user.'); go(); } catch (er) { toast(er.message, true); } } } : null);
      } catch (er) { toast(er.message, true); }
      return;
    }
    const sub = ev.target.closest('[data-subscription]');
    if (sub) {
      const id = sub.dataset.subscription;
      formModal({ title: 'Manage subscription period', submitLabel: 'Save dates', html: `<p class="sub">Users can bid only while today's date is within this period. Clear both dates to remove access.</p><div class="field"><label for="sub-start">Starts</label><input id="sub-start" name="subscriptionStart" type="date" value="${esc(sub.dataset.start)}"></div><div class="field"><label for="sub-end">Ends</label><input id="sub-end" name="subscriptionEnd" type="date" value="${esc(sub.dataset.end)}"></div>`, onSubmit: async (_form, fd) => { await api('/admin/users/' + id, { method: 'PUT', body: { subscriptionStart: fd.get('subscriptionStart'), subscriptionEnd: fd.get('subscriptionEnd') } }); closeModal(); toast('Subscription dates saved.'); go(); } });
      return;
    }
    const limit = ev.target.closest('[data-limit]');
    if (limit) {
      const id = limit.dataset.limit;
      formModal({ title: 'Manage available bid limit', submitLabel: 'Save balance', html: `<p class="sub">This is the user’s remaining bid balance. The winning amount is deducted automatically when an auction is finalized. Set to zero to stop further bidding.</p><div class="field"><label for="availableLimit">Available balance in rupees</label><input id="availableLimit" name="availableLimit" type="number" min="0" max="10000000000" step="1" value="${esc(limit.dataset.current)}" required></div>`, onSubmit: async (_form, fd) => { await api('/admin/users/' + id, { method: 'PUT', body: { availableLimit: Number(fd.get('availableLimit')) } }); closeModal(); toast('Available bid balance saved.'); go(); } });
      return;
    }
    const deposit = ev.target.closest('[data-deposit]');
    if (deposit) {
      const id = deposit.dataset.deposit;
      formModal({ title: 'Manage security deposit', submitLabel: 'Record adjustment', html: `<p class="sub">Current deposit left: ${inr(deposit.dataset.current)}. Add funds after receiving payment, or deduct funds for a verified withdrawal or suspicious activity. Every adjustment requires a reason and is recorded in admin activity.</p><div class="field"><label for="deposit-action">Adjustment</label><select id="deposit-action" name="action"><option value="credit">Add deposit received</option><option value="deduct">Deduct / forfeit deposit</option></select></div><div class="field"><label for="deposit-amount">Amount in rupees</label><input id="deposit-amount" name="amount" type="number" min="1" max="10000000000" step="1" required></div><div class="field"><label for="deposit-reason">Reason</label><input id="deposit-reason" name="reason" maxlength="240" placeholder="Payment received, bidder backed out, etc." required></div>`, onSubmit: async (_form, fd) => { await api('/admin/users/' + id + '/deposit', { method: 'PUT', body: Object.fromEntries(fd) }); closeModal(); toast('Deposit adjustment recorded.'); go(); } });
      return;
    }
    const b = ev.target.closest('[data-u]'); if (!b) return;
    try { await api('/admin/users/' + b.dataset.u, { method: 'PUT', body: { [b.dataset.k]: b.dataset.v === '1' } }); toast('User updated.'); go(); } catch (er) { toast(er.message, true); }
  };
};

/* ----------------------------------------------------------------- bids */
pages.bids = async (main) => {
  const d = await api('/admin/bids');
  main.innerHTML = `<div class="ph"><h1>Bids</h1></div><div class="note" id="bidsNote">Showing the latest 300 bids. Search to find bids by vehicle, bank / seller, event, or bidder. Remove a bid only if it is fake or entered by mistake.</div>
    <div class="field" style="max-width:480px;margin:18px 0"><label for="adminBidSearch">Search bids</label><input id="adminBidSearch" type="search" placeholder="Vehicle, bank / seller, event, bidder, or email"></div>
    <div class="panel tblwrap" id="adminBidResults">${renderBids(d.bids)}</div>`;
  function renderBids(bids) {
    return bids.length ? `<table class="tbl"><thead><tr><th>When</th><th>Vehicle</th><th>Bank / seller</th><th>Event</th><th>Bidder</th><th class="num">Amount</th><th></th></tr></thead><tbody>${bids.map((b) => `<tr><td>${fmt(b.at)}</td><td>${esc(b.vehicle)}</td><td>${esc(b.seller || '—')}</td><td>${esc(b.event || '—')}</td><td>${esc(b.user)}<div class="m">${esc(b.email)}</div></td><td class="num t">${inr(b.amount)}</td><td><button class="btn btn-sm btn-danger" data-rm="${esc(b.id)}">Remove</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty"><p>No matching bids found.</p></div>';
  }
  let searchTimer, searchSequence = 0;
  $('#adminBidSearch').addEventListener('input', (ev) => {
    clearTimeout(searchTimer);
    const query = ev.target.value.trim();
    searchTimer = setTimeout(async () => {
      const sequence = ++searchSequence;
      try {
        const result = await api('/admin/bids' + (query ? '?search=' + encodeURIComponent(query) : ''));
        if (sequence !== searchSequence) return;
        $('#adminBidResults').innerHTML = renderBids(result.bids);
        $('#bidsNote').textContent = query ? `Found ${result.bids.length} matching bid${result.bids.length === 1 ? '' : 's'} across all bid history.` : 'Showing the latest 300 bids. Search to find bids by vehicle, bank / seller, event, or bidder.';
      } catch (er) { toast(er.message, true); }
    }, 250);
  });
  main.onclick = async (ev) => {
    const b = ev.target.closest('[data-rm]'); if (!b) return;
    if (!(await ask('Remove this bid?', 'The bid will be deleted permanently.', 'Remove bid', true))) return;
    try { await api('/admin/bids/' + b.dataset.rm, { method: 'DELETE' }); toast('Bid removed.'); go(); } catch (er) { toast(er.message, true); }
  };
};

/* --------------------------------------------------------- admin activity */
const activityFieldLabels = {
  title: 'Title', name: 'Name', email: 'Email', phone: 'Contact number', sellerId: 'Bank / seller', location: 'Location',
  categories: 'Categories', description: 'Description', start: 'Start time', end: 'End time', published: 'Shown on website',
  paused: 'Auction paused', eventId: 'Event', status: 'Status', make: 'Make', model: 'Model', year: 'Year', category: 'Category',
  fuel: 'Fuel type', transmission: 'Transmission', km: 'Odometer (km)', color: 'Colour', registration: 'Registration number',
  owners: 'Number of owners', startPrice: 'Starting price', reservePrice: 'Reserve price', increment: 'Bid increment',
  approved: 'Bidder approval', blocked: 'Account access', biddingEnabled: 'Bidding', requireApproval: 'Manual approval for new bidders',
  antiSnipeMinutes: 'Auction extension (minutes)', defaultLayout: 'Events layout', showMyWins: 'Show My Wins',
  advisoryEnabled: 'Advisory banner', advisory: 'Advisory message', terms: 'Terms and conditions', privacy: 'Privacy policy',
  excludedUserIds: 'Bidders excluded from this event', photos: 'Photos', url: 'Photo',
};
const readableField = (key) => activityFieldLabels[key] || String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
function activityAction(a, refs) {
  const path = String(a.path || '').split('?')[0];
  const parts = path.split('/').filter(Boolean).slice(2);
  const [resource, id, subresource, detail] = parts;
  const collection = { events: 'event', vehicles: 'vehicle', users: 'bidder account', sellers: 'bank / seller', admins: 'admin account', bids: 'bid', settings: 'settings', lists: 'lists' };
  const kind = collection[resource] || 'site';
  const target = (id && refs[resource] ? refs[resource].get(id) : '') || a.changes?.title || (resource === 'admins' ? a.changes?.name : '');
  const name = target ? ` “${target}”` : '';
  if (resource === 'vehicles' && subresource === 'images') return `Vehicle photos updated${name}`;
  if (resource === 'vehicles' && subresource === 'cover') return `Vehicle cover photo changed${name}`;
  if (resource === 'users' && subresource === 'identifiers') return 'Viewed bidder identity details';
  if (resource === 'users' && subresource === 'documents') return `Viewed ${detail === 'aadhaar' ? 'Aadhaar' : 'PAN'} document`;
  if (resource === 'users' && subresource) return 'Bidder account updated';
  if (resource === 'settings') return 'Website settings updated';
  if (resource === 'lists') return 'Website lists updated';
  if (a.method === 'POST') return `${kind[0].toUpperCase() + kind.slice(1)} added${name}`;
  if (a.method === 'PUT' || a.method === 'PATCH') return `${kind[0].toUpperCase() + kind.slice(1)} updated${name}`;
  if (a.method === 'DELETE') return `${kind[0].toUpperCase() + kind.slice(1)} removed${name}`;
  return `${kind[0].toUpperCase() + kind.slice(1)} viewed`;
}
function activityValue(key, value, refs) {
  if (value == null || value === '') return 'Not provided';
  if (typeof value === 'boolean') {
    if (key === 'approved') return value ? 'Approved' : 'Waiting for approval';
    if (key === 'blocked') return value ? 'Blocked' : 'Active';
    if (key === 'published') return value ? 'Visible on website' : 'Hidden from website';
    if (key === 'paused') return value ? 'Paused' : 'Running';
    return value ? 'On' : 'Off';
  }
  if (Array.isArray(value)) {
    if (key === 'photos' || key === 'images') return `${value.length} photo${value.length === 1 ? '' : 's'}`;
    const list = value.map((item) => typeof item === 'string' && key === 'excludedUserIds' ? refs.users.get(item) || 'Bidder account' : String(item)).filter(Boolean);
    return list.length ? list.join(', ') : 'None';
  }
  if (typeof value === 'object') return Object.entries(value).map(([k, v]) => `${readableField(k)}: ${activityValue(k, v, refs)}`).join('; ');
  if (['sellerId', 'eventId'].includes(key)) {
    const list = key === 'sellerId' ? refs.sellers : refs.events;
    return list.get(String(value)) || 'Associated record';
  }
  if (['start', 'end'].includes(key) && Number.isFinite(Date.parse(value))) return fmt(value);
  if (/price|amount/i.test(key) && Number.isFinite(Number(value))) return inr(value);
  if (key === 'status') return ({ active: 'Active', sold: 'Sold', withdrawn: 'Withdrawn' })[value] || String(value);
  if (key === 'defaultLayout') return value === 'cards' ? 'Cards' : 'Table';
  if (key === 'url' || (typeof value === 'string' && value.startsWith('/uploads/'))) return 'Photo file';
  return String(value);
}
function activityChanges(changes, refs) {
  if (!changes || !Object.keys(changes).length) return '<span class="m">No form details were submitted for this action.</span>';
  return `<ul class="activity-changes">${Object.entries(changes).map(([key, value]) => `<li><b>${esc(readableField(key))}:</b> ${esc(activityValue(key, value, refs))}</li>`).join('')}</ul>`;
}
pages.activity = async (main) => {
  const [{ activity }, { events }, { sellers }, { users }, { vehicles }, { admins }] = await Promise.all([
    api('/admin/activity?limit=500'), api('/admin/events'), api('/admin/sellers'), api('/admin/users'), api('/admin/vehicles'), api('/admin/admins'),
  ]);
  const refs = {
    events: new Map(events.map((item) => [item.id, item.title])),
    sellers: new Map(sellers.map((item) => [item.id, item.name])),
    users: new Map(users.map((item) => [item.id, item.name])),
    vehicles: new Map(vehicles.map((item) => [item.id, item.title])),
    admins: new Map(admins.map((item) => [item.id, item.name])), bids: new Map(),
  };
  main.innerHTML = `<div class="ph"><h1>Admin activity</h1></div>
    <div class="note">Successful changes made in the admin panel. Passwords and other credentials are never recorded. Showing up to the latest 500 actions.</div>
    <div class="panel tblwrap">${activity.length ? `<table class="tbl"><thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Submitted changes</th></tr></thead><tbody>${activity.map((a) => {
      return `<tr><td>${fmt(a.at)}</td><td class="t">${esc(a.adminName)}<div class="m">${esc(a.adminEmail)}</div></td><td>${esc(activityAction(a, refs))}</td><td><details><summary>View details</summary>${activityChanges(a.changes, refs)}</details></td></tr>`;
    }).join('')}</tbody></table>` : '<div class="empty"><p>No admin changes recorded yet.</p></div>'}</div>`;
};

/* ------------------------------------------------------------- settings */
pages.settings = async (main) => {
  const [{ settings: s }, { admins }] = await Promise.all([api('/admin/settings'), api('/admin/admins')]);
  const sw = (name, label, on) => `<div class="field"><label class="switch"><input type="checkbox" name="${name}"${on ? ' checked' : ''}><span class="sl"></span>${label}</label></div>`;
  main.innerHTML = `<div class="ph"><h1>Settings</h1></div>
    <form id="sf" class="panel pad" novalidate><div class="form-grid">
      <div class="field"><label for="s-lay">Default layout for the events directory</label><select id="s-lay" name="defaultLayout"><option value="table"${s.defaultLayout === 'table' ? ' selected' : ''}>Table view</option><option value="cards"${s.defaultLayout === 'cards' ? ' selected' : ''}>Cards</option></select></div>
      <div class="field full"><label for="s-adv">Official advisory banner text</label><textarea id="s-adv" name="advisory" rows="2">${esc(s.advisory)}</textarea></div>
      <div>${sw('advisoryEnabled', 'Show the advisory banner', s.advisoryEnabled)}${sw('biddingEnabled', 'Bidding is on (site-wide switch)', s.biddingEnabled)}</div>
      <div>${sw('showMyWins', 'Show the "My Wins" tab', s.showMyWins)}<p class="help">New bidder accounts always require admin approval.</p></div>
      <div class="field"><label for="s-snipe">Extend the auction when a bid arrives near the end (minutes)</label><input id="s-snipe" name="antiSnipeMinutes" type="number" min="0" max="60" value="${s.antiSnipeMinutes}"><div class="help">If a bid comes in during the last N minutes, the event end time moves to N minutes from that bid. Use 0 to turn this off.</div></div>
      <div class="field"><label for="s-deposit">Required security deposit (rupees)</label><input id="s-deposit" name="requiredDepositAmount" type="number" min="0" max="10000000000" step="1" value="${s.requiredDepositAmount}"><div class="help">Shown to bidders as the required deposit. An admin must record payment before a user has deposit balance.</div></div>
      <div class="field"><label for="s-reissue-fee">Bid limit reissue fee (rupees)</label><input id="s-reissue-fee" name="limitReissueFee" type="number" min="0" max="10000000000" step="1" value="${s.limitReissueFee}"><div class="help">Shown to users who have exhausted their bid balance. Set 0 if the fee has not been decided.</div></div>
      <div class="field full"><label for="s-terms">Terms and conditions</label><textarea id="s-terms" name="terms" rows="6">${esc(s.terms)}</textarea></div>
      <div class="field full"><label for="s-priv">Privacy policy</label><textarea id="s-priv" name="privacy" rows="6">${esc(s.privacy)}</textarea></div></div>
      <button class="btn btn-dark" type="submit">Save settings</button></form>
    <h2 class="sec2">Admin users</h2>
    <div class="panel pad">
      <p class="sub">Each admin has their own login and full access to this panel.</p>
      <div class="tblwrap"><table class="tbl"><thead><tr><th>Name</th><th>Email</th><th>Added</th><th></th></tr></thead><tbody>${admins.map((a) => `<tr><td class="t">${esc(a.name)}${a.id === me.id ? ' (you)' : ''}</td><td>${esc(a.email)}</td><td>${esc(new Date(a.createdAt).toLocaleDateString())}</td><td>${a.id === me.id ? '' : `<button class="btn btn-sm btn-danger" data-remove-admin="${esc(a.id)}">Remove</button>`}</td></tr>`).join('')}</tbody></table></div>
      <h3 class="sec2">Add an admin</h3>
      <form id="af" class="form-grid" novalidate><div class="field"><label for="a-name">Name</label><input id="a-name" name="name" required></div><div class="field"><label for="a-email">Email</label><input id="a-email" name="email" type="email" required></div><div class="field"><label for="a-pass">Temporary password</label><input id="a-pass" name="password" type="password" minlength="8" required><div class="help">At least 8 characters. Share it securely; the new admin can change it after logging in.</div></div><div class="field" style="align-self:end"><button class="btn btn-dark" type="submit">Add admin</button><p class="err" id="aErr" role="alert"></p></div></form>
    </div>
    <h2 class="sec2">Change admin password</h2>
    <form id="pf" class="panel pad" style="max-width:460px" novalidate><div class="field"><label for="p-c">Current password</label><input id="p-c" name="current" type="password" autocomplete="current-password"></div>
      <div class="field"><label for="p-n">New password</label><input id="p-n" name="next" type="password" autocomplete="new-password"><div class="help">At least 8 characters.</div></div><button class="btn btn-dark" type="submit">Change password</button></form>`;
  $('#sf').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target), body = {};
    for (const [k, v] of fd.entries()) body[k] = v;
    ['advisoryEnabled', 'biddingEnabled', 'showMyWins'].forEach((k) => { body[k] = fd.get(k) === 'on'; });
    ['requiredDepositAmount', 'limitReissueFee'].forEach((k) => { body[k] = fd.get(k); });
    try { await api('/admin/settings', { method: 'PUT', body }); toast('Settings saved.'); } catch (er) { toast(er.message, true); }
  };
  $('#pf').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/auth/change-password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); e.target.reset(); toast('Password changed.'); } catch (er) { toast(er.message, true); }
  };
  $('#af').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', e.target); btn.disabled = true; $('#aErr').textContent = '';
    try { await api('/admin/admins', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast('Admin added.'); await pages.settings(main); }
    catch (er) { $('#aErr').textContent = er.message; btn.disabled = false; }
  };
  $$('[data-remove-admin]').forEach((b) => b.onclick = async () => {
    if (!(await ask('Remove this admin?', 'They will lose access to the admin panel immediately.', 'Remove admin', true))) return;
    try { await api('/admin/admins/' + encodeURIComponent(b.dataset.removeAdmin), { method: 'DELETE' }); toast('Admin removed.'); await pages.settings(main); }
    catch (er) { toast(er.message, true); }
  });
};

start();
})();
