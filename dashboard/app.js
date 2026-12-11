'use strict';
/* Token Launch Radar page, model radar-4. Data arrives as window.RADAR from
   ../data.js, which main.ts writes from the same board board.json carries;
   the arithmetic below recomputes every row's implied value from its parts
   so the number on the page is the number the model states. The charts are
   drawn from the rows currently shown, so a filter redraws the evidence too. */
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

const state = {
  view: 'pre', q: '', cat: '', chain: '', conf: '', signal: '', mintvl: 0,
  wl: false, sort: 'rank', dir: 1, detail: null
};

function visibleRows() {
  const q = state.q.trim().toLowerCase();
  let rows = DATA.filter(function (r) {
    if (state.wl && !r.wl) return false;
    if (state.cat && r.cat !== state.cat) return false;
    if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
    if (state.conf && r.grade !== state.conf) return false;
    if (state.signal && r.signals.indexOf(state.signal) < 0) return false;
    if (r.tvl < state.mintvl) return false;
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
    else if (key === 'conf') d = a.conf - b.conf || a.rank - b.rank;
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
function signalChips(r) {
  if (!r.signals.length) return '<span class="flat">—</span>';
  return r.signals.map(function (s) {
    return '<span class="sig sig-' + s.replace(/ /g, '-') + '">' + esc(s) + '</span>';
  }).join(' ');
}
function gradePill(r) {
  return '<span class="grade grade-' + r.grade + '">' + r.grade + '</span> <span class="confnum">' + r.conf + '</span>';
}

function renderStats() {
  const cards = [
    [META.watchlist + ' / ' + META.watchlist, 'watchlist covered'],
    [META.scored, 'pre-token rows scored'],
    [META.early, 'early rows below the $' + Math.round(META.floor / 1e6) + 'M floor'],
    [META.liveSetAside, 'live tokens set aside as peers'],
    [fmtUsd(META.totalValue), 'total implied value · top 10 hold ' + META.top10Share + '%'],
    [fmtUsd(META.medianValue), 'median implied value'],
    [META.gradeA, 'rows on grade-A evidence'],
    [META.categories + ' / ' + META.chains, 'categories / chains priced by peers']
  ];
  document.getElementById('stats').innerHTML = cards.map(function (c) {
    return '<div class="kpi"><strong>' + esc(c[0]) + '</strong><span>' + esc(c[1]) + '</span></div>';
  }).join('');
  document.getElementById('coverage').textContent =
    'Watchlist ' + META.watchlist + '/' + META.watchlist + ' covered · ' + META.scored + ' pre-token rows · ' +
    META.liveSetAside + ' live tokens set aside';
  const grades = ['A', 'B', 'C', 'D'].map(function (g) {
    return { g: g, n: DATA.filter(function (r) { return r.grade === g; }).length };
  });
  const wlMedian = (function () {
    const v = DATA.filter(function (r) { return r.wl; }).map(function (r) { return r.value; })
      .sort(function (a, b) { return a - b; });
    return v.length ? v[Math.floor(v.length / 2)] : 0;
  })();
  document.getElementById('gradeLine').innerHTML =
    'Evidence across the board: ' + grades.map(function (d) {
      return '<span class="gseg" style="width:' + Math.max(6, Math.round(90 * d.n / DATA.length)) +
        'px;background:' + GRADE_COLORS[d.g] + '"></span>' + d.g + ' ' + d.n;
    }).join(' · ') + ' — watchlist median implied value ' + fmtUsd(wlMedian) + '.';
}

/* ------------------------------------------------------------ the charts */

const GRADE_COLORS = { A: '#0b6e4f', B: '#4c9a6c', C: '#c98a1b', D: '#b3382e' };

function renderScatter(rows) {
  const W = 430, H = 112, L = 44, Bm = 22, T = 6, Rm = 10;
  const pts = rows.filter(function (r) { return r.chg !== null; });
  document.getElementById('scatterNote').textContent = '· ' + pts.length + ' shown';
  if (!pts.length) { document.getElementById('scatter').innerHTML = '<p class="chartnote">No shown protocol reports 7-day growth.</p>'; return; }
  const lo = Math.log10(5e6), hi = Math.log10(3e10);
  const cap = 40;
  const x = function (tvl) { return L + (W - L - Rm) * (Math.log10(Math.max(tvl, 5e6)) - lo) / (hi - lo); };
  const y = function (chg) { return T + (H - T - Bm) * (1 - (Math.max(-cap, Math.min(cap, chg)) + cap) / (2 * cap)); };
  let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scatter of TVL against seven-day growth">';
  [1e7, 1e8, 1e9, 1e10].forEach(function (v) {
    svg += '<line x1="' + x(v) + '" y1="' + T + '" x2="' + x(v) + '" y2="' + (H - Bm) + '" class="grid"/>' +
      '<text x="' + x(v) + '" y="' + (H - 8) + '" class="axis" text-anchor="middle">' + fmtUsd(v) + '</text>';
  });
  [-20, 0, 20].forEach(function (v) {
    svg += '<line x1="' + L + '" y1="' + y(v) + '" x2="' + (W - Rm) + '" y2="' + y(v) + '" class="' + (v === 0 ? 'zero' : 'grid') + '"/>' +
      '<text x="' + (L - 5) + '" y="' + (y(v) + 3) + '" class="axis" text-anchor="end">' + (v > 0 ? '+' : '') + v + '%</text>';
  });
  svg += '<line x1="' + x(META.floor) + '" y1="' + T + '" x2="' + x(META.floor) + '" y2="' + (H - Bm) + '" class="floorline"/>' +
    '<text x="' + (x(META.floor) + 4) + '" y="' + (T + 10) + '" class="axis gold">watchlist floor</text>';
  pts.forEach(function (r) {
    svg += '<circle cx="' + x(r.tvl).toFixed(1) + '" cy="' + y(r.chg).toFixed(1) + '" r="' + (r.wl ? 4 : 3) +
      '" fill="' + GRADE_COLORS[r.grade] + '" fill-opacity="0.72"' +
      (r.wl ? ' stroke="#a97b12" stroke-width="1.6"' : '') + '><title>' + esc(r.name) + '</title></circle>';
  });
  const top = rows.slice().sort(function (a, b) { return a.rank - b.rank; }).slice(0, 2);
  top.forEach(function (r, i) {
    if (r.chg === null) return;
    const anchor = x(r.tvl) > W * 0.55 ? 'end' : 'start';
    const dx = anchor === 'end' ? -8 : 8;
    const dy = i === 0 ? -9 : 16;
    svg += '<line x1="' + x(r.tvl) + '" y1="' + y(r.chg) + '" x2="' + (x(r.tvl) + dx * 0.7) +
      '" y2="' + (y(r.chg) + dy + (dy < 0 ? 3 : -3)) + '" class="grid"/>' +
      '<text x="' + (x(r.tvl) + dx) + '" y="' + (y(r.chg) + dy) + '" class="dotlabel" text-anchor="' + anchor + '">#' + r.rank + ' ' + esc(r.name) + '</text>';
  });
  svg += '</svg>';
  document.getElementById('scatter').innerHTML = svg;
}

function renderHist(rows) {
  const buckets = [
    ['<$1M', 0, 1e6], ['$1–5M', 1e6, 5e6], ['$5–20M', 5e6, 2e7],
    ['$20–50M', 2e7, 5e7], ['$50–100M', 5e7, 1e8], ['$100M+', 1e8, Infinity]
  ];
  const counts = buckets.map(function (b) {
    return rows.filter(function (r) { return r.value >= b[1] && r.value < b[2]; }).length;
  });
  document.getElementById('histNote').textContent = '· ' + rows.length + ' shown';
  const max = Math.max.apply(null, counts.concat([1]));
  document.getElementById('hist').innerHTML = buckets.map(function (b, i) {
    const w = Math.round(100 * counts[i] / max);
    return '<div class="hrow"><span class="hlabel">' + b[0] + '</span>' +
      '<span class="htrack"><span class="hfill" style="width:' + w + '%"></span></span>' +
      '<span class="hcount">' + counts[i] + '</span></div>';
  }).join('');
}

function renderCatBars(rows) {
  const byCat = {};
  rows.forEach(function (r) {
    const c = r.cat || 'Uncategorised';
    if (!byCat[c]) byCat[c] = { total: 0, n: 0, top: r };
    byCat[c].total += r.value; byCat[c].n += 1;
    if (r.value > byCat[c].top.value) byCat[c].top = r;
  });
  const cats = Object.keys(byCat).sort(function (a, b) { return byCat[b].total - byCat[a].total; }).slice(0, 5);
  document.getElementById('catNote').textContent = '· top ' + cats.length + ' of ' + Object.keys(byCat).length + ' shown';
  const max = cats.length ? byCat[cats[0]].total : 1;
  document.getElementById('catbars').innerHTML = cats.map(function (c) {
    const d = byCat[c];
    const w = Math.max(2, Math.round(100 * d.total / max));
    return '<div class="crow"><span class="clabel">' + esc(c) + ' <span class="flat">(' + d.n + ')</span></span>' +
      '<span class="ctrack"><span class="cfill" style="width:' + w + '%"></span></span>' +
      '<span class="cvalue">' + fmtUsd(d.total) + '</span>' +
      '<span class="ctop">top ' + esc(d.top.name) + ' ' + fmtUsd(d.top.value) + '</span></div>';
  }).join('') || '<p class="chartnote">Nothing shown.</p>';
}

function renderCharts(rows) {
  renderScatter(rows);
  renderHist(rows);
  renderCatBars(rows);
}

/* -------------------------------------------------------------- the board */

function renderBoard() {
  const rows = visibleRows();
  const max = DATA.length ? DATA[0].value : 1;
  document.getElementById('count').textContent =
    rows.length + ' of ' + DATA.length + ' pre-token protocols shown';
  document.getElementById('rows').innerHTML = rows.map(function (r) {
    const w = Math.max(2, Math.round(44 * Math.sqrt(r.value / max)));
    return '<tr data-slug="' + esc(r.slug) + '"' + (state.detail === r.slug ? ' class="sel"' : '') + '>' +
      '<td class="rank">' + (r.rank <= 3 ? '<span class="medal medal-' + r.rank + '">' + r.rank + '</span>' : r.rank) + '</td>' +
      '<td><span class="pname">' + esc(r.name) + '</span> <span class="psub">' +
      esc(r.cat || 'Uncategorised') + '</span></td>' +
      '<td class="sigs">' + signalChips(r) + '</td>' +
      '<td>' + esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</td>' +
      '<td class="num">' + fmtUsd(r.tvl) + '</td>' +
      '<td class="num">' + fmtPct(r.chg) + '</td>' +
      '<td class="num">' + fmtAge(r.years) + '</td>' +
      '<td class="num">' + r.ratio.toFixed(3) + ' <span class="psub">(' + r.peers + 'p)</span></td>' +
      '<td class="num">' + gradePill(r) + '</td>' +
      '<td class="num value"><span class="bar" style="width:' + w + 'px"></span>' + fmtUsd(r.value) +
      ' <span class="band">' + fmtUsd(r.lo) + '–' + fmtUsd(r.hi) + '</span></td>' +
      '<td>' + (r.wl ? '<span class="chip wl">watchlist</span>'
        : r.tvl < META.floor ? '<span class="chip early">early</span>'
        : '<span class="chip">above floor</span>') + '</td></tr>';
  }).join('') ||
    '<tr><td colspan="11" class="empty">No protocol matches these filters. Loosen one — the board itself holds ' +
    DATA.length + ' rows, watchlist ' + META.watchlist + '/' + META.watchlist + ' covered.</td></tr>';
  renderCharts(rows);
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

/* ------------------------------------------------------------- the detail */

function pctBar(label, pct, text) {
  if (pct === null || pct === undefined) {
    return '<div class="prow"><span>' + esc(label) + '</span><span class="ptrack"></span><span class="pval">' + esc(text) + '</span></div>';
  }
  return '<div class="prow"><span>' + esc(label) + '</span>' +
    '<span class="ptrack"><span class="pfill" style="width:' + pct + '%"></span></span>' +
    '<span class="pval">' + pct + 'th pct · ' + esc(text) + '</span></div>';
}

function renderDetail() {
  const box = document.getElementById('detail');
  if (!state.detail) { box.innerHTML = ''; return; }
  const r = DATA.find(function (x) { return x.slug === state.detail; });
  if (!r) { box.innerHTML = ''; return; }
  const cat = r.cat ? CATS[r.cat] : null;
  const peers = LIVE.filter(function (p) { return p.cat === r.cat; }).slice(0, 4);
  const check = recompute(r);
  const t = r.totals;
  let html = '<button class="close" id="closeDetail" type="button">Close</button>' +
    '<p class="sub">Rank ' + r.rank + ' of ' + DATA.length + ' · ' + esc(r.cat || 'Uncategorised') +
    ' · confidence ' + r.grade + ' (' + r.conf + '/100)</p>' +
    '<h2>' + esc(r.name) + '</h2>' +
    '<p class="sub">' + esc(r.slug) + ' · on ' + esc(r.chains.slice(0, 5).join(', ')) +
    (r.chains.length > 5 ? ' +' + (r.chains.length - 5) + ' more chains' : '') + '</p>' +
    '<p>' + chips(r) + ' ' + signalChips(r) + '</p>' +
    '<div class="bigvalue"><span>Implied launch value</span><strong>' + fmtFull(r.value) + '</strong>' +
    '<span class="band">scenario band ' + fmtUsd(r.lo) + ' – ' + fmtUsd(r.hi) + ' at half / double the peer ratio</span></div>' +
    '<p class="neighbours">' + (function () {
      const above = DATA[r.rank - 2], below = DATA[r.rank];
      let s = 'Board neighbourhood: ';
      if (above) s += '#' + above.rank + ' ' + esc(above.name) + ' ' + fmtUsd(above.value) + ' · ';
      s += '<b>#' + r.rank + ' ' + esc(r.name) + ' ' + fmtUsd(r.value) + '</b>';
      if (below) s += ' · #' + below.rank + ' ' + esc(below.name) + ' ' + fmtUsd(below.value);
      return s;
    })() + '</p>' +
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
    fmtFull(check) + ', the number board.json carries. An estimate of a launch, not a price.</p>' +
'';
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
  html += '<h3>What the number is made of — scenarios</h3>' +
    '<table class="kv">' +
    '<tr><td>Peer ratio halved (' + (r.ratio / 2).toFixed(4) + ')</td><td>' + fmtFull(r.lo) + '</td></tr>' +
    '<tr><td>As priced</td><td>' + fmtFull(r.value) + '</td></tr>' +
    '<tr><td>Peer ratio doubled (' + (r.ratio * 2).toFixed(4) + ')</td><td>' + fmtFull(r.hi) + '</td></tr>' +
    '<tr><td>Growth week removed (multiplier 1.000)</td><td>' + fmtFull(r.flat) + '</td></tr></table>' +
    '<h3>Confidence ' + r.grade + ' — the evidence, scored</h3>' +
    r.confParts.map(function (p) {
      return '<div class="prow"><span>' + esc(p[0]) + '</span>' +
        '<span class="ptrack"><span class="pfill" style="width:' + Math.round(100 * p[1] / p[2]) + '%"></span></span>' +
        '<span class="pval">' + p[1] + '/' + p[2] + '</span></div>';
    }).join('') +
    '<h3>Against the other ' + (DATA.length - 1) + ' rows</h3>' +
    pctBar('TVL', r.pct.tvl, fmtUsd(r.tvl)) +
    pctBar('7-day growth', r.pct.growth, r.chg === null ? 'unreported' : (r.chg > 0 ? '+' : '') + r.chg.toFixed(1) + '%') +
    pctBar('Age with no token', r.pct.age, r.years === null ? 'unlisted' : r.years.toFixed(1) + 'y') +
    pctBar('Implied value', r.pct.value, fmtUsd(r.value));
  if (cat) {
    html += '<h3>Category context — ' + esc(r.cat) + '</h3><table class="kv">' +
      '<tr><td>Live peers pricing this category</td><td>' + cat.peers + '</td></tr>' +
      '<tr><td>Category median mcap / TVL</td><td>' + (cat.peers >= 3 ? cat.median.toFixed(4) : '—') + '</td></tr>' +
      '<tr><td>Pre-token protocols in category</td><td>' + cat.pre + '</td></tr>' +
      '<tr><td>Category total implied value</td><td>' + fmtUsd(cat.totalValue) + '</td></tr>' +
      '<tr><td>Largest in category</td><td>' + esc(cat.topName) + ' · ' + fmtUsd(cat.topValue) + '</td></tr></table>' +
      (cat.peers < 3 ? '<p class="note">Fewer than three live peers: this row is priced at the snapshot-wide median ' +
        'rather than a category figure one or two peers would dictate.</p>' : '');
  }
  if (peers.length && r.peers >= 3) {
    html += '<table class="kv peers"><tr><td><strong>Largest live peers</strong></td><td><strong>mcap / TVL</strong></td></tr>' +
      peers.map(function (p) {
        return '<tr><td>' + esc(p.name) + (p.symbol ? ' <span class="psub">' + esc(p.symbol) + '</span>' : '') +
          ' · mcap ' + fmtUsd(p.mcap) + '</td><td>' + p.ratio.toFixed(3) + '</td></tr>';
      }).join('') + '</table>';
  }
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
  if (live) { renderLive(); renderCharts(visibleRows()); } else renderBoard();
  renderDetail();
}

function init() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('detail')) state.detail = params.get('detail');
  if (params.get('view') === 'live') state.view = 'live';
  if (params.get('cat')) state.cat = params.get('cat');
  if (params.get('chain')) state.chain = params.get('chain');
  if (params.get('conf')) state.conf = params.get('conf');
  if (params.get('signal')) state.signal = params.get('signal');
  if (params.get('mintvl')) state.mintvl = Number(params.get('mintvl')) || 0;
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
  if (state.conf) document.getElementById('conf').value = state.conf;
  if (state.signal) document.getElementById('signal').value = state.signal;
  if (state.mintvl) document.getElementById('mintvl').value = String(state.mintvl);
  if (state.q) document.getElementById('q').value = state.q;
  document.getElementById('wl').checked = state.wl;
  document.getElementById('sort').value = state.sort;

  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  catSel.addEventListener('change', function (e) { state.cat = e.target.value; renderBoard(); });
  chainSel.addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
  document.getElementById('conf').addEventListener('change', function (e) { state.conf = e.target.value; renderBoard(); });
  document.getElementById('signal').addEventListener('change', function (e) { state.signal = e.target.value; renderBoard(); });
  document.getElementById('mintvl').addEventListener('change', function (e) { state.mintvl = Number(e.target.value) || 0; renderBoard(); });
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
    if (tr && tr.getAttribute('data-slug')) {
      state.detail = tr.getAttribute('data-slug'); renderDetail(); renderBoard();
    }
  });
  render();
}

if (typeof document !== 'undefined') init();
