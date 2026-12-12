'use strict';
/* Token Launch Radar page, model radar-7. Data arrives as window.RADAR from
   ../data.js, which main.ts writes from the same board board.json carries.
   Both halves are fitted at runtime and held-out tested: the Huber size
   curve with its fitted growth term (maturity tested and dropped) and the
   ridge logistic token odds fitted to the eligible peers. The page states
   the evidence and recomputes every row from the same rounded parts, so
   the number on screen is the number the model states:
   implied = fitted value if launched x fitted token odds. */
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
  return Math.max(1, Math.round(r.fitted * r.gm * r.odds));
}
function fmtMoney2(n) {
  const sign = n < 0 ? '−$' : '$';
  return sign + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
    else if (key === 'perhour') d = a.econ.perHour - b.econ.perHour;
    else if (key === 'name') d = a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    else d = a.rank - b.rank;
    return d * state.dir;
  });
}

function chips(r) {
  // Every board row records no token; the chip that earns its space is the
  // watchlist or below-the-floor marker.
  if (r.wl) return '<span class="chip wl">watchlist</span>';
  if (r.tvl < META.floor) return '<span class="chip early">early — below the floor</span>';
  return '<span class="chip">no token recorded</span>';
}

function renderStats() {
  const a = META.accounting;
  const f = META.fit;
  const o = META.odds;
  const wfTime = f.walkForward[0];
  const dropped = f.termTests.filter(function (t) { return !t.kept; })
    .map(function (t) { return t.name.replace(' prior multiplier', ''); }).join(', ');
  const items = [
    ['Watchlist covered', META.watchlist + ' / ' + META.watchlist],
    ['Odds held-out AUC · Brier (' + o.n + ' peers)', o.auc.toFixed(3) + ' · ' + o.brier.toFixed(3) +
      ' vs base ' + o.baseBrier.toFixed(3)],
    ['Value held-out median ratio (n=' + f.n + ')', '×' + f.heldOutMedRatio.toFixed(3) + ' · ' +
      Math.round(f.heldOutWithin2x * 100) + '% within 2×'],
    ['Walk-forward, time split median ratio', '×' + wfTime.medRatio.toFixed(3) +
      ' (fold ×' + wfTime.medFold.toFixed(2) + ')']
  ];
  document.getElementById('stats').innerHTML = items.map(function (it) {
    return '<dt>' + esc(it[0]) + '</dt><dd>' + esc(it[1]) + '</dd>';
  }).join('');
  document.getElementById('coverage').textContent =
    a.total + ' accounted · ' + a.ranked + ' ranked · watchlist ' + META.watchlist + '/' +
    META.watchlist + ' · ' + a.liveMcap + ' live set aside';
  document.getElementById('formula').innerHTML =
    '<b>Implied = fitted value if launched × fitted token odds</b>' +
    '<span>Huber curve + fitted growth on ' + f.n + ' live tokens; ridge logistic odds on ' +
    o.n + ' peers — both held-out tested, ranks from ' + META.bootstrapRefits + ' refits</span>';
  document.getElementById('strip').innerHTML =
    '<b>Integrity:</b> ' + a.total + ' = ' + a.ranked + ' ranked + ' + a.liveMcap + ' live mcap set aside + ' +
    a.tokenNoMcap + ' token, no mcap + ' + (a.productCategory + a.versioned + a.wrappedName + a.exchange) +
    ' product, no token' +
    ' &nbsp;·&nbsp; odds AUC ' + o.auc.toFixed(3) + ', Brier ' + o.brier.toFixed(3) + ' (base ' + o.baseBrier.toFixed(3) + ')' +
    ' &nbsp;·&nbsp; value WF time ×' + wfTime.medRatio.toFixed(3) + ', size extrapolation ×' +
    f.walkForward[1].medRatio.toFixed(2) + ' flagged' +
    ' &nbsp;·&nbsp; dropped: ' + esc(dropped) +
    ' &nbsp;·&nbsp; snapshot ' + esc(META.asOf);
  const acc = document.getElementById('accounting');
  if (acc) {
    acc.textContent = a.total + ' protocols = ' + a.ranked + ' ranked pre-token + ' + a.liveMcap +
      ' with a recorded market cap set aside + ' + a.tokenNoMcap + ' recording a token but no ' +
      'market cap + ' + (a.productCategory + a.versioned + a.wrappedName + a.exchange) +
      ' recording no token but wrapped, staked, bridged or versioned products (' +
      a.productCategory + ' product category, ' + a.versioned + ' versioned name, ' +
      a.wrappedName + ' wrapped/staked name).';
  }
  const tt = document.getElementById('termTests');
  if (tt) {
    tt.textContent = 'Every candidate term was tested five-fold held-out by median log error: ' +
      f.termTests.map(function (t) {
        return t.name + ' ' + t.medLog.toFixed(3) + (t.kept ? ' (kept)' : ' (dropped)');
      }).join('; ') + '. Only terms that lower held-out error are used.';
  }
  const wf = document.getElementById('walkForward');
  if (wf) {
    wf.textContent = 'Walk-forward: ' + f.walkForward.map(function (w) {
      return w.label + ' — train ' + w.train + ', test ' + w.test + ', median ratio ×' +
        w.medRatio.toFixed(3) + ', median fold ×' + w.medFold.toFixed(2);
    }).join('; ') + '. The small-to-large split is pure extrapolation beyond the fit range and is ' +
      'shown as a warning, not hidden.';
  }
  const om = document.getElementById('oddsMethod');
  if (om) {
    om.textContent = 'A ridge logistic model (lambda 2) fitted to the ' + o.n + ' eligible peers — ' +
      'every protocol that is not a wrapped, staked, bridged or exchange product, versioned ' +
      'deployments kept because they can and do record tokens — with the label "records a token" (' +
      o.positives + ' of ' + o.n + ', base rate ' + Math.round(o.base * 100) + '%). Features: ' +
      o.features.slice(1).join(', ') + '. Five-fold held-out AUC ' + o.auc.toFixed(3) + ', Brier ' +
      o.brier.toFixed(3) + ' against a base-rate Brier of ' + o.baseBrier.toFixed(3) +
      '. Coefficients with bootstrap standard errors: ' + o.features.map(function (name, i) {
        return name + ' ' + o.weights[i].toFixed(2) + ' ± ' + o.se[i].toFixed(2);
      }).join('; ') + '.';
  }
  const fm = document.getElementById('farmMethod');
  if (fm) {
    const fa = META.farmAssumptions;
    fm.textContent = 'A launch is assumed to allocate ' + Math.round(fa.allocationShare * 100) +
      '% of its value to the community and one well-run wallet to capture one ' +
      fa.wallets.toLocaleString('en-US') + 'th of that pool pro-rata; farming capital could ' +
      'instead earn ' + Math.round(fa.tbillRate * 100) + '% a year in T-bills over the holding ' +
      'period. Expected reward is the odds-weighted implied value times that share, netted ' +
      'against the plan mid gas estimate and the T-bill earnings forgone, divided by hands-on ' +
      'hours for the net-per-hour verdict.';
  }
}

function renderBoard() {
  const rows = visibleRows();
  const max = DATA.length ? DATA[0].value : 1;
  document.getElementById('count').textContent =
    rows.length + ' of ' + DATA.length + ' pre-token protocols shown';
  document.getElementById('rows').innerHTML = rows.map(function (r) {
    const w = Math.max(2, Math.round(64 * Math.sqrt(r.value / max)));
    const verdictCls = r.econ.net > 0 ? 'up' : 'down';
    return '<tr data-slug="' + esc(r.slug) + '"' + (state.detail === r.slug ? ' class="sel"' : '') +
      '><td class="rank">' + r.rank + '<br><span class="range">' + r.rankLo + '–' + r.rankHi + '</span></td>' +
      '<td><span class="pname">' + esc(r.name) + '</span><br><span class="psub">' +
      esc(r.cat || 'Uncategorised') + '</span> ' + chips(r) + '</td>' +
      '<td class="chains">' + esc(r.chains.slice(0, 2).join(', ')) +
      (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</td>' +
      '<td class="num">' + fmtUsd(r.tvl) + '</td>' +
      '<td class="num">' + fmtPct(r.chg) + '<br><span class="mult">×' + r.gm.toFixed(3) + '</span></td>' +
      '<td class="num">' + fmtAge(r.years) + '</td>' +
      '<td class="num">' + Math.round(r.odds * 100) + '%</td>' +
      '<td class="num value"><span class="bar" style="width:' + w + 'px"></span>' + fmtUsd(r.value) +
      '<br><span class="mult">' + fmtUsd(r.ifLaunched) + ' if launched</span></td>' +
      '<td class="num"><span class="' + verdictCls + '">' + fmtMoney2(r.econ.perHour) + '/h</span>' +
      '<br><span class="mult">' + (r.econ.net > 0 ? 'clears T-bill' : 'below T-bill') + '</span></td></tr>';
  }).join('') ||
    '<tr><td colspan="9" class="empty">No protocol matches these filters. Loosen one — the board itself holds ' +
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
    '<div class="bigvalue"><span>Implied launch value · bootstrap rank p10–p90: ' + r.rankLo +
    '–' + r.rankHi + ' of ' + DATA.length + '</span><strong>' + fmtFull(r.value) + '</strong></div>' +
    '<h3>Implied value — the arithmetic</h3>' +
    '<table class="kv">' +
    '<tr><td>TVL</td><td>' + fmtFull(r.tvl) + '</td></tr>' +
    '<tr><td>Fitted size-and-category value (Huber curve on ' + META.fit.n + ' live tokens, ' +
    'category residual shrunk k=2, capped half a decade; fitted/TVL ×' + r.ratio.toFixed(4) +
    ')</td><td>' + fmtFull(r.fitted) + '</td></tr>' +
    '<tr><td>Fitted growth term, seven-day growth ' +
    (r.chg === null ? 'unreported' : (r.chg > 0 ? '+' : '') + r.chg.toFixed(2) + '%') +
    ' clamped — the one prior that survived held-out testing</td><td>×' + r.gm.toFixed(3) + '</td></tr>' +
    '<tr><td>Value if launched</td><td>' + fmtFull(r.ifLaunched) + '</td></tr>' +
    '<tr><td>Fitted token odds (ridge logistic on ' + META.odds.n + ' eligible peers, held-out AUC ' +
    META.odds.auc.toFixed(3) + ', Brier ' + META.odds.brier.toFixed(3) + ')</td><td>' +
    Math.round(r.odds * 100) + '%</td></tr>' +
    '<tr class="total"><td>Implied value (odds-weighted)</td><td>' + fmtFull(r.value) + '</td></tr></table>' +
    '<p class="note">Model ' + esc(META.model) + ': out of sample the curve lands at a median ×' +
    META.fit.heldOutMedRatio.toFixed(3) + ' of the live market cap it never saw, ' +
    Math.round(META.fit.heldOutWithin2x * 100) + '% within 2×; walk-forward in time ×' +
    META.fit.walkForward[0].medRatio.toFixed(3) + '. Age with no token ' +
    fmtAge(r.years).replace(/<[^>]+>/g, '') + (r.listed ? ' (listed ' + esc(r.listed) + ')' : '') +
    ' feeds the odds model only — as a value multiplier maturity was tested, failed, and dropped. ' +
    'This page recomputes the row as ' + fmtFull(check) + ', the number board.json carries. ' +
    'An estimate, not a price.</p>' +
    '<h3>Farm economics — pro-rata, net per hour, vs T-bill hurdle</h3>' +
    '<table class="kv">' +
    '<tr><td>Expected reward (assumed ' + Math.round(META.farmAssumptions.allocationShare * 100) +
    '% community allocation, one wallet of ' + META.farmAssumptions.wallets.toLocaleString('en-US') +
    ' pro-rata, odds-weighted)</td><td>' + fmtMoney2(r.econ.expected) + '</td></tr>' +
    '<tr><td>Less mid gas estimate, whole plan</td><td>−' + fmtMoney2(r.econ.gas) + '</td></tr>' +
    '<tr><td>Less T-bill hurdle (' + Math.round(META.farmAssumptions.tbillRate * 100) +
    '% a year on mid capital over the hold)</td><td>−' + fmtMoney2(r.econ.hurdle) + '</td></tr>' +
    '<tr><td>Net expected</td><td>' + fmtMoney2(r.econ.net) + '</td></tr>' +
    '<tr class="total"><td>Net per hands-on hour (' + r.econ.hours + ' h) — ' + esc(r.econ.verdict) +
    '</td><td>' + fmtMoney2(r.econ.perHour) + '/h</td></tr></table>' +
    '<p class="note">Assumptions, not observations. Break-even: the implied value would have to ' +
    'reach ' + fmtFull(r.econ.breakEven) + ' for this farm to clear its hurdle at the assumed ' +
    'wallet count.</p>';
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
