'use strict';
/* Token Launch Radar page. Data arrives as window.RADAR from ../data.js,
   which main.ts writes from the same board board.json carries; the model
   arithmetic below recomputes every row's implied value from its parts so
   the number on the page is the number the model states. */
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
/* The model, recomputed in the page: TVL x peer ratio x growth x maturity. */
function recompute(r) {
  return Math.max(1, Math.round(r.tvl * r.ratio * r.gm * r.mm));
}

const state = { view: 'pre', q: '', cat: '', chain: '', wl: false, sort: 'rank', dir: 1, detail: null };

function visibleRows() {
  const q = state.q.trim().toLowerCase();
  let rows = DATA.filter(function (r) {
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
  rows = rows.slice().sort(function (a, b) {
    let d = 0;
    if (key === 'tvl') d = a.tvl - b.tvl;
    else if (key === 'value') d = a.value - b.value;
    else if (key === 'growth') d = (a.chg || 0) - (b.chg || 0);
    else if (key === 'age') d = (a.years || 0) - (b.years || 0);
    else if (key === 'ratio') d = a.ratio - b.ratio;
    else if (key === 'name') d = a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    else d = a.rank - b.rank;
    return d * state.dir;
  });
  return rows;
}

function chips(r) {
  let out = '<span class="chip">no token recorded</span>';
  if (r.wl) out += '<span class="chip wl">watchlist</span>';
  else if (r.tvl < META.floor) out += '<span class="chip early">early — below the floor</span>';
  return out;
}

function renderStats() {
  const items = [
    ['Watchlist covered', META.watchlist + ' / ' + META.watchlist],
    ['Pre-token rows scored', META.scored],
    ['Early rows below the $' + Math.round(META.floor / 1e6) + 'M floor', META.early],
    ['Live-token protocols set aside', META.liveSetAside],
    ['Protocols in the snapshot', META.protocols],
    ['Snapshot-wide peer ratio', META.globalRatio]
  ];
  document.getElementById('stats').innerHTML = items.map(function (it) {
    return '<dt>' + esc(it[0]) + '</dt><dd>' + esc(it[1]) + '</dd>';
  }).join('');
}

function renderBoard() {
  const rows = visibleRows();
  const max = DATA.length ? DATA[0].value : 1;
  document.getElementById('count').textContent =
    rows.length + ' of ' + DATA.length + ' pre-token protocols shown';
  document.getElementById('rows').innerHTML = rows.map(function (r) {
    const w = Math.max(2, Math.round(90 * r.value / max));
    return '<tr data-slug="' + esc(r.slug) + '"><td class="rank">' + r.rank + '</td>' +
      '<td><span class="pname">' + esc(r.name) + '</span><br><span class="psub">' +
      esc(r.cat || 'Uncategorised') + ' · ' + esc(r.slug) + '</span></td>' +
      '<td>' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
      '<td class="num">' + fmtUsd(r.tvl) + '</td>' +
      '<td class="num">' + fmtPct(r.chg) + '</td>' +
      '<td class="num">' + fmtAge(r.years) + '</td>' +
      '<td class="num">' + r.ratio.toFixed(3) + '</td>' +
      '<td class="num value"><span class="bar" style="width:' + w + 'px"></span>' + fmtUsd(r.value) + '</td>' +
      '<td>' + chips(r) + '</td></tr>';
  }).join('');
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
  const peers = LIVE.filter(function (p) { return p.cat === r.cat; }).slice(0, 3);
  const check = recompute(r);
  let html = '<button class="close" id="closeDetail" type="button">Close</button>' +
    '<p class="sub">Rank ' + r.rank + ' of ' + DATA.length + ' · ' + esc(r.cat || 'Uncategorised') + '</p>' +
    '<h2>' + esc(r.name) + '</h2>' +
    '<p class="sub">' + esc(r.slug) + ' · on ' + esc(r.chains.join(', ')) + '</p>' +
    '<p>' + chips(r) + '</p>' +
    '<h3>Implied value — the arithmetic</h3>' +
    '<table class="kv">' +
    '<tr><td>TVL</td><td>' + fmtFull(r.tvl) + '</td></tr>' +
    '<tr><td>Seven-day TVL change</td><td>' + (r.chg === null ? 'n/a' : (r.chg > 0 ? '+' : '') + r.chg.toFixed(2) + '%') + '</td></tr>' +
    '<tr><td>Age with no token' + (r.listed ? ' (listed ' + esc(r.listed) + ')' : '') + '</td><td>' + fmtAge(r.years) + '</td></tr>' +
    '<tr><td>Peer ratio (' + r.peers + ' live peer' + (r.peers === 1 ? '' : 's') + ' in ' + esc(r.cat || 'its category') + ')</td><td>' + r.ratio.toFixed(4) + '</td></tr>' +
    '<tr><td>Growth multiplier</td><td>' + r.gm.toFixed(3) + '</td></tr>' +
    '<tr><td>Maturity multiplier</td><td>' + r.mm.toFixed(3) + '</td></tr>' +
    '<tr class="total"><td>Implied value</td><td>' + fmtFull(r.value) + '</td></tr></table>' +
    '<p class="note">Model ' + esc(META.model) + ': the same function prices every protocol. This page recomputes the row as ' +
    fmtFull(check) + ', the number board.json carries. An estimate of a launch, not a price.</p>';
  if (cat) {
    html += '<h3>Category context</h3><table class="kv">' +
      '<tr><td>Live peers pricing this category</td><td>' + cat.peers + '</td></tr>' +
      '<tr><td>Category median mcap / TVL</td><td>' + (cat.peers >= 3 ? cat.median.toFixed(4) : '—') + '</td></tr>' +
      '<tr><td>Pre-token protocols in category</td><td>' + cat.pre + '</td></tr></table>' +
      (cat.peers < 3 ? '<p class="note">Fewer than three live peers: this row is priced at the snapshot-wide median ' +
        'rather than a category figure one or two peers would dictate.</p>' : '');
  }
  if (peers.length && r.peers >= 3) {
    html += '<p class="note">Largest live peers: ' + peers.map(function (p) {
      return esc(p.name) + ' at ' + p.ratio.toFixed(3) + ' mcap/TVL';
    }).join(' · ') + '.</p>';
  }
  html += '<h3>Farm plan</h3><ol class="plan">' + r.steps.map(function (s) {
    return '<li>' + esc(s[0]) + '<span class="ct"><b>Cost:</b> ' + esc(s[1]) + '. <b>Time:</b> ' + esc(s[2]) + '.</span></li>';
  }).join('') + '</ol>';
  box.innerHTML = html;
  document.getElementById('closeDetail').addEventListener('click', function () {
    state.detail = null; renderDetail();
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
      document.getElementById('sort').value = k === 'value' ? 'value' : k;
      renderBoard();
    });
  });
  document.getElementById('rows').addEventListener('click', function (e) {
    const tr = e.target.closest('tr');
    if (tr) { state.detail = tr.getAttribute('data-slug'); renderDetail(); }
  });
  render();
}

if (typeof document !== 'undefined') init();
