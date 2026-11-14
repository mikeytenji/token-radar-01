'use strict';
/* Compact board rows: [slug, name, rank, implied_value_usd, category, chains, tvl_usd, change_7d] */
const ROWS = /*ROWS*/[];
const META = /*META*/{};

function money(n) { return '$' + n.toLocaleString('en-US'); }
function chainOf(r) { return r.chains.length ? r.chains[0] : 'its home chain'; }

function coreStep(r) {
  const chain = chainOf(r);
  switch (r.category) {
    case 'Dexs':
      return 'Swap ' + money(100) + '–' + money(500) + ' between two major assets through ' + r.name + ' on ' + chain + ': one trade costs the pool fee plus roughly $1–$5 in gas, takes 2–5 minutes to confirm, and a second swap on a different pair the following week counts as a separate interaction.';
    case 'Lending':
      return 'Supply ' + money(100) + '–' + money(500) + ' of collateral to ' + r.name + '\'s lending markets on ' + chain + ', then borrow a small amount against it: the supply takes one approval plus one deposit transaction, roughly $2–$8 in gas, and 5–10 minutes end to end.';
    case 'Yield':
      return 'Deposit ' + money(100) + '–' + money(500) + ' into ' + r.name + '\'s highest-TVL vault on ' + chain + ' and leave it earning: the deposit is one approval plus one transaction, roughly $2–$8 in gas, and the position starts accruing yield within the same block.';
    case 'RWA':
      return 'Buy ' + money(100) + '–' + money(500) + ' of ' + r.name + '\'s tokenised asset on ' + chain + ' and hold it in your own wallet: the purchase is a single transaction, roughly $2–$8 in gas, and holding the asset on-chain is itself the farming position.';
    case 'Derivatives':
    case 'Perps':
      return 'Open a small ' + money(50) + '–' + money(200) + ' perpetual position on ' + r.name + ' on ' + chain + ' with low leverage and a stop in place: opening costs one transaction, roughly $2–$8 in gas, and close it after a few days rather than leaving it open indefinitely.';
    case 'CDP':
      return 'Lock ' + money(200) + '–' + money(1000) + ' of collateral in ' + r.name + ' on ' + chain + ' to mint its stablecoin, then use a little of the minted amount: minting takes one approval plus one transaction, roughly $2–$8 in gas, and 5–10 minutes.';
    default:
      return 'Use ' + r.name + '\'s main product on ' + chain + ' with ' + money(100) + '–' + money(500) + ': one real interaction costs a single transaction, roughly $1–$5 in gas, and 5–10 minutes, and doing it again on a different week counts as a second touch.';
  }
}

/* Six concrete steps, each with a cost and a time, built from the protocol's own fields. */
function farmSteps(r) {
  const chain = chainOf(r);
  return [
    'Move ' + money(200) + '–' + money(1000) + ' of stablecoins to ' + chain + ' using the chain\'s official bridge; budget $2–$10 in gas and 10–30 minutes for the transfer to finalise, and keep a little native gas token aside for later transactions.',
    coreStep(r),
    'Repeat the core action at least once a week for 4–8 weeks: each repeat costs one transaction, roughly $1–$5 in gas on ' + chain + ', and 5–15 minutes of your time; steady repeat use is what most farming snapshots reward.',
    'Check ' + r.name + '\'s points, quests or leaderboard page every week and finish any free task it lists; a task usually takes 5–20 minutes, costs nothing but a signature, and keeps your address on its activity list.',
    'Leave the position open for at least 30–90 days without withdrawing it: closing early can reset time-weighted snapshots, and an open position costs nothing to hold beyond the gas you already paid.',
    'If ' + r.name + ' launches a token, claim only through its official app and announcements; claiming usually takes one transaction, $1–$10 in gas, and a few minutes, and never sign a claim link sent to you by DM or email.'
  ];
}

function asObject(a) {
  return { slug: a[0], name: a[1], rank: a[2], implied_value_usd: a[3], category: a[4], chains: a[5], tvl_usd: a[6], change_7d: a[7] };
}
const DATA = ROWS.map(asObject);

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function fmtUsd(n) {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + n;
}
function fmtPct(v) {
  if (v === null || v === undefined) return '<span class="flat">n/a</span>';
  const cls = v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
  return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
}

const state = { q: '', cat: '', chain: '', sort: 'rank', dir: 1, detail: null };

function visibleRows() {
  const q = state.q.trim().toLowerCase();
  let rows = DATA.filter(function (r) {
    if (state.cat && r.category !== state.cat) return false;
    if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
    if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
    return true;
  });
  const key = state.sort;
  rows = rows.slice().sort(function (a, b) {
    let d = 0;
    if (key === 'tvl') d = a.tvl_usd - b.tvl_usd;
    else if (key === 'growth') d = (a.change_7d || 0) - (b.change_7d || 0);
    else if (key === 'name') d = a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    else d = a.rank - b.rank;
    return d * state.dir;
  });
  return rows;
}

function render() {
  const rows = visibleRows();
  document.getElementById('count').textContent =
    rows.length + ' of ' + DATA.length + ' ranked protocols shown (snapshot ' + (META.asOf || '') + ')';
  document.getElementById('rows').innerHTML = rows.map(function (r) {
    return '<tr data-slug="' + esc(r.slug) + '"><td class="rank">' + r.rank + '</td>' +
      '<td><b>' + esc(r.name) + '</b><br><span class="cat">' + esc(r.slug) + '</span></td>' +
      '<td><span class="cat">' + esc(r.category || '—') + '</span></td>' +
      '<td>' + esc(r.chains.slice(0, 3).join(', ')) + '</td>' +
      '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
      '<td class="num">' + fmtPct(r.change_7d) + '</td>' +
      '<td class="num value">' + fmtUsd(r.implied_value_usd) + '</td></tr>';
  }).join('');
  renderDetail();
}

function renderDetail() {
  const box = document.getElementById('detail');
  if (!state.detail) { box.innerHTML = ''; return; }
  const r = DATA.find(function (x) { return x.slug === state.detail; });
  if (!r) { box.innerHTML = ''; return; }
  box.innerHTML = '<button class="close" id="closeDetail">Close ×</button>' +
    '<h2>#' + r.rank + ' — ' + esc(r.name) + '</h2>' +
    '<div class="stats"><span>Implied value <b>' + fmtUsd(r.implied_value_usd) + '</b></span>' +
    '<span>TVL <b>' + fmtUsd(r.tvl_usd) + '</b></span>' +
    '<span>7-day change <b>' + (r.change_7d === null ? 'n/a' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') + '</b></span>' +
    '<span>Category <b>' + esc(r.category || '—') + '</b></span>' +
    '<span>Chains <b>' + esc(r.chains.join(', ')) + '</b></span></div>' +
    '<p>Records no token in the snapshot. Value = TVL × category peer median mcap/TVL × growth × time with no token.</p>' +
    '<h3>How to farm it</h3><ol>' + farmSteps(r).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
  document.getElementById('closeDetail').addEventListener('click', function () {
    state.detail = null; render();
  });
}

function init() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('detail')) state.detail = params.get('detail');
  if (params.get('category')) state.cat = params.get('category');
  if (params.get('q')) state.q = params.get('q');

  const cats = Array.from(new Set(DATA.map(function (r) { return r.category; }).filter(Boolean))).sort();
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
  if (state.q) document.getElementById('q').value = state.q;

  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
  catSel.addEventListener('change', function (e) { state.cat = e.target.value; render(); });
  chainSel.addEventListener('change', function (e) { state.chain = e.target.value; render(); });
  document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });
  document.querySelectorAll('th[data-sort]').forEach(function (th) {
    th.addEventListener('click', function () {
      const k = th.getAttribute('data-sort');
      if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = 1; }
      document.getElementById('sort').value = k;
      render();
    });
  });
  document.getElementById('rows').addEventListener('click', function (e) {
    const tr = e.target.closest('tr');
    if (tr) { state.detail = tr.getAttribute('data-slug'); render(); window.scrollTo(0, 0); }
  });
  document.getElementById('asof').textContent = META.asOf || '';
  render();
}

if (typeof module !== 'undefined') module.exports = { farmSteps: farmSteps, coreStep: coreStep, DATA: DATA };
if (typeof document !== 'undefined') init();
