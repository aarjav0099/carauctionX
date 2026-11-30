(() => {
'use strict';

/* ------------------------------------------------------------- utilities */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
const fmt = (iso) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const km = (n) => (n != null && n !== '' ? Number(n).toLocaleString('en-IN') + ' km' : '');
const PLACEHOLDER = '/img/placeholder.svg';

const P = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  car: '<path d="M3 17h18M4 13l2-6h12l2 6v4H4z"/><circle cx="8" cy="17" r="1.6"/><circle cx="16" cy="17" r="1.6"/>',
  building: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-4h4v4"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
};
const icon = (n, size = 16) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n]}</svg>`;

const LABEL = { live: 'Live Now', upcoming: 'Upcoming', closed: 'Closed', paused: 'Paused' };
const pill = (st) => `<span class="pill pill-${st}">${st === 'live' ? '<i class="dot"></i>' : ''}${LABEL[st] || st}</span>`;

function left(end) {
  let s = Math.floor((Date.parse(end) - Date.now()) / 1000);
  if (s <= 0) return 'Ended';
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60); s %= 60;
  if (d > 0) return `${d}d ${h}h left`;
  if (h > 0) return `${h}h ${m}m left`;
  return `${m}m ${s}s left`;
}
const leftBadge = (e) => (e.status === 'live' || e.status === 'paused' ? `<span class="left" data-left="${esc(e.end)}">${icon('bolt', 11)} ${left(e.end)}</span>` : '');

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

function modal(html) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="overlay"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); };
  document.addEventListener('keydown', onKey);
  $('.overlay', root).addEventListener('mousedown', (e) => { if (e.target.classList.contains('overlay')) close(); });
  const first = $('input, button', root); if (first) first.focus();
  return { el: $('.modal', root), close };
}
function ask(title, text, okLabel) {
  return new Promise((resolve) => {
    const m = modal(`<h2>${esc(title)}</h2><p class="sub">${esc(text)}</p><div class="row-btns"><button class="btn" id="no">Cancel</button><button class="btn btn-dark" id="yes">${esc(okLabel)}</button></div>`);
    $('#no', m.el).onclick = () => { m.close(); resolve(false); };
    $('#yes', m.el).onclick = () => { m.close(); resolve(true); };
  });
}

/* ------------------------------------------------------------------ state */
const S = { cfg: {}, me: null, events: [], f: { q: '', category: '', seller: '', location: '', tab: 'all' }, sort: { key: 'default', dir: 1 }, layout: '', meTab: 'wins' };
try { S.layout = localStorage.getItem('ksab_layout') || ''; } catch { /* ignore */ }
const app = $('#app');
let timers = [], cleanups = [];
const every = (fn, ms) => timers.push(setInterval(fn, ms));
const clearTimers = () => { timers.forEach(clearInterval); timers = []; cleanups.forEach((f) => f()); cleanups = []; };
setInterval(() => { $$('[data-left]').forEach((el) => { el.innerHTML = `${icon('bolt', 11)} ${left(el.dataset.left)}`; }); }, 1000);

/* ----------------------------------------------------------------- header */
function renderHeader() {
  const name = S.cfg.siteName || 'CarAuction X';
  const [a, ...r] = name.split(' ');
  $('#logo').innerHTML = `<b>${esc(a)}</b>${r.length ? ' ' + esc(r.join(' ')) : ''}`;
  $('#copy').innerHTML = `&copy; <b>${esc(a)}</b>${r.length ? ' ' + esc(r.join(' ')) : ''}`;
  document.title = name + ' | Vehicle auctions';
  $('#nav').innerHTML = `<a href="#/">Events</a>${S.me ? '<a href="#/me">My bids</a><a href="#/profile">My profile</a>' : ''}`;
  $('#acct').innerHTML = S.me
    ? `<span class="who">${esc(S.me.name)}</span>${S.me.role === 'admin' ? '<a class="link" href="/admin/">Admin</a>' : ''}<button class="link" id="logout">Log out</button>`
    : '<button class="link" id="openAuth">Log in / Sign up</button>';
}
$('#acct').addEventListener('click', async (e) => {
  if (e.target.id === 'openAuth') openAuth('login');
  if (e.target.id === 'logout') { await api('/auth/logout', { method: 'POST' }); S.me = null; renderHeader(); toast('You are logged out.'); route(); }
});

function openAuth(mode, after) {
  const signup = mode === 'signup';
  const m = modal(`
    <h2>${signup ? 'Create your account' : 'Log in'}</h2>
    <p class="sub">${signup ? 'Register once to place bids on any event.' : 'Log in to place bids and see your wins.'}</p>
    <form id="authForm" novalidate>
      ${signup ? '<div class="field"><label for="a-name">Full name</label><input id="a-name" name="name" autocomplete="name"></div>' : ''}
      <div class="field"><label for="a-email">Email</label><input id="a-email" name="email" type="email" autocomplete="email"></div>
      ${signup ? '<div class="field"><label for="a-phone">Mobile number (required)</label><input id="a-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" required><div class="help">Required so we can contact you if you win. Your number may be shared with the event bank for winner follow-up.</div></div>' : ''}
      <div class="field"><label for="a-pw">Password</label><input id="a-pw" name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" placeholder="${signup ? 'At least 8 characters' : ''}"></div>
      <p class="err" id="authErr" role="alert"></p>
      <button class="btn btn-dark btn-block" type="submit">${signup ? 'Create account' : 'Log in'}</button>
    </form>
    <p class="switchline">${signup ? 'Already registered?' : 'New here?'} <button class="link" id="swap">${signup ? 'Log in' : 'Create an account'}</button></p>`);
  $('#swap', m.el).onclick = () => openAuth(signup ? 'login' : 'signup', after);
  $('#authForm', m.el).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = Object.fromEntries(new FormData(ev.target));
    const btn = $('button[type=submit]', m.el); btn.disabled = true;
    try {
      const d = await api(signup ? '/auth/signup' : '/auth/login', { method: 'POST', body: fd });
      S.me = d.user; m.close(); renderHeader();
      toast(signup ? 'Account created. Complete your profile to request bidding access.' : 'Welcome back, ' + d.user.name + '.');
      if (after) after(); else if (signup) location.hash = '#/profile'; else route();
    } catch (e) { $('#authErr', m.el).textContent = e.message; btn.disabled = false; }
  });
}

/* ------------------------------------------------------------------ router */
async function route() {
  clearTimers();
  const [name, id] = location.hash.replace(/^#\/?/, '').split('/');
  try {
    if (!name) await viewDirectory();
    else if (name === 'event') await viewEvent(id);
    else if (name === 'vehicle') await viewVehicle(id);
    else if (name === 'me') await viewMe();
    else if (name === 'profile') await viewProfile(id === 'edit');
    else if (name === 'terms' || name === 'privacy') viewPage(name);
    else await viewDirectory();
  } catch (e) {
    app.innerHTML = `<div class="empty"><h2>${e.status === 404 ? 'We could not find that page' : 'This page did not load'}</h2><p>${esc(e.message)}</p><a class="btn btn-dark" href="#/">Back to events</a></div>`;
  }
}
let lastHash = null;
window.addEventListener('hashchange', () => { if (location.hash !== lastHash) window.scrollTo(0, 0); lastHash = location.hash; route(); });

const advisoryHtml = () => (S.cfg.advisory ? `<div class="advisory">${icon('shield', 20)}<span><b>Official Advisory:</b> ${esc(S.cfg.advisory)}</span></div>` : '');

/* --------------------------------------------------------------- directory */
async function loadEvents() { S.events = (await api('/events')).events; }

const statusWeight = { live: 0, paused: 1, upcoming: 2, closed: 3 };
const SORTS = {
  default: (a, b) => statusWeight[a.status] - statusWeight[b.status] || Date.parse(a.start) - Date.parse(b.start),
  title: (a, b) => a.title.localeCompare(b.title),
  seller: (a, b) => a.seller.name.localeCompare(b.seller.name),
  start: (a, b) => Date.parse(a.start) - Date.parse(b.start),
  end: (a, b) => Date.parse(a.end) - Date.parse(b.end),
  location: (a, b) => a.location.localeCompare(b.location),
  vehicles: (a, b) => a.vehicleCount - b.vehicleCount,
};
const inTab = (e, tab) => tab === 'all' || (tab === 'live' ? e.status === 'live' || e.status === 'paused' : e.status === tab);
function matches(e) {
  const f = S.f, q = f.q.trim().toLowerCase();
  if (q && ![e.title, e.seller.name, e.location, ...e.tags].join(' ').toLowerCase().includes(q)) return false;
  if (f.category && !e.categories.includes(f.category)) return false;
  if (f.seller && e.seller.id !== f.seller) return false;
  if (f.location && e.location !== f.location) return false;
  return true;
}
const effectiveLayout = () => (window.innerWidth < 1100 ? 'cards' : S.layout);

async function viewDirectory() {
  await loadEvents();
  let profile = null;
  if (S.me) { try { profile = (await api('/me/profile')).profile; } catch { /* profile summary is optional */ } }
  if (!S.layout) S.layout = S.cfg.defaultLayout || 'table';
  app.innerHTML = `
    ${profile ? `<section class="panel profile-summary"><div><b>${esc(profile.name)}</b><span>${esc(profile.email)} · ${esc(profile.phone || 'No phone number')}</span><span>Aadhaar ${esc(profile.aadhaarMasked || 'Not added')} · PAN ${esc(profile.panMasked || 'Not added')}</span></div><div><b>Subscription</b><span>${profile.subscriptionStart ? `${esc(profile.subscriptionStart)} to ${esc(profile.subscriptionEnd)}` : 'No active period assigned'}</span><a class="link" href="#/profile">View profile and details</a></div></section>` : ''}
    ${advisoryHtml()}
    <section class="page-head">
      <div><h1>Auction Events Directory</h1><p class="sub">Explore scheduled bank auctions, repossessed vehicle events, and live bidding sessions across India.</p></div>
      <div class="layout-switch"><span>Layout:</span><div class="seg" id="seg">
        <button data-layout="table">${icon('list')} Table View</button><button data-layout="cards">${icon('grid')} Cards</button></div></div>
    </section>
    <section class="stats" id="stats"></section>
    <section class="panel filters">
      <div class="fline">
        <label class="search">${icon('search', 18)}<input id="q" type="search" placeholder="Search by event title, bank/seller, location, or vehicle category..." aria-label="Search events" value="${esc(S.f.q)}"></label>
        <select id="fCat" aria-label="Category"></select><select id="fSeller" aria-label="Bank or seller"></select><select id="fLoc" aria-label="Location"></select>
      </div>
      <div class="tabs" id="tabs"></div>
    </section>
    <section id="list"></section>`;
  paintDirectory(true);
  $('#q').addEventListener('input', (e) => { S.f.q = e.target.value; paintDirectory(); });
  $('#fCat').onchange = (e) => { S.f.category = e.target.value; paintDirectory(); };
  $('#fSeller').onchange = (e) => { S.f.seller = e.target.value; paintDirectory(); };
  $('#fLoc').onchange = (e) => { S.f.location = e.target.value; paintDirectory(); };
  $('#seg').onclick = (e) => {
    const b = e.target.closest('[data-layout]'); if (!b) return;
    S.layout = b.dataset.layout; try { localStorage.setItem('ksab_layout', S.layout); } catch { /* ignore */ }
    paintDirectory();
  };
  $('#tabs').onclick = (e) => {
    const b = e.target.closest('[data-tab]'); if (!b) return;
    if (b.dataset.tab === 'wins') { if (!S.me) return openAuth('login', () => { location.hash = '#/me'; }); S.meTab = 'wins'; location.hash = '#/me'; return; }
    S.f.tab = b.dataset.tab; paintDirectory();
  };
  $('#list').onclick = (e) => {
    const th = e.target.closest('[data-sort]');
    if (th) { const k = th.dataset.sort; S.sort = S.sort.key === k ? { key: k, dir: -S.sort.dir } : { key: k, dir: 1 }; paintDirectory(); }
    if (e.target.closest('#clear')) { S.f = { q: '', category: '', seller: '', location: '', tab: 'all' }; $('#q').value = ''; paintDirectory(); }
  };
  let wasCards = effectiveLayout() === 'cards';
  const onResize = () => { const c = effectiveLayout() === 'cards'; if (c !== wasCards) { wasCards = c; if (location.hash === '' || location.hash === '#/') paintDirectory(); } };
  window.addEventListener('resize', onResize);
  cleanups.push(() => window.removeEventListener('resize', onResize));
  every(async () => { try { await loadEvents(); paintDirectory(true); } catch { /* ignore */ } }, 30000);
}

function fillSelect(el, allLabel, pairs, current) {
  el.innerHTML = `<option value="">${esc(allLabel)}</option>` + pairs.map(([v, l]) => `<option value="${esc(v)}"${v === current ? ' selected' : ''}>${esc(l)}</option>`).join('');
}

function paintDirectory(refreshOptions) {
  if (!$('#list')) return;
  const ev = S.events;
  const live = ev.filter((e) => e.status === 'live').length;
  const vehicles = ev.reduce((n, e) => n + e.vehicleCount, 0);
  const sellers = new Set(ev.map((e) => e.seller.id)).size;
  const locs = new Set(ev.map((e) => e.location).filter(Boolean)).size;
  $('#stats').innerHTML = [
    ['calendar', 'Total events', ev.length, 'Scheduled in directory'],
    ['live', 'Live auctions', live, 'Accepting active bids now'],
    ['car', 'Total vehicles', vehicles, 'Cars, SUVs & commercial'],
    ['building', 'Partners', sellers, `Across ${locs} location${locs === 1 ? '' : 's'}`],
  ].map(([ic, k, n, d]) => `<div class="panel stat"><div class="k">${ic === 'live' ? '<i class="dot"></i>' : icon(ic)} ${k}</div><div class="n">${n}</div><div class="d">${d}</div></div>`).join('');

  if (refreshOptions) {
    const uniq = (arr) => [...new Set(arr)].filter(Boolean).sort((a, b) => a.localeCompare(b));
    fillSelect($('#fCat'), 'All Categories', uniq(ev.flatMap((e) => e.categories)).map((c) => [c, c]), S.f.category);
    const sellerMap = new Map(ev.map((e) => [e.seller.id, e.seller.name]));
    fillSelect($('#fSeller'), 'All Banks / Sellers', [...sellerMap].sort((a, b) => a[1].localeCompare(b[1])), S.f.seller);
    fillSelect($('#fLoc'), 'All Locations', uniq(ev.map((e) => e.location)).map((c) => [c, c]), S.f.location);
  }

  const base = ev.filter(matches);
  const count = (t) => base.filter((e) => inTab(e, t)).length;
  const tabs = [['all', 'All Events', count('all')], ['live', 'Live Now', count('live')], ['upcoming', 'Upcoming', count('upcoming')], ['closed', 'Closed', count('closed')]];
  $('#tabs').innerHTML = tabs.map(([t, l, n]) => `<button class="tab" data-tab="${t}" aria-pressed="${S.f.tab === t}">${t === 'live' ? '<i class="dot"></i>' : ''}${l} <span class="cnt">${n}</span></button>`).join('')
    + (S.cfg.showMyWins ? `<button class="tab" data-tab="wins">${icon('trophy', 15)} My Wins</button>` : '')
    + `<span class="showing">Showing ${base.filter((e) => inTab(e, S.f.tab)).length} of ${ev.length} events</span>`;

  $$('#seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.layout === effectiveLayout())));
  const rows = base.filter((e) => inTab(e, S.f.tab)).sort((a, b) => SORTS[S.sort.key](a, b) * S.sort.dir);
  const list = $('#list');
  if (!rows.length) {
    list.innerHTML = `<div class="panel empty"><h2>${ev.length ? 'No events match these filters' : 'No auction events yet'}</h2><p>${ev.length ? 'Try a different search or clear the filters.' : 'New events will appear here as soon as they are scheduled.'}</p>${ev.length ? '<button class="btn" id="clear">Clear filters</button>' : ''}</div>`;
    return;
  }
  list.innerHTML = effectiveLayout() === 'cards' ? `<div class="cards">${rows.map(cardHtml).join('')}</div>` : tableHtml(rows);
}

const actionBtn = (e) => (e.status === 'live' || e.status === 'paused'
  ? `<a class="btn btn-dark" href="#/event/${esc(e.id)}">Enter Event ${icon('ext', 14)}</a>`
  : e.status === 'closed' ? '<span class="btn" aria-disabled="true">Auction ended</span>'
    : `<a class="btn" href="#/event/${esc(e.id)}">View Vehicles ${icon('ext', 14)}</a>`);
const sellerHtml = (e) => `<div class="seller"><span class="s-ic">${icon('building', 18)}</span><div><b>${esc(e.seller.name)}</b>${e.seller.verified ? '<small>Verified Institution</small>' : ''}</div></div>`;
const tagsHtml = (e) => `<div class="tags">${e.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>`;
const vehChip = (e) => `<span class="chip">${icon('car', 15)} ${e.vehicleCount} Vehicle${e.vehicleCount === 1 ? '' : 's'}</span>`;

function tableHtml(rows) {
  const th = (k, label) => `<th scope="col"><button class="th" data-sort="${k}" data-on="${S.sort.key === k ? 1 : 0}">${label}<span class="arrow">${S.sort.key === k ? (S.sort.dir > 0 ? '↑' : '↓') : '⇅'}</span></button></th>`;
  return `<div class="panel table-wrap"><table class="events"><thead><tr>${th('title', 'Event name')}${th('seller', 'Bank / Seller')}${th('start', 'Start time')}${th('end', 'End time')}${th('location', 'Location')}${th('vehicles', 'Vehicles')}<th scope="col">Status</th><th scope="col">Action</th></tr></thead><tbody>${rows.map((e) => `
    <tr>
      <td><div class="ev-title">${esc(e.title)}</div>${tagsHtml(e)}</td>
      <td>${sellerHtml(e)}</td>
      <td><div class="when">${icon('calendar')}<span>${fmt(e.start)}</span></div></td>
      <td><div class="when ${e.status === 'closed' ? '' : 'end'}">${icon('clock')}<span>${fmt(e.end)}<br>${leftBadge(e)}</span></div></td>
      <td><div class="loc">${icon('pin')} ${esc(e.location)}</div></td>
      <td>${vehChip(e)}</td>
      <td>${pill(e.status)}</td>
      <td>${actionBtn(e)}</td>
    </tr>`).join('')}</tbody></table></div>`;
}
function cardHtml(e) {
  return `<article class="panel ecard">
    <div class="row">${pill(e.status)}${leftBadge(e)}</div>
    <div><h3>${esc(e.title)}</h3>${tagsHtml(e)}</div>
    ${sellerHtml(e)}
    <div class="meta">
      <div class="when">${icon('calendar')}<span>Starts ${fmt(e.start)}</span></div>
      <div class="when">${icon('clock')}<span>Ends ${fmt(e.end)}</span></div>
      <div class="loc">${icon('pin')} ${esc(e.location)}</div>
    </div>
    <div class="foot-row">${vehChip(e)}${actionBtn(e)}</div>
  </article>`;
}

/* ------------------------------------------------------------------- event */
const vSpecs = (v) => `<div class="specs">${[v.year, km(v.km), v.fuel, v.transmission].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</div>`;
function vCard(v, ev) {
  const price = ev.status === 'closed' ? '<small>Auction ended</small><b>—</b>' : v.currentBid ? `<small>Current bid</small><b>${inr(v.currentBid)}</b>` : v.startPrice > 0 ? `<small>Starting bid</small><b>${inr(v.startPrice)}</b>` : '<small>Starting bid</small><b>Not set</b>';
  const tag = v.status === 'sold' ? '<span class="pill pill-closed">Sold</span>' : v.leading ? '<span class="pill pill-live">You lead</span>' : '';
  return `<a class="panel vcard" href="#/vehicle/${esc(v.id)}">
    <div class="img"><img src="${esc(v.images[0] || PLACEHOLDER)}" alt="${esc(v.title)}" loading="lazy"></div>
    <div class="body"><h3>${esc(v.title)}</h3>${vSpecs(v)}
      <div class="foot-row"><div class="price">${price}</div><div style="text-align:right">${tag}<div class="bids">${ev.status === 'closed' ? 'Results private' : `${v.bidCount} bid${v.bidCount === 1 ? '' : 's'}`}</div></div></div>
    </div></a>`;
}
async function viewEvent(id) {
  const load = () => api('/events/' + encodeURIComponent(id));
  const paint = ({ event: e, vehicles }) => {
    document.title = e.title + ' | ' + (S.cfg.siteName || 'CarAuction X');
    app.innerHTML = `
      <a class="back" href="#/">${icon('back')} All events</a>
      <section class="panel ev-head">
        <div class="top"><div><h1>${esc(e.title)}</h1>${tagsHtml(e)}</div><div>${pill(e.status)} ${leftBadge(e)}</div></div>
        <div class="facts">
          <div class="fact"><small>Bank / Seller</small>${sellerHtml(e)}</div>
          <div class="fact"><small>Starts</small><b>${fmt(e.start)}</b></div>
          <div class="fact"><small>Ends</small><b>${fmt(e.end)}</b></div>
          <div class="fact"><small>Location</small><b>${esc(e.location)}</b></div>
        </div>
        ${e.description ? `<p>${esc(e.description)}</p>` : ''}
      </section>
      <h2 class="sec">Vehicles (${vehicles.length})</h2>
      ${vehicles.length ? `<div class="v-grid">${vehicles.map((v) => vCard(v, e)).join('')}</div>` : '<div class="panel empty"><h2>No vehicles listed yet</h2><p>Vehicles for this event will appear here once they are added.</p></div>'}`;
  };
  paint(await load());
  every(async () => { try { paint(await load()); } catch { /* ignore */ } }, 15000);
}

/* ----------------------------------------------------------------- vehicle */
async function viewVehicle(id) {
  const load = () => api('/vehicles/' + encodeURIComponent(id));
  let d = await load();
  const v0 = d.vehicle;
  const imgs = v0.images.length ? v0.images : [PLACEHOLDER];
  document.title = v0.title + ' | ' + (S.cfg.siteName || 'CarAuction X');
  const rows = [['Make', v0.make], ['Model', v0.model], ['Year', v0.year], ['Category', v0.category], ['Fuel', v0.fuel], ['Transmission', v0.transmission], ['Odometer', km(v0.km)], ['Colour', v0.color], ['Registration', v0.registration], ['Date of registration', v0.registrationDate], ['Chassis number', v0.chassisNumber], ['Engine number', v0.engineNumber], ['Key status', v0.keyStatus], ['RC status', v0.rcStatus], ['Challan / dues', v0.challan && /^\d+(\.\d+)?$/.test(String(v0.challan)) ? inr(v0.challan) : v0.challan], ['Kit status', v0.kitStatus], ['Owners', v0.owners], ['Location', v0.location]].filter(([, x]) => x);
  app.innerHTML = `
    <a class="back" href="#/event/${esc(d.event.id)}">${icon('back')} ${esc(d.event.title)}</a>
    <div class="vpage">
      <div>
        <div class="panel gallery"><div class="main"><img id="mainImg" src="${esc(imgs[0])}" alt="${esc(v0.title)}"></div>
          ${imgs.length > 1 ? `<div class="thumbs">${imgs.map((u, i) => `<button type="button" data-img="${esc(u)}" aria-label="Photo ${i + 1}" aria-current="${i === 0}"><img src="${esc(u)}" alt=""></button>`).join('')}</div>` : ''}</div>
        <div class="panel box" style="margin-top:18px"><h2>Vehicle details</h2><dl class="spec">${rows.map(([k, x]) => `<div><dt>${k}</dt><dd>${esc(x)}</dd></div>`).join('')}</dl>
          ${v0.description ? `<h2 style="margin-top:22px">About this vehicle</h2><p class="desc">${esc(v0.description)}</p>` : ''}</div>
      </div>
      <div class="vinfo">
        <div class="vtitle"><h1>${esc(v0.title)}</h1><div style="margin-top:8px">${tagsHtml(d.event)}</div></div>
        <div class="panel bidbox" id="bidPanel"></div>
        <div class="panel box"><h2 id="histTitle">Bid history</h2><ul class="history" id="hist"></ul></div>
      </div>
    </div>`;
  $('.gallery', app).addEventListener('click', (e) => {
    const b = e.target.closest('[data-img]'); if (!b) return;
    $('#mainImg').src = b.dataset.img;
    $$('.thumbs button').forEach((x) => x.setAttribute('aria-current', String(x === b)));
  });
  $('#bidPanel').addEventListener('click', (e) => { if (e.target.id === 'loginToBid') openAuth('login', route); });
  $('#bidPanel').addEventListener('submit', (e) => { e.preventDefault(); placeBid(d, (nd) => { d = nd; paintBid(d); }); });
  const refresh = async () => { try { d = await load(); paintBid(d); } catch { /* ignore */ } };
  paintBid(d);
  every(refresh, 8000);
}

function paintBid(d) {
  const { vehicle: v, event: e, bids, myBid } = d;
  const isAdmin = S.me?.role === 'admin';
  const panel = $('#bidPanel'); if (!panel) return;
  const prev = $('#bidAmt'), hadFocus = prev && document.activeElement === prev, keep = prev ? prev.value : '';
  const mineBefore = !!myBid;
  const notice = (t, cls = '') => `<div class="notice ${cls}">${esc(t)}</div>`;
  const min = v.minNextBid;
  let action;
  if (e.status === 'closed') action = notice(isAdmin ? 'This auction has ended. Bid history is shown below.' : myBid ? `This auction has ended. Your highest bid was ${inr(myBid.amount)} on ${fmt(myBid.at)}. Results are available to administrators only.` : 'This auction has ended. Results are available to administrators only.');
  else if (v.status !== 'active') action = notice(v.status === 'sold' ? 'This vehicle has been sold.' : 'This vehicle is not open for bidding.');
  else if (e.status === 'upcoming') action = notice('Bidding opens on ' + fmt(e.start) + '.');
  else if (!S.cfg.biddingEnabled) action = notice('Bidding is switched off for now. Please check back soon.', 'warn');
  else if (e.status === 'paused') action = notice('Bidding is paused by the organiser and will resume shortly.', 'warn');
  else if (v.startPrice <= 0 && !v.currentBid) action = notice('The starting bid has not been set yet. Please check back later.', 'warn');
  else if (!S.me) action = '<button class="btn btn-dark btn-block" id="loginToBid" type="button">Log in to bid</button>';
  else if (!isAdmin && !S.me.approved) action = notice('Your account is waiting for approval. You can bid as soon as it is approved.', 'warn');
  else if (!isAdmin && !S.me.profileComplete && !S.me.identityWaivedByAdmin) action = `${notice('Aadhaar and PAN details and documents are required before bidding. An admin may approve an exception.', 'warn')}<a class="link" href="#/profile">Submit your identity details</a>`;
  else if (!isAdmin && S.me.subscriptionStatus !== 'active') action = `${notice(S.me.subscriptionStatus === 'upcoming' ? 'Your subscription period has not started yet.' : S.me.subscriptionStatus === 'expired' ? 'Your subscription period has ended.' : 'An admin must assign an active subscription period before you can bid.', 'warn')}<a class="link" href="#/profile">View your profile</a>`;
  else {
    const val = keep && Number(keep) >= min ? keep : min;
    action = `<form id="bidForm" novalidate><label class="lbl" for="bidAmt">Your bid (₹)</label><div class="bid-row"><input id="bidAmt" inputmode="numeric" autocomplete="off" value="${esc(val)}"><button class="btn btn-dark" type="submit">Place bid</button></div><p class="hint">Minimum next bid ${inr(min)}. Bids go up in steps of ${inr(v.increment)}.</p></form>`;
  }
  const status = v.leading ? '<span class="pill pill-live">You are the highest bidder</span>' : mineBefore && e.status === 'live' ? '<span class="pill pill-bad">You have been outbid</span>' : '';
  panel.innerHTML = `
    <div class="cur"><small>${e.status === 'closed' ? 'Auction ended' : v.currentBid ? 'Current bid' : 'Starting bid'}</small><b>${e.status === 'closed' && !isAdmin ? '—' : v.currentBid ? inr(v.currentBid) : v.startPrice > 0 ? inr(v.startPrice) : 'Not set'}</b></div>
    <div class="line"><span>${e.status === 'closed' && !isAdmin ? 'Results private' : `${v.bidCount} bid${v.bidCount === 1 ? '' : 's'}${v.hasReserve && v.currentBid ? (v.reserveMet ? ' &middot; Reserve met' : ' &middot; Reserve not met') : ''}`}</span>${leftBadge(e) || pill(e.status)}</div>
    ${status}${action}`;
  if ($('#bidAmt') && hadFocus) { const i = $('#bidAmt'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  $('#histTitle').textContent = e.status === 'closed' && !isAdmin ? (myBid ? 'Your previous bid' : 'Auction results') : `Bid history (${bids.length})`;
  $('#hist').innerHTML = e.status === 'closed' && !isAdmin ? (myBid ? `<li><b>${inr(myBid.amount)}<span class="you">You</span></b><span class="t">${fmt(myBid.at)}</span></li><li><span class="t">Other auction results are private to administrators.</span></li>` : '<li><span class="t">Results are available to administrators only.</span></li>') : isAdmin ? (bids.length ? bids.map((b) => `<li><b>${inr(b.amount)}${b.mine ? '<span class="you">You</span>' : ''}</b><span class="t">${fmt(b.at)}</span></li>`).join('') : '<li><span class="t">No bids have been placed.</span></li>') : '<li><span class="t">Bid history is available to administrators only.</span></li>';
}

async function placeBid(d, done) {
  const input = $('#bidAmt'); if (!input) return;
  const amount = Math.round(Number(String(input.value).replace(/[, ₹]/g, '')));
  if (!Number.isFinite(amount) || amount <= 0) return toast('Enter a valid bid amount.', true);
  const ok = await ask('Confirm your bid', `You are bidding ${inr(amount)} on ${d.vehicle.title}. A bid is a commitment and cannot be withdrawn.`, 'Place bid');
  if (!ok) return;
  try {
    await api(`/vehicles/${encodeURIComponent(d.vehicle.id)}/bid`, { method: 'POST', body: { amount } });
    toast('Bid placed. You are the highest bidder.');
  } catch (e) { toast(e.message, true); }
  try { done(await api('/vehicles/' + encodeURIComponent(d.vehicle.id))); } catch { /* ignore */ }
}

/* ---------------------------------------------------------------- my bids */
async function viewProfile(editing = false) {
  if (!S.me) {
    app.innerHTML = '<div class="panel empty"><h2>Log in to see your profile</h2><button class="btn btn-dark" id="profileLogin">Log in / Sign up</button></div>';
    $('#profileLogin').onclick = () => openAuth('login', route);
    return;
  }
  const { profile: p } = await api('/me/profile');
  let ids = {};
  if (editing && p.hasIdentityDetails) {
    try { ids = await api('/me/profile/identifiers'); } catch (e) { toast(e.message, true); }
  }
  const identityComplete = p.hasIdentityDetails && p.hasAadhaarDocument && p.hasPanDocument;
  S.me.profileComplete = p.hasIdentityDetails && p.hasAadhaarDocument && p.hasPanDocument;
  S.me.identityWaivedByAdmin = p.identityWaivedByAdmin;
  S.me.subscriptionStatus = p.subscriptionStatus;
  S.me.approved = p.approved;
  const subText = p.subscriptionStatus === 'active' ? 'Active' : p.subscriptionStatus === 'upcoming' ? 'Starts soon' : p.subscriptionStatus === 'expired' ? 'Expired' : 'Not assigned';
  app.innerHTML = `<section class="page-head"><div><h1>${editing ? 'Edit profile' : 'My profile'}</h1><p class="sub">${editing ? 'Update your contact, identity details, and uploaded documents.' : 'Your account, identity documents, and bidding access.'}</p></div><a class="btn" href="${editing ? '#/profile' : '#/'}">${editing ? 'Back to profile' : 'Back to events'}</a></section>
    ${editing ? `<section class="panel profile-card"><h2>Personal and identity details</h2><p class="sub">If you change your Aadhaar/PAN details or replace a document, an admin must review them again.</p>
      <form id="profileEditForm" class="identity-form"><div class="field"><label for="profileNameInput">Full name</label><input id="profileNameInput" name="name" maxlength="80" value="${esc(p.name)}" autocomplete="name" required></div><div class="field"><label for="profileEmailInput">Email address</label><input id="profileEmailInput" name="email" type="email" maxlength="120" value="${esc(p.email)}" autocomplete="email" required></div><div class="field"><label for="profilePhoneInput">Contact number</label><input id="profilePhoneInput" name="phone" type="tel" maxlength="20" value="${esc(p.phone || '')}" autocomplete="tel" required></div>
      <div class="field"><label for="profileAadhaarInput">Aadhaar number</label><input id="profileAadhaarInput" name="aadhaar" inputmode="numeric" maxlength="14" value="${esc(ids.aadhaar || '')}" placeholder="12-digit Aadhaar" required></div><div class="field"><label for="profilePanInput">PAN number</label><input id="profilePanInput" name="pan" maxlength="10" value="${esc(ids.pan || '')}" placeholder="10-character PAN" required></div>
      <div class="field"><label for="aadhaarDoc">Aadhaar document ${p.hasAadhaarDocument ? '(replace if needed)' : ''}</label>${p.hasAadhaarDocument ? '<small>Current document: <a target="_blank" rel="noopener" href="/api/me/profile/documents/aadhaar">View uploaded Aadhaar</a></small>' : ''}<input id="aadhaarDoc" name="aadhaarDocument" type="file" accept="application/pdf,image/jpeg,image/png" ${p.hasAadhaarDocument ? '' : 'required'}><small>PDF, JPG, or PNG; maximum 5 MB.</small></div>
      <div class="field"><label for="panDoc">PAN document ${p.hasPanDocument ? '(replace if needed)' : ''}</label>${p.hasPanDocument ? '<small>Current document: <a target="_blank" rel="noopener" href="/api/me/profile/documents/pan">View uploaded PAN</a></small>' : ''}<input id="panDoc" name="panDocument" type="file" accept="application/pdf,image/jpeg,image/png" ${p.hasPanDocument ? '' : 'required'}><small>PDF, JPG, or PNG; maximum 5 MB.</small></div>
      <label class="identity-consent"><input type="checkbox" name="identityConsent" required> I confirm these details are mine and consent to their use for bidder verification, winner contact, and auction administration.</label><p class="err" id="profileEditError" role="alert"></p><button class="btn btn-dark" type="submit">Save profile</button></form></section>` : `
    <section class="panel profile-card"><div class="page-head"><div><h2>Account details</h2><p class="sub">Your saved contact and identity information.</p></div><a class="btn btn-dark" href="#/profile/edit">Edit profile</a></div><div class="profile-grid"><div><small>Name</small><b>${esc(p.name)}</b></div><div><small>Email</small><b>${esc(p.email)}</b></div><div><small>Contact number</small><b>${esc(p.phone || 'Not provided')}</b></div><div><small>Account approval</small><b>${p.approved ? (p.identityWaivedByAdmin ? 'Approved with an identity exception' : 'Approved') : 'Waiting for admin approval'}</b></div>
      <div><small>Aadhaar</small><b id="profileAadhaar">${esc(p.aadhaarMasked || 'Not added')}</b></div><div><small>PAN</small><b id="profilePan">${esc(p.panMasked || 'Not added')}</b></div><div><small>Available bid limit</small><b>${inr(p.availableLimit)}</b><small>${p.availableLimit <= 0 ? 'Contact us to reissue your limit' : 'Reduced by the final price when you win an auction'}</small></div><div><small>Security deposit left</small><b>${inr(p.depositBalance)}</b><small>Required deposit: ${inr(p.requiredDepositAmount)}</small></div></div>
      <div class="sub-period"><b>Limit reissue fee: ${p.limitReissueFee > 0 ? inr(p.limitReissueFee) : 'Contact us'}</b><span>Contact CarAuction X to pay the applicable fee and request a limit reissue.</span></div>
      ${p.hasIdentityDetails ? '<button class="link" id="revealIds" type="button">Show my full Aadhaar and PAN</button>' : ''}
      <div class="profile-grid docs"><div><small>Aadhaar document</small>${p.hasAadhaarDocument ? '<a target="_blank" rel="noopener" href="/api/me/profile/documents/aadhaar">View uploaded document</a>' : '<b>Not uploaded</b>'}</div><div><small>PAN document</small>${p.hasPanDocument ? '<a target="_blank" rel="noopener" href="/api/me/profile/documents/pan">View uploaded document</a>' : '<b>Not uploaded</b>'}</div></div>
      <div class="sub-period"><b>Subscription: ${esc(subText)}</b><span>${p.subscriptionStart && p.subscriptionEnd ? `${esc(p.subscriptionStart)} to ${esc(p.subscriptionEnd)}` : 'An admin must assign your subscription dates before you can bid.'}</span></div></section>
    ${identityComplete ? '' : `<section class="panel profile-card"><h2>${p.hasIdentityDetails ? 'Finish identity documents' : 'Submit required identity details'}</h2><p class="sub">Aadhaar and PAN numbers and matching documents are required before bidding. After submission, an admin must review your details. An active subscription period is also required.</p>
      <form id="identityForm" class="identity-form"><div class="field"><label for="profileAadhaarInput">Aadhaar number</label><input id="profileAadhaarInput" name="aadhaar" inputmode="numeric" maxlength="14" placeholder="12-digit Aadhaar" required></div><div class="field"><label for="profilePanInput">PAN number</label><input id="profilePanInput" name="pan" maxlength="10" placeholder="10-character PAN" required></div>
      <div class="field"><label for="aadhaarDoc">Aadhaar document ${p.hasAadhaarDocument ? '(optional replacement)' : ''}</label><input id="aadhaarDoc" name="aadhaarDocument" type="file" accept="application/pdf,image/jpeg,image/png" ${p.hasAadhaarDocument ? '' : 'required'}><small>PDF, JPG, or PNG; maximum 5 MB.</small></div><div class="field"><label for="panDoc">PAN document ${p.hasPanDocument ? '(optional replacement)' : ''}</label><input id="panDoc" name="panDocument" type="file" accept="application/pdf,image/jpeg,image/png" ${p.hasPanDocument ? '' : 'required'}><small>PDF, JPG, or PNG; maximum 5 MB.</small></div>
      <label class="identity-consent"><input type="checkbox" name="identityConsent" required> I confirm these details are mine and consent to their use for bidder verification, winner contact, and auction administration.</label><p class="err" id="identityError" role="alert"></p><button class="btn btn-dark" type="submit">Save identity details</button></form></section>`}`}`;
  $('#revealIds')?.addEventListener('click', async (ev) => {
    const b = ev.currentTarget; b.disabled = true;
    try { const ids = await api('/me/profile/identifiers'); $('#profileAadhaar').textContent = ids.aadhaar; $('#profilePan').textContent = ids.pan; b.textContent = 'Full numbers shown'; }
    catch (e) { toast(e.message, true); b.disabled = false; }
  });
  $('#profileEditForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault(); const form = ev.currentTarget; const btn = $('button[type=submit]', form); btn.disabled = true; $('#profileEditError').textContent = '';
    const oversized = ['aadhaarDocument', 'panDocument'].find((name) => form.elements[name].files[0]?.size > 5 * 1024 * 1024);
    if (oversized) { $('#profileEditError').textContent = 'Each identity document must be under 5 MB.'; btn.disabled = false; return; }
    try {
      const response = await fetch('/api/me/profile/edit', { method: 'PUT', credentials: 'same-origin', body: new FormData(form) });
      const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || 'Could not save your profile.');
      S.me = { ...S.me, ...data.user };
      renderHeader(); toast('Profile updated.'); location.hash = '#/profile';
    } catch (e) { $('#profileEditError').textContent = e.message; btn.disabled = false; }
  });
  $('#identityForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault(); const form = ev.currentTarget; const btn = $('button[type=submit]', form); btn.disabled = true; $('#identityError').textContent = '';
    const oversized = ['aadhaarDocument', 'panDocument'].find((name) => form.elements[name].files[0]?.size > 5 * 1024 * 1024);
    if (oversized) { $('#identityError').textContent = 'Each identity document must be under 5 MB.'; btn.disabled = false; return; }
    try {
      const response = await fetch('/api/me/profile/identifiers', { method: 'PUT', credentials: 'same-origin', body: new FormData(form) });
      const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || 'Could not save identity details.');
      toast('Identity details saved securely.'); await viewProfile();
    } catch (e) { $('#identityError').textContent = e.message; btn.disabled = false; }
  });
}

async function viewMe() {
  if (!S.me) {
    app.innerHTML = '<div class="panel empty"><h2>Log in to see your bids</h2><p>Your active bids and wins appear here.</p><button class="btn btn-dark" id="goLogin">Log in / Sign up</button></div>';
    $('#goLogin').onclick = () => openAuth('login', route);
    return;
  }
  const d = await api('/me/activity');
  const paint = () => {
    const items = S.meTab === 'wins' ? d.wins : d.bids;
    const stateText = { won: ['live', 'You won'], lost: ['closed', 'Not won'], closed: ['closed', 'Closed'], leading: ['live', 'You lead'], outbid: ['bad', 'Outbid'] };
    app.innerHTML = `
      <section class="page-head"><div><h1>My bids</h1><p class="sub">Track your bids and the vehicles you have won.</p></div></section>
      <div class="tabs" style="padding:0 0 18px"><button class="tab" data-t="wins" aria-pressed="${S.meTab === 'wins'}">${icon('trophy', 15)} My Wins <span class="cnt">${d.wins.length}</span></button><button class="tab" data-t="bids" aria-pressed="${S.meTab === 'bids'}">All bids <span class="cnt">${d.bids.length}</span></button></div>
      ${items.length ? `<div class="mlist">${items.map((i) => { const [c, t] = stateText[i.state]; return `<a class="panel mrow" href="#/vehicle/${esc(i.vehicle.id)}" style="text-decoration:none"><img src="${esc(i.vehicle.images[0] || PLACEHOLDER)}" alt=""><div><h3>${esc(i.vehicle.title)}</h3><div class="meta">${esc(i.event ? i.event.title : '')}</div></div><div class="r"><b>${inr(i.myBid)}</b><span class="pill pill-${c}">${t}</span></div></a>`; }).join('')}</div>`
        : `<div class="panel empty"><h2>${S.meTab === 'wins' ? 'No wins yet' : 'No bids yet'}</h2><p>${S.meTab === 'wins' ? 'Vehicles you win will be listed here.' : 'Find a live event and place your first bid.'}</p><a class="btn btn-dark" href="#/">Browse events</a></div>`}`;
    $$('[data-t]').forEach((b) => { b.onclick = () => { S.meTab = b.dataset.t; paint(); }; });
  };
  paint();
}

/* ------------------------------------------------------------- legal pages */
function viewPage(name) {
  const text = name === 'terms' ? S.cfg.terms : S.cfg.privacy;
  app.innerHTML = `<div class="legal"><h1 style="margin-bottom:18px">${name === 'terms' ? 'Terms and conditions' : 'Privacy policy'}</h1>${text ? `<p class="desc">${esc(text)}</p>` : '<p class="desc">This page has not been published yet.</p>'}</div>`;
}

/* -------------------------------------------------------------------- init */
(async function init() {
  try {
    const [cfg, me] = await Promise.all([api('/config'), api('/me')]);
    S.cfg = cfg; S.me = me.user;
  } catch { /* show page anyway */ }
  renderHeader();
  lastHash = location.hash;
  route();
})();
})();
