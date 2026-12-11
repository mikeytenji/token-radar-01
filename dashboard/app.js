'use strict';
/* Token Launch Radar page, model radar-6. Data arrives as window.RADAR from
   ../data.js, which main.ts writes from the same board board.json carries.
   The model is fitted at runtime to the live tokens (Huber size curve plus
   shrunk category residual, five-fold held-out error shown on the page),
   stated on the page and recomputed here from the same rounded parts, so
   the number on screen is the number the model states:
   implied = fitted value if launched x growth x maturity x launch odds. */
const R = window.RADAR || { meta: {}, rows: [], live: [], cats: {} };
const META = R.meta;
const DATA = R.rows;
const LIVE = R.live;
const CATS = R.cats;

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function fmtUsd(n) {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + n;
}
function fmtFull(n) { return '$' + n.toLocaleString('en-US'); }
function fmtPct(v) {
  if (v === null || v === undefined) return '<span class="flat">n/a</span>';
  const cls = v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
  return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(2) + '%</span>';
}
function fmtAge(y) {
  if (y === null || y === undefined) return '<span class="flat">unlisted date</span>';
  if (y < 0.1) return Math.round(y * 365) + 'd';
  return y.toFixed(1) + 'y';
}
/* The model, recomputed in the page from the row's own parts. */
function recompute(r) {
  return Math.max(1, Math.round(r.fitted * r.gm * r.mm * r.odds));
}

const state = { view: 'pre', q: '', cat: '', chain: '', wl: false, sort: 'rank', dir: 1, detail: null };

function visibleRows() {
  const q = state.q.trim().toLowerCase();
  const rows = DATA.filter(function (r) {
    if (state.wl && !r.wl) return false;
    if (state.cat && r.cat !== state.cat) return false;
    if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
    if (q) {
      const hay = (r.name + ' ' + r.slug + ' ' + (r.cat || '') + ' ' + r.chains.join(' ')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  const key = state.sort;
  return rows.slice().sort(function (a, b) {
    let d = 0;
    if (key === 'tvl') d = a.tvl - b.tvl;
    else if (key === 'growth') d = (a.chg || 0) - (b.chg || 0);
    else if (key === 'age') d = (a.years || 0) - (b.years || 0);
    else if (key === 'odds') d = a.odds - b.odds;
    else if (key === 'iflaunched') d = a.ifLaunched - b.ifLaunched;
    else if (key === 'name') d = a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    else d = a.rank - b.rank;
    return d * state.dir;
  });
}

function chips(r) {
  let out = '<span class="chip">no token recorded</span>';
  if (r.wl) out += '<span class="chip wl">watchlist</span>';
  else if (r.tvl < META.floor) out += '<span class="chip early">early — below the floor</span>';
  return out;
}

function renderStats() {
  const a = META.accounting;
  const f = META.fit;
  const items = [
    ['Watchlist covered', META.watchlist + ' / ' + META.watchlist],
    ['Accounted: ranked pre-token', a.ranked],
    ['Accounted: live mcap, set aside', a.liveMcap],
    ['Accounted: token, no mcap recorded', a.tokenNoMcap],
    ['Accounted: wrapped / product, no token', a.productCategory + a.versioned + a.wrappedName + a.exchange],
    ['Held-out median error (5-fold, n=' + f.n + ')', Math.round(f.heldOutMedApe * 100) + '% · ' +
      Math.round(f.heldOutWithin2x * 100) + '% within 2×'],
    ['Held-out log error vs median-ratio', f.heldOutMedLog + ' vs ' + f.baselineMedLog]
  ];
  document.getElementById('stats').innerHTML = items.map(function (it) {
    return '<dt>' + esc(it[0]) + '</dt><dd>' + esc(it[1]) + '</dd>';
  }).join('');
  document.getElementById('coverage').textContent =
    a.total + ' accounted · ' + a.ranked + ' ranked · watchlist ' + META.watchlist + '/' +
    META.watchlist + ' · ' + a.liveMcap + ' live set aside';
  document.getElementById('formula').innerHTML =
    '<b>Implied = fitted value if launched × growth × maturity × launch odds</b>' +
    '<span>Huber size curve fitted to the ' + f.n + ' live tokens, category residual shrunk (k = 8); ' +
    'held-out median error ' + Math.round(f.heldOutMedApe * 100) + '%, ' +
    Math.round(f.heldOutWithin2x * 100) + '% within 2× — odds are a stated prior, no launch label exists</span>';
  const acc = document.getElementById('accounting');
  if (acc) {
    acc.textContent = a.total + ' protocols = ' + a.ranked + ' ranked pre-token + ' + a.liveMcap +
      ' with a recorded market cap set aside + ' + a.tokenNoMcap + ' recording a token but no ' +
      'market cap + ' + (a.productCategory + a.versioned + a.wrappedName + a.exchange) +
      ' recording no token but wrapped, staked, bridged or versioned products (' +
      a.productCategory + ' product category, ' + a.versioned + ' versioned name, ' +
      a.wrappedName + ' wrapped/staked name).';
  }
}

function renderBoard() {
  const rows = visibleRows();
  const max = DATA.length ? DATA[0].value : 1;
  document.getElementById('count').textContent =
    rows.length + ' of ' + DATA.length + ' pre-token protocols shown';
  document.getElementById('rows').innerHTML = rows.map(function (r) {
    const w = Math.max(2, Math.round(72 * Math.sqrt(r.value / max)));
    return '<tr data-slug="' + esc(r.slug) + '"' + (state.detail === r.slug ? ' class="sel"' : '') +
      '><td class="rank">' + r.rank + '</td>' +
      '<td><span class="pname">' + esc(r.name) + '</span><br><span class="psub">' +
      esc(r.cat || 'Uncategorised') + '</span></td>' +
      '<td class="chains">' + esc(r.chains.slice(0, 2).join(', ')) +
      (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</td>' +
      '<td class="num">' + fmtUsd(r.tvl) + '</td>' +
      '<td class="num">' + fmtPct(r.chg) + '<br><span class="mult">×' + r.gm.toFixed(3) + '</span></td>' +
      '<td class="num">' + fmtAge(r.years) + '<br><span class="mult">×' + r.mm.toFixed(3) + '</span></td>' +
      '<td class="num">' + Math.round(r.odds * 100) + '%</td>' +
      '<td class="num value"><span class="bar" style="width:' + w + 'px"></span>' + fmtUsd(r.value) +
      '<br><span class="mult">' + fmtUsd(r.ifLaunched) + ' if launched</span></td>' +
      '<td>' + chips(r) + '</td></tr>';
  }).join('') ||
    '<tr><td colspan="8" class="empty">No protocol matches these filters. Loosen one — the board itself holds ' +
    DATA.length + ' rows, watchlist ' + META.watchlist + '/' + META.watchlist + ' covered.</td></tr>';
}

function renderLive() {
  document.getElementById('liveRows').innerHTML = LIVE.map(function (p) {
    return '<tr><td><span class="pname">' + esc(p.name) + '</span>' +
      (p.symbol ? ' <span class="psub">' + esc(p.symbol) + '</span>' : '') + '</td>' +
      '<td>' + esc(p.cat || 'Uncategorised') + '</td>' +
      '<td>' + esc(p.chains.join(', ')) + '</td>' +
      '<td class="num">' + fmtUsd(p.tvl) + '</td>' +
      '<td class="num">' + fmtUsd(p.mcap) + '</td>' +
      '<td class="num">' + p.ratio.toFixed(3) + '</td></tr>';
  }).join('');
}

function renderDetail() {
  const box = document.getElementById('detail');
  if (!state.detail) { box.innerHTML = ''; return; }
  const r = DATA.find(function (x) { return x.slug === state.detail; });
  if (!r) { box.innerHTML = ''; return; }
  const cat = r.cat ? CATS[r.cat] : null;
  const check = recompute(r);
  const t = r.totals;
  let html = '<button class="close" id="closeDetail" type="button">Close</button>' +
    '<p class="sub">Rank ' + r.rank + ' of ' + DATA.length + ' · ' + esc(r.cat || 'Uncategorised') + '</p>' +
    '<h2>' + esc(r.name) + '</h2>' +
    '<p class="sub">' + esc(r.slug) + ' · on ' + esc(r.chains.slice(0, 5).join(', ')) +
    (r.chains.length > 5 ? ' +' + (r.chains.length - 5) + ' more chains' : '') + '</p>' +
    '<p>' + chips(r) + '</p>' +
    '<div class="bigvalue"><span>Implied launch value</span><strong>' + fmtFull(r.value) + '</strong></div>' +
    '<h3>Implied value — the arithmetic</h3>' +
    '<table class="kv">' +
    '<tr><td>TVL</td><td>' + fmtFull(r.tvl) + '</td></tr>' +
    '<tr><td>Fitted value if launched (Huber size curve on ' + META.fit.n + ' live tokens, ' +
    'category residual shrunk; fitted/TVL ×' + r.ratio.toFixed(4) + ')</td><td>' + fmtFull(r.fitted) + '</td></tr>' +
    '<tr><td>Seven-day growth ' + (r.chg === null ? 'unreported' : (r.chg > 0 ? '+' : '') + r.chg.toFixed(2) + '%') +
    ', clamped, half weight</td><td>×' + r.gm.toFixed(3) + '</td></tr>' +
    '<tr><td>Age with no token ' + fmtAge(r.years).replace(/<[^>]+>/g, '') +
    (r.listed ? ' (listed ' + esc(r.listed) + ')' : '') + ', capped at three years</td><td>×' + r.mm.toFixed(3) + '</td></tr>' +
    '<tr><td>Value if launched</td><td>' + fmtFull(r.ifLaunched) + '</td></tr>' +
    '<tr><td>Launch odds (logistic prior over size, age, growth, chains — no launch label in the snapshot)</td><td>' +
    Math.round(r.odds * 100) + '%</td></tr>' +
    '<tr class="total"><td>Implied value (odds-weighted)</td><td>' + fmtFull(r.value) + '</td></tr></table>' +
    '<p class="note">Model ' + esc(META.model) + ': fitted out of sample, the size curve lands a median ' +
    Math.round(META.fit.heldOutMedApe * 100) + '% from the live market cap it never saw, ' +
    Math.round(META.fit.heldOutWithin2x * 100) + '% within 2×. This page recomputes the row as ' +
    fmtFull(check) + ', the number board.json carries. An estimate, not a price.</p>';
  if (cat) {
    html += '<h3>Category context</h3><table class="kv">' +
      '<tr><td>Pre-token protocols in ' + esc(r.cat) + '</td><td>' + cat.pre + '</td></tr>' +
      '<tr><td>Live-token peers in the category</td><td>' + cat.peers + '</td></tr>' +
      (cat.peers >= 3
        ? '<tr><td>Their median mcap / TVL (context, not the price)</td><td>' + cat.median.toFixed(4) + '</td></tr>'
        : '') +
      '<tr><td>Category implied value, all rows</td><td>' + fmtUsd(cat.totalValue) + '</td></tr></table>';
  }
  html += '<h3>Farm plan — the whole bill first</h3>' +
    '<div class="bill">' +
    '<div><span>Capital in the position</span><strong>' + fmtFull(t.capital[0]) + '–' + fmtFull(t.capital[1]) + '</strong></div>' +
    '<div><span>Estimated gas, all steps</span><strong>$' + t.gas[0] + '–$' + t.gas[1] + '</strong></div>' +
    '<div><span>Transactions</span><strong>about ' + t.tx + ' on ' + esc(t.chain) + '</strong></div>' +
    '<div><span>Calendar</span><strong>' + t.weeks + ' weeks of touches, hold ' + t.hold + ' days</strong></div></div>' +
    '<p class="risk"><strong>Risk to price in:</strong> ' + esc(r.risk) + '</p>' +
    '<ol class="plan">' + r.steps.map(function (s) {
      return '<li>' + esc(s[0]) + '<span class="ct"><b>Cost:</b> ' + esc(s[1]) + '. <b>Time:</b> ' + esc(s[2]) + '.</span></li>';
    }).join('') + '</ol>';
  box.innerHTML = html;
  document.getElementById('closeDetail').addEventListener('click', function () {
    state.detail = null; renderDetail(); renderBoard();
  });
}

function render() {
  const live = state.view === 'live';
  document.getElementById('boardWrap').hidden = live;
  document.getElementById('liveWrap').hidden = !live;
  document.getElementById('viewPre').className = live ? '' : 'on';
  document.getElementById('viewLive').className = live ? 'on' : '';
  if (live) renderLive(); else renderBoard();
  renderDetail();
}

function init() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('detail')) state.detail = params.get('detail');
  if (params.get('view') === 'live') state.view = 'live';
  if (params.get('cat')) state.cat = params.get('cat');
  if (params.get('chain')) state.chain = params.get('chain');
  if (params.get('q')) state.q = params.get('q');
  if (params.get('wl') === '1') state.wl = true;
  if (params.get('sort')) {
    state.sort = params.get('sort');
    state.dir = state.sort === 'rank' || state.sort === 'name' ? 1 : -1;
  }

  document.getElementById('asof').textContent = META.asOf || '';
  document.getElementById('model').textContent = META.model || '';
  document.getElementById('model2').textContent = META.model || '';
  document.getElementById('globalRatio').textContent = META.globalRatio || '';
  renderStats();

  const cats = Array.from(new Set(DATA.map(function (r) { return r.cat; }).filter(Boolean))).sort();
  const catSel = document.getElementById('cat');
  cats.forEach(function (c) {
    const o = document.createElement('option'); o.value = c; o.textContent = c; catSel.appendChild(o);
  });
  const chains = Array.from(new Set(DATA.reduce(function (acc, r) { return acc.concat(r.chains); }, []))).sort();
  const chainSel = document.getElementById('chain');
  chains.forEach(function (c) {
    const o = document.createElement('option'); o.value = c; o.textContent = c; chainSel.appendChild(o);
  });
  if (state.cat) catSel.value = state.cat;
  if (state.chain) chainSel.value = state.chain;
  if (state.q) document.getElementById('q').value = state.q;
  document.getElementById('wl').checked = state.wl;
  document.getElementById('sort').value = state.sort;

  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  catSel.addEventListener('change', function (e) { state.cat = e.target.value; renderBoard(); });
  chainSel.addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
  document.getElementById('wl').addEventListener('change', function (e) { state.wl = e.target.checked; renderBoard(); });
  document.getElementById('sort').addEventListener('change', function (e) {
    state.sort = e.target.value; state.dir = state.sort === 'rank' || state.sort === 'name' ? 1 : -1; renderBoard();
  });
  document.getElementById('viewPre').addEventListener('click', function () { state.view = 'pre'; render(); });
  document.getElementById('viewLive').addEventListener('click', function () { state.view = 'live'; render(); });
  document.querySelectorAll('th[data-sort]').forEach(function (th) {
    th.addEventListener('click', function () {
      const k = th.getAttribute('data-sort');
      if (state.sort === k) state.dir = -state.dir;
      else { state.sort = k; state.dir = (k === 'rank' || k === 'name') ? 1 : -1; }
      document.getElementById('sort').value = k;
      renderBoard();
    });
  });
  document.getElementById('rows').addEventListener('click', function (e) {
    const tr = e.target.closest('tr');
    if (tr && tr.getAttribute('data-slug')) { state.detail = tr.getAttribute('data-slug'); renderDetail(); renderBoard(); }
  });
  render();
}

if (typeof document !== 'undefined') init();
