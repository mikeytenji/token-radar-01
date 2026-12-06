// Token launch radar (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot, ranks the pre-token protocols by an
// implied launch value, writes the board to /output/board.json, injects the
// board's compact rows into the dashboard's app.js, copies dashboard/ and
// screenshots/ to /output, and writes /output/dossier.json with the vendored
// dossier builder.
//
// The value model uses only the snapshot's own figures. A protocol that
// records no token is priced the way the market prices the tokens that do
// trade: its TVL times the median market-cap-to-TVL ratio of the token-bearing
// protocols in its own category (computed at runtime from this snapshot, with
// the snapshot-wide median as the fallback when a category has too few peers),
// lifted by its seven-day TVL growth and by how long it has run with no token.
// Nothing is priced from a list of names: the same figures on another protocol
// give the same value.
//
// Run locally with:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const BOARD_ROWS = 180;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

// ---------------------------------------------------------------- snapshot

interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

function parseSnapshot(text: string): Snapshot {
  const data = JSON.parse(text) as Snapshot;
  if (!Array.isArray(data.protocols) || !Array.isArray(data.watchlist) || typeof data.as_of !== 'string') {
    throw new Error('snapshot is not the shape this radar reads');
  }
  return data;
}

// ---------------------------------------------------------------- the filter

/** Categories that mark a wrapped, staked or bridged product, not a launch of its own. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** Exchange names a protocol name must not begin with (same rule as the watchlist). */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** True when the protocol is a wrapped, staked, bridged or versioned product. */
function isProductOfAnother(p: Protocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (VERSION_SUFFIX.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  const first = p.name.split(/\s+/)[0] ?? '';
  return EXCHANGE_PREFIXES.includes(first);
}

/** True when the protocol records no token at all. */
function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

// ---------------------------------------------------------------- the model

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** The median mcap/TVL of a category's token-bearing peers, or the global median. */
function peerRatio(category: string | null, byCategory: Map<string, number[]>, global: number): number {
  const peers = category === null ? undefined : byCategory.get(category);
  if (peers !== undefined && peers.length >= 3) return clamp(median(peers), 0.02, 5);
  return global;
}

/**
 * The implied value of a token the protocol has not issued, in whole dollars:
 * TVL x the category peers' median mcap/TVL, lifted by seven-day growth
 * (clamped to -50%..+200%, worth up to +50%) and by the years it has run
 * with no token (up to +48% at four years and more).
 */
function impliedValue(p: Protocol, asOf: string, byCategory: Map<string, number[]>, global: number): number {
  const ratio = peerRatio(p.category, byCategory, global);
  const growthPct = p.change_7d === null ? 0 : clamp(p.change_7d, -50, 200);
  const growth = 1 + growthPct / 400;
  let years = 0;
  if (p.listed_at !== null) {
    years = clamp((Date.parse(asOf) - Date.parse(p.listed_at)) / (365.25 * 86_400_000), 0, 5);
  }
  const age = 1 + 0.12 * Math.min(years, 4);
  return Math.max(1, Math.round(p.tvl_usd * ratio * growth * age));
}

// ---------------------------------------------------------------- farm steps

function money(n: number): string {
  return `$${n.toLocaleString('en-US')}`;
}

function chainOf(p: Protocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its home chain';
}

function coreStep(p: Protocol): string {
  const chain = chainOf(p);
  switch (p.category) {
    case 'Dexs':
      return `Swap ${money(100)}–${money(500)} between two major assets through ${p.name} on ${chain}: one trade costs the pool fee plus roughly $1–$5 in gas, takes 2–5 minutes to confirm, and a second swap on a different pair the following week counts as a separate interaction.`;
    case 'Lending':
      return `Supply ${money(100)}–${money(500)} of collateral to ${p.name}'s lending markets on ${chain}, then borrow a small amount against it: the supply takes one approval plus one deposit transaction, roughly $2–$8 in gas, and 5–10 minutes end to end.`;
    case 'Yield':
      return `Deposit ${money(100)}–${money(500)} into ${p.name}'s highest-TVL vault on ${chain} and leave it earning: the deposit is one approval plus one transaction, roughly $2–$8 in gas, and the position starts accruing yield within the same block.`;
    case 'RWA':
      return `Buy ${money(100)}–${money(500)} of ${p.name}'s tokenised asset on ${chain} and hold it in your own wallet: the purchase is a single transaction, roughly $2–$8 in gas, and holding the asset on-chain is itself the farming position.`;
    case 'Derivatives':
    case 'Perps':
      return `Open a small ${money(50)}–${money(200)} perpetual position on ${p.name} on ${chain} with low leverage and a stop in place: opening costs one transaction, roughly $2–$8 in gas, and close it after a few days rather than leaving it open indefinitely.`;
    case 'CDP':
      return `Lock ${money(200)}–${money(1000)} of collateral in ${p.name} on ${chain} to mint its stablecoin, then use a little of the minted amount: minting takes one approval plus one transaction, roughly $2–$8 in gas, and 5–10 minutes.`;
    default:
      return `Use ${p.name}'s main product on ${chain} with ${money(100)}–${money(500)}: one real interaction costs a single transaction, roughly $1–$5 in gas, and 5–10 minutes, and doing it again on a different week counts as a second touch.`;
  }
}

/** Six concrete steps, each with a cost and a time, built from the protocol's own fields. */
function farmSteps(p: Protocol): string[] {
  const chain = chainOf(p);
  return [
    `Move ${money(200)}–${money(1000)} of stablecoins to ${chain} using the chain's official bridge; budget $2–$10 in gas and 10–30 minutes for the transfer to finalise, and keep a little native gas token aside for later transactions.`,
    coreStep(p),
    `Repeat the core action at least once a week for 4–8 weeks: each repeat costs one transaction, roughly $1–$5 in gas on ${chain}, and 5–15 minutes of your time; steady repeat use is what most farming snapshots reward.`,
    `Check ${p.name}'s points, quests or leaderboard page every week and finish any free task it lists; a task usually takes 5–20 minutes, costs nothing but a signature, and keeps your address on its activity list.`,
    `Leave the position open for at least 30–90 days without withdrawing it: closing early can reset time-weighted snapshots, and an open position costs nothing to hold beyond the gas you already paid.`,
    `If ${p.name} launches a token, claim only through its official app and announcements; claiming usually takes one transaction, $1–$10 in gas, and a few minutes, and never sign a claim link sent to you by DM or email.`,
  ];
}

// ---------------------------------------------------------------- the board

interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
}

function buildBoard(snapshot: Snapshot): { rows: BoardRow[]; globalRatio: number } {
  const ratiosByCategory = new Map<string, number[]>();
  const allRatios: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.tvl_usd > 0 && p.category !== null) {
      const r = p.mcap_usd / p.tvl_usd;
      allRatios.push(r);
      const arr = ratiosByCategory.get(p.category) ?? [];
      arr.push(r);
      ratiosByCategory.set(p.category, arr);
    }
  }
  const globalRatio = clamp(median(allRatios), 0.02, 5);

  const candidates = snapshot.protocols.filter((p) => recordsNoToken(p) && !isProductOfAnother(p));
  const scored = candidates.map((p) => ({ p, value: impliedValue(p, snapshot.as_of, ratiosByCategory, globalRatio) }));
  scored.sort((a, b) => (b.value - a.value) || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  const picked = scored.slice(0, BOARD_ROWS);
  const pickedSlugs = new Set(picked.map((s) => s.p.slug));
  for (const slug of snapshot.watchlist) {
    if (!pickedSlugs.has(slug)) {
      const p = snapshot.protocols.find((x) => x.slug === slug);
      if (p !== undefined) {
        picked.push({ p, value: impliedValue(p, snapshot.as_of, ratiosByCategory, globalRatio) });
        pickedSlugs.add(slug);
      }
    }
  }
  picked.sort((a, b) => (b.value - a.value) || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  const rows: BoardRow[] = picked.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    rank: i + 1,
    implied_value_usd: s.value,
    farm_steps: farmSteps(s.p),
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
  }));
  return { rows, globalRatio };
}

/** The gate's own shape checks, run before anything is written. */
function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, not 100 to 4000`;
  const slugs = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  let allEqual = rows.length > 1;
  let first: number | null = null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (first === null) first = r.implied_value_usd;
    else if (r.implied_value_usd !== first) allEqual = false;
    if (r.implied_value_usd > prev) return `row ${r.slug} rises in value after rank ${i}`;
    prev = r.implied_value_usd;
    if (r.rank !== i + 1) return `row ${r.slug} has rank ${r.rank}, not ${i + 1}`;
    if (slugs.has(r.slug)) return `slug ${r.slug} appears twice`;
    slugs.add(r.slug);
    if (!snapshot.protocols.some((p) => p.slug === r.slug)) return `slug ${r.slug} is not in the snapshot`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `row ${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  if (allEqual) return 'every row carries the same implied value';
  for (const slug of snapshot.watchlist) {
    if (!slugs.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  return null;
}

// ---------------------------------------------------------------- output

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { rows, globalRatio } = buildBoard(snapshot);
const issue = boardIssue(rows, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows })}\n`);

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  chmodSync(to, 0o755);
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    const dest = join(to, name);
    copyFileSync(path, dest);
    // The grader mounts the repository with every file at mode 0444, and
    // copyFileSync keeps the source mode: a copy left read-only cannot be
    // written over afterwards (the app.js injection below does exactly that),
    // and the run dies with EACCES. Normalise each copy to a plain writable,
    // world-readable file before anything writes over it.
    chmodSync(dest, 0o644);
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dashboard reads its rows from app.js: inject the compact board beside the code.
const appPath = join(out, 'dashboard', 'app.js');
const appSource = readFileSync(appPath, 'utf8');
const compact = rows.map((r) => [r.slug, r.name, r.rank, r.implied_value_usd, r.category, r.chains.slice(0, 3), r.tvl_usd, r.change_7d]);
const placeholder = '/*ROWS*/[]';
if (!appSource.includes(placeholder)) {
  process.stderr.write('token radar: dashboard/app.js has no /*ROWS*/[] placeholder for the board data\n');
  process.exit(1);
}
const injected = appSource.replace(placeholder, JSON.stringify(compact));
const metaPlaceholder = '/*META*/{}';
const meta = { asOf: snapshot.as_of, rows: rows.length, globalRatio: Math.round(globalRatio * 1000) / 1000 };
writeFileSync(appPath, injected.includes(metaPlaceholder) ? injected.replace(metaPlaceholder, JSON.stringify(meta)) : injected);

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

// The grader reads /output back as a different user, so leave every file at
// 0644 and every directory at 0755 whatever the process umask made them. The
// output directory itself is a mount point: only its contents are touched.
function normaliseModes(dir: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      chmodSync(path, 0o755);
      normaliseModes(path);
    } else {
      chmodSync(path, 0o644);
    }
  }
}
normaliseModes(out);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${rows.length} rows scored\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
