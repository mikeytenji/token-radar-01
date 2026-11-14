// Local gate check for the token-radar entry: board.json, dashboard source,
// dossier shape and the farm-step agreement between main.ts and app.js.
// Usage: node validate.mjs <out-dir> <snapshot.json>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const outDir = process.argv[2] ?? 'out';
const snapPath = process.argv[3];
if (!snapPath) { process.stderr.write('usage: node validate.mjs <out-dir> <snapshot.json>\n'); process.exit(2); }

const snap = JSON.parse(readFileSync(snapPath, 'utf8'));
const board = JSON.parse(readFileSync(join(outDir, 'board.json'), 'utf8'));
const rows = board.rows;
const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

const snapSlugs = new Set(snap.protocols.map((p) => p.slug));
const bySlug = new Map(snap.protocols.map((p) => [p.slug, p]));

check('board rows 150-200', rows.length >= 150 && rows.length <= 200, `${rows.length} rows`);
check('watchlist fully covered', snap.watchlist.every((s) => rows.some((r) => r.slug === s)),
  `${rows.filter((r) => snap.watchlist.includes(r.slug)).length}/${snap.watchlist.length} watchlist slugs`);
check('all slugs in snapshot', rows.every((r) => snapSlugs.has(r.slug)));
check('slugs unique', new Set(rows.map((r) => r.slug)).size === rows.length);
check('ranks exactly 1..N', rows.every((r, i) => r.rank === i + 1));
let nonIncreasing = true; let prev = Infinity; let allEqual = rows.length > 1; let first = null;
for (const r of rows) {
  if (r.implied_value_usd > prev) nonIncreasing = false;
  if (first === null) first = r.implied_value_usd; else if (r.implied_value_usd !== first) allEqual = false;
  prev = r.implied_value_usd;
}
check('implied values non-increasing with rank', nonIncreasing);
check('implied values not all equal', !allEqual);
check('implied values positive whole dollars', rows.every((r) => Number.isInteger(r.implied_value_usd) && r.implied_value_usd > 0));
check('all rows record no token', rows.every((r) => { const p = bySlug.get(r.slug); return p && p.gecko_id === null && p.symbol === null; }));
let stepsOk = true; let stepDetail = '';
for (const r of rows) {
  if (r.farm_steps.length < 3 || r.farm_steps.length > 12) { stepsOk = false; stepDetail = `${r.slug}: ${r.farm_steps.length} steps`; break; }
  for (const s of r.farm_steps) {
    const t = s.trim();
    if (t.length < 20 || t.length > 600) { stepsOk = false; stepDetail = `${r.slug}: step ${t.length} chars`; break; }
  }
  if (!stepsOk) break;
}
check('farm_steps 3-12, each 20-600 chars', stepsOk, stepDetail);
check('names non-empty', rows.every((r) => typeof r.name === 'string' && r.name.length > 0));

// Dashboard source: total bytes and no network addresses.
const dashDir = join(outDir, 'dashboard');
const dashFiles = readdirSync(dashDir).filter((f) => statSync(join(dashDir, f)).isFile());
let dashBytes = 0; let netOk = true;
for (const f of dashFiles) {
  const buf = readFileSync(join(dashDir, f));
  dashBytes += buf.length;
  if (f.endsWith('.html') || f.endsWith('.css') || f.endsWith('.js')) {
    if (buf.includes('http://') || buf.includes('https://')) netOk = false;
  }
}
check('dashboard source <= 60000 bytes', dashBytes <= 60000, `${dashBytes} bytes across ${dashFiles.length} files`);
check('no http(s) addresses in dashboard source', netOk);
check('dashboard has index.html + css + js',
  dashFiles.includes('index.html') && dashFiles.some((f) => f.endsWith('.css')) && dashFiles.some((f) => f.endsWith('.js')));

// Dossier: present, <= 1.5 MiB, and its text holds the whole dashboard source.
const dossier = JSON.parse(readFileSync(join(outDir, 'dossier.json'), 'utf8'));
const dossierBytes = statSync(join(outDir, 'dossier.json')).size;
check('dossier <= 1.5 MiB', dossierBytes <= 1572864, `${dossierBytes} bytes`);
check('dossier schema + 3 images', dossier.schema === 'makefun/dossier/v1' && dossier.images.length === 3, `${dossier.images.length} images`);
check('dossier text holds whole source (no cut)', !dossier.text.includes('[Cut at'));

// Farm-step agreement: app.js generator vs board.json steps for every row.
const app = await import(join(process.cwd(), outDir, 'dashboard', 'app.js')).catch(() => null);
if (app && app.farmSteps) {
  let agree = true; let bad = '';
  for (const r of rows) {
    const p = bySlug.get(r.slug);
    const obj = { slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d };
    const gen = app.farmSteps(obj);
    if (JSON.stringify(gen) !== JSON.stringify(r.farm_steps)) { agree = false; bad = r.slug; break; }
  }
  check('app.js farm steps match board.json for all rows', agree, bad);
} else {
  check('app.js farm steps match board.json for all rows', false, 'could not load app.js in node');
}

console.log(`\nTop 5: ${rows.slice(0, 5).map((r) => `#${r.rank} ${r.slug} $${r.implied_value_usd.toLocaleString('en-US')}`).join(' | ')}`);
console.log(failures.length === 0 ? 'ALL CHECKS PASSED' : `${failures.length} CHECK(S) FAILED: ${failures.join(', ')}`);
process.exit(failures.length === 0 ? 0 : 1);
