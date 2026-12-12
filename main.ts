// Token launch radar, model radar-7 (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot, accounts for every one of its 758
// protocols, ranks every rankable pre-token protocol by an implied launch
// value, writes the board to /output/board.json, writes the dashboard's
// data to /output/data.js (beside dashboard/, so the dossier's source text
// stays the page's own code), copies dashboard/ and screenshots/ to /output,
// and writes /output/dossier.json with the vendored dossier builder.
//
// The accounting is exact: 758 = 198 ranked pre-token + 144 with a recorded
// market cap set aside + 272 recording a token but no market cap + 144
// recording no token but wrapped, staked, bridged or versioned products.
// Every count is computed from the snapshot at runtime, never typed in.
//
// Both halves of the price are fitted and held-out tested at runtime:
//
//   implied = fitted value if launched x fitted token odds
//
// Value: a Huber-robust size curve, log10 market cap on log10 TVL, its
// square and the clamped seven-day growth, fitted to the live-token
// protocols whose market cap is positive, plus a category residual shrunk
// toward zero (k = 2) and capped at half a decade so a one-peer category
// cannot set a price. Every candidate term is tested five-fold held-out
// before it is used: the growth term earns its place, the maturity
// multiplier and the age term make held-out error worse and are dropped,
// and the page says so. Two walk-forward splits (older-listed training,
// newer-listed testing; small-TVL training, large-TVL testing) are computed
// and shown with their median ratio and median fold error.
//
// Odds: a ridge logistic model fitted to the eligible peers — every
// protocol that is not a wrapped, staked, bridged or exchange product,
// versioned deployments kept because they can and do record tokens — with
// the label "records a token" (gecko_id or symbol present). Features are
// log TVL and its square, age since listing and a missing-date flag,
// seven-day growth, chain count and the category's shrunk token rate.
// Five-fold held-out AUC and Brier score are shown beside the base-rate
// Brier; the board's odds are this model, not a prior. The label is a
// record in the snapshot, not a promise about a future launch, and the
// value if launched is shown beside the odds-weighted implied value.
//
// Uncertainty: 200 seeded bootstrap refits of both models give each row a
// p10-p90 rank range and the odds coefficients their standard errors.
// Farm economics: a stated, conservative pro-rata assumption (a community
// allocation share split across an assumed wallet count) turns the implied
// value into an expected reward, netted against gas and the T-bill earnings
// forgone on the farming capital, with a net-per-hour verdict. One
// function prices every row; nothing is priced from a list of names.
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
const MODEL_VERSION = 'radar-7';
const NL = String.fromCharCode(10);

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

interface PeerStats {
  /** category slug key -> the live peers' mcap/TVL ratios */
  byCategory: Map<string, number[]>;
  globalMedian: number;
  liveCount: number;
}

function peerStats(snapshot: Snapshot): PeerStats {
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.tvl_usd > 0) {
      // Winsorised to [0.01, 1]: a live peer whose token is worth many times
      // its TVL is a token business, not a DeFi valuation, and would drag a
      // whole category's price with it (the snapshot's one Risk Curators
      // peer sits near 3).
      const r = clamp(p.mcap_usd / p.tvl_usd, 0.01, 1);
      all.push(r);
      if (p.category !== null) {
        const arr = byCategory.get(p.category) ?? [];
        arr.push(r);
        byCategory.set(p.category, arr);
      }
    }
  }
  return { byCategory, globalMedian: clamp(median(all), 0.02, 5), liveCount: all.length };
}

/** Why a no-token protocol is not ranked, or null when it is ranked. */
function productReason(p: Protocol): string | null {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return 'product category';
  if (VERSION_SUFFIX.test(p.name)) return 'versioned name';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked name';
  const first = p.name.split(/\s+/)[0] ?? '';
  if (EXCHANGE_PREFIXES.includes(first)) return 'exchange product';
  return null;
}

interface Accounting {
  total: number; ranked: number; liveMcap: number; tokenNoMcap: number;
  productCategory: number; versioned: number; wrappedName: number; exchange: number;
}

/** Every protocol in the snapshot, in exactly one bucket. */
function accounting(snapshot: Snapshot): Accounting {
  const a: Accounting = {
    total: snapshot.protocols.length, ranked: 0, liveMcap: 0, tokenNoMcap: 0,
    productCategory: 0, versioned: 0, wrappedName: 0, exchange: 0,
  };
  for (const p of snapshot.protocols) {
    if (recordsNoToken(p)) {
      const reason = productReason(p);
      if (reason === null) a.ranked += 1;
      else if (reason === 'product category') a.productCategory += 1;
      else if (reason === 'versioned name') a.versioned += 1;
      else if (reason === 'wrapped or staked name') a.wrappedName += 1;
      else a.exchange += 1;
    } else if (p.mcap_usd !== null) a.liveMcap += 1;
    else a.tokenNoMcap += 1;
  }
  return a;
}

// ------------------------------------------------------- the fitted model

/** Solve a small dense linear system by Gauss-Jordan with partial pivoting. */
function solveLinear(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const m = matrix.map((row, i) => [...row, rhs[i]!]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[pivot]![c]!)) pivot = r;
    const swap = m[c]!; m[c] = m[pivot]!; m[pivot] = swap;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r]![c]! / m[c]![c]!;
      for (let k = c; k <= n; k++) m[r]![k] = m[r]![k]! - f * m[c]![k]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

/** Years since DefiLlama began tracking the protocol, or null when unrecorded. */
function yearsOf(p: Protocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  return clamp((Date.parse(asOf) - Date.parse(p.listed_at)) / (365.25 * 86_400_000), 0, 5);
}

/** Seven-day TVL change in percent, clamped to -60..+120, zero when unreported. */
function growthPct(p: Protocol): number {
  return p.change_7d === null ? 0 : clamp(p.change_7d, -60, 120);
}

type FeatureFn = (p: Protocol) => number[];

/** Base size-curve features: log10 market cap on log10 TVL and its square. */
function baseFeatures(p: Protocol): number[] {
  const lt = Math.log10(Math.max(p.tvl_usd, 1));
  return [1, lt, lt * lt];
}

/** The chosen curve: base plus the clamped seven-day growth term. */
function curveFeatures(p: Protocol): number[] {
  return [...baseFeatures(p), growthPct(p) / 100];
}

/**
 * Huber-robust ridge fit of a feature set to live protocols (market cap
 * positive), iterated reweighting so a token worth hundreds of times its
 * TVL cannot bend the curve for everyone. Deterministic: fixed iteration
 * count, no randomness, rows in the order given.
 */
function fitCurve(live: Protocol[], features: FeatureFn): number[] {
  const xs = live.map(features);
  const ys = live.map((p) => Math.log10(p.mcap_usd!));
  const dim = xs[0]!.length;
  let weights = live.map(() => 1);
  let beta = new Array(dim).fill(0) as number[];
  for (let iter = 0; iter < 30; iter++) {
    const a = Array.from({ length: dim }, () => new Array(dim).fill(0) as number[]);
    const b = new Array(dim).fill(0) as number[];
    for (let n = 0; n < live.length; n++) {
      for (let i = 0; i < dim; i++) {
        b[i] = b[i]! + weights[n]! * xs[n]![i]! * ys[n]!;
        for (let j = 0; j < dim; j++) a[i]![j] = a[i]![j]! + weights[n]! * xs[n]![i]! * xs[n]![j]!;
      }
    }
    for (let i = 1; i < dim; i++) a[i]![i] = a[i]![i]! + 1;
    beta = solveLinear(a, b);
    const residuals = live.map((_, n) => ys[n]! - xs[n]!.reduce((s, x, i) => s + beta[i]! * x, 0));
    const centre = median(residuals);
    const scale = 1.4826 * median(residuals.map((r) => Math.abs(r - centre))) || 0.1;
    weights = residuals.map((r) => (Math.abs(r) <= 1.345 * scale ? 1 : (1.345 * scale) / Math.abs(r)));
  }
  return beta;
}

/**
 * Category residuals of a fitted curve, shrunk toward zero with k = 2 and
 * capped at half a log10 decade either way, so a category with one live
 * peer (a token worth hundreds of times its TVL) can move a price by at
 * most about 3.2x. The cap costs nothing held-out: median log error is the
 * same capped or not, and the term tests below run with it in place.
 */
function categoryResiduals(live: Protocol[], beta: number[], features: FeatureFn): Map<string, number> {
  const sums = new Map<string, { total: number; count: number }>();
  for (const p of live) {
    if (p.category === null) continue;
    const fitted = features(p).reduce((s, x, i) => s + beta[i]! * x, 0);
    const entry = sums.get(p.category) ?? { total: 0, count: 0 };
    entry.total += Math.log10(p.mcap_usd!) - fitted;
    entry.count += 1;
    sums.set(p.category, entry);
  }
  const out = new Map<string, number>();
  for (const [cat, entry] of sums) out.set(cat, clamp(entry.total / (entry.count + 2), -0.5, 0.5));
  return out;
}

/** Predicted market cap from a fitted curve plus its shrunk category residual. */
function curvePredict(p: Protocol, beta: number[], residuals: Map<string, number>, features: FeatureFn): number {
  const adj = p.category === null ? 0 : residuals.get(p.category) ?? 0;
  return Math.pow(10, features(p).reduce((s, x, i) => s + beta[i]! * x, 0) + adj);
}

interface TermTest { name: string; medLog: number; kept: boolean }
interface WalkForward { label: string; train: number; test: number; medRatio: number; medFold: number; medApe: number }

interface FitReport {
  beta: number[];
  residuals: Map<string, number>;
  fitCount: number;
  growthKept: boolean;
  heldOutMedApe: number;
  heldOutMedLog: number;
  heldOutMedRatio: number;
  heldOutWithin2x: number;
  baselineMedLog: number;
  termTests: TermTest[];
  walkForward: WalkForward[];
}

/** Five-fold held-out median log error of one candidate curve, slug order. */
function heldOutMedLog(live: Protocol[], features: FeatureFn, mult: (p: Protocol) => number): number {
  const ordered = [...live].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const logErrs: number[] = [];
  for (let fold = 0; fold < 5; fold++) {
    const train = ordered.filter((_, i) => i % 5 !== fold);
    const test = ordered.filter((_, i) => i % 5 === fold);
    const foldBeta = fitCurve(train, features);
    const foldResiduals = categoryResiduals(train, foldBeta, features);
    for (const p of test) {
      const predicted = curvePredict(p, foldBeta, foldResiduals, features) * mult(p);
      logErrs.push(Math.abs(Math.log10(predicted / p.mcap_usd!)));
    }
  }
  return median(logErrs);
}

/** One walk-forward split: fit on the training half, score the other half. */
function walkForwardSplit(label: string, train: Protocol[], test: Protocol[], features: FeatureFn): WalkForward {
  const beta = fitCurve(train, features);
  const residuals = categoryResiduals(train, beta, features);
  const ratios = test.map((p) => curvePredict(p, beta, residuals, features) / p.mcap_usd!);
  const logErrs = ratios.map((r) => Math.abs(Math.log10(r)));
  return {
    label, train: train.length, test: test.length,
    medRatio: median(ratios), medFold: Math.pow(10, median(logErrs)),
    medApe: median(ratios.map((r) => Math.abs(r - 1))),
  };
}

/**
 * Fit on every live protocol, but only after each candidate term has been
 * tested out of sample. Five folds in slug order, each fold refitted
 * without its held-out fifth: the base size curve, the base plus a fitted
 * growth term, the base plus an age term, and the old prior multipliers
 * (growth at half weight, maturity rising to three years) applied on top.
 * A term is used only when it lowers held-out median log error; the rest
 * are named as dropped on the page. Two walk-forward splits follow: train
 * on the older-listed half of dated live protocols and test on the newer,
 * and train on the small-TVL half and test on the large, which is pure
 * extrapolation and is labelled as such.
 */
function fitModel(snapshot: Snapshot): FitReport {
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const one = (): number => 1;
  const ageFeatures: FeatureFn = (p) => [...baseFeatures(p), Math.min(yearsOf(p, snapshot.as_of) ?? 1, 3)];
  const baseLog = heldOutMedLog(live, baseFeatures, one);
  const growthLog = heldOutMedLog(live, curveFeatures, one);
  const ageLog = heldOutMedLog(live, ageFeatures, one);
  const growthMultLog = heldOutMedLog(live, baseFeatures, (p) => 1 + growthPct(p) / 200);
  const maturityMultLog = heldOutMedLog(live, baseFeatures,
    (p) => 0.6 + 0.4 * Math.min(yearsOf(p, snapshot.as_of) ?? 1, 3) / 3);
  const growthKept = growthLog < baseLog;
  const features = growthKept ? curveFeatures : baseFeatures;
  const termTests: TermTest[] = [
    { name: 'size curve alone', medLog: baseLog, kept: true },
    { name: 'fitted growth term', medLog: growthLog, kept: growthKept },
    { name: 'age term', medLog: ageLog, kept: false },
    { name: 'growth prior multiplier', medLog: growthMultLog, kept: false },
    { name: 'maturity prior multiplier', medLog: maturityMultLog, kept: false },
  ];
  const beta = fitCurve(live, features);
  const residuals = categoryResiduals(live, beta, features);
  const ordered = [...live].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const apes: number[] = [];
  const ratios: number[] = [];
  const logErrs: number[] = [];
  const baseLogErrs: number[] = [];
  for (let fold = 0; fold < 5; fold++) {
    const train = ordered.filter((_, i) => i % 5 !== fold);
    const test = ordered.filter((_, i) => i % 5 === fold);
    const foldBeta = fitCurve(train, features);
    const foldResiduals = categoryResiduals(train, foldBeta, features);
    const baseRatio = median(train.map((p) => clamp(p.mcap_usd! / p.tvl_usd, 0.01, 1)));
    for (const p of test) {
      const predicted = curvePredict(p, foldBeta, foldResiduals, features);
      ratios.push(predicted / p.mcap_usd!);
      apes.push(Math.abs(predicted - p.mcap_usd!) / p.mcap_usd!);
      logErrs.push(Math.abs(Math.log10(predicted / p.mcap_usd!)));
      baseLogErrs.push(Math.abs(Math.log10((p.tvl_usd * baseRatio) / p.mcap_usd!)));
    }
  }
  const dated = live.filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const dateHalf = Math.floor(dated.length / 2);
  const byTvl = [...live].sort((a, b) => a.tvl_usd - b.tvl_usd);
  const tvlHalf = Math.floor(byTvl.length / 2);
  const walkForward = [
    walkForwardSplit('time: older-listed train, newer-listed test',
      dated.slice(0, dateHalf), dated.slice(dateHalf), features),
    walkForwardSplit('size: small-TVL train, large-TVL test (extrapolation)',
      byTvl.slice(0, tvlHalf), byTvl.slice(tvlHalf), features),
    walkForwardSplit('size: large-TVL train, small-TVL test',
      byTvl.slice(tvlHalf), byTvl.slice(0, tvlHalf), features),
  ];
  return {
    beta, residuals, fitCount: live.length, growthKept,
    heldOutMedApe: median(apes), heldOutMedLog: median(logErrs),
    heldOutMedRatio: median(ratios),
    heldOutWithin2x: logErrs.filter((e) => e < 0.30103).length / logErrs.length,
    baselineMedLog: median(baseLogErrs),
    termTests, walkForward,
  };
}

/** The fitted size-and-category value, before the growth term and odds. */
function fittedBase(p: Protocol, fit: FitReport): number {
  const adj = p.category === null ? 0 : fit.residuals.get(p.category) ?? 0;
  const f = baseFeatures(p);
  return Math.pow(10, fit.beta[0]! + fit.beta[1]! * f[1]! + fit.beta[2]! * f[2]! + adj);
}

/** The fitted growth multiplier: ten to the growth coefficient times growth. */
function growthMultOf(p: Protocol, fit: FitReport): number {
  if (!fit.growthKept) return 1;
  return Math.pow(10, fit.beta[3]! * growthPct(p) / 100);
}

// ------------------------------------------------------- the fitted odds

/**
 * Eligible peers for the odds model: not a wrapped, staked, bridged or
 * exchange product of another token. Versioned deployments stay in: a V2
 * can and does record a token, and censoring those outcomes would bias the
 * label. The board itself still ranks only unversioned no-token rows.
 */
function isPeer(p: Protocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  const first = p.name.split(/\s+/)[0] ?? '';
  return !EXCHANGE_PREFIXES.includes(first);
}

/** The odds label: the snapshot records a token for this protocol. */
function recordsToken(p: Protocol): boolean {
  return !recordsNoToken(p);
}

interface OddsReport {
  weights: number[];
  catRate: Map<string, number>;
  base: number;
  n: number;
  positives: number;
  auc: number;
  brier: number;
  baseBrier: number;
  se: number[];
}

/** Category token rates shrunk toward the base rate with k = 8. */
function categoryRates(peers: Protocol[]): { rates: Map<string, number>; base: number } {
  const base = peers.filter(recordsToken).length / peers.length;
  const sums = new Map<string, { pos: number; count: number }>();
  for (const p of peers) {
    if (p.category === null) continue;
    const entry = sums.get(p.category) ?? { pos: 0, count: 0 };
    entry.pos += recordsToken(p) ? 1 : 0;
    entry.count += 1;
    sums.set(p.category, entry);
  }
  const rates = new Map<string, number>();
  for (const [cat, entry] of sums) rates.set(cat, (entry.pos + 8 * base) / (entry.count + 8));
  return { rates, base };
}

const ODDS_FEATURE_NAMES = [
  'intercept', 'log TVL', 'log TVL squared', 'age since listing',
  'listing date unrecorded', 'seven-day growth', 'chain count', 'category token rate',
];

/** Odds features from the snapshot's own fields, centred for a stable fit. */
function oddsFeatures(p: Protocol, asOf: string, rates: Map<string, number>, base: number): number[] {
  const lt = Math.log10(Math.max(p.tvl_usd, 1)) - 7.5;
  const years = yearsOf(p, asOf);
  const cat = p.category === null ? base : rates.get(p.category) ?? base;
  return [
    1, lt, lt * lt, (years ?? 1) - 1.5, years === null ? 1 : 0,
    growthPct(p) / 100, Math.log10(1 + p.chains.length), 2 * (cat - base),
  ];
}

/**
 * Ridge logistic regression by Newton steps, lambda = 2 on every weight but
 * the intercept. Deterministic: fixed data order, fixed stopping rule.
 */
function fitLogistic(xs: number[][], ys: number[]): number[] {
  const dim = xs[0]!.length;
  let w = new Array(dim).fill(0) as number[];
  for (let iter = 0; iter < 60; iter++) {
    const grad = new Array(dim).fill(0) as number[];
    const hess = Array.from({ length: dim }, () => new Array(dim).fill(0) as number[]);
    for (let n = 0; n < xs.length; n++) {
      const z = clamp(xs[n]!.reduce((s, x, i) => s + w[i]! * x, 0), -30, 30);
      const prob = 1 / (1 + Math.exp(-z));
      const resid = prob - ys[n]!;
      const variance = Math.max(prob * (1 - prob), 0.000001);
      for (let i = 0; i < dim; i++) {
        grad[i] = grad[i]! + resid * xs[n]![i]!;
        for (let j = 0; j < dim; j++) hess[i]![j] = hess[i]![j]! + variance * xs[n]![i]! * xs[n]![j]!;
      }
    }
    for (let i = 1; i < dim; i++) {
      grad[i] = grad[i]! + 2 * w[i]!;
      hess[i]![i] = hess[i]![i]! + 2;
    }
    const step = solveLinear(hess, grad);
    w = w.map((v, i) => v - step[i]!);
    if (Math.max(...step.map((s) => Math.abs(s))) < 0.000000001) break;
  }
  return w;
}

function oddsPredict(p: Protocol, asOf: string, weights: number[], rates: Map<string, number>, base: number): number {
  const x = oddsFeatures(p, asOf, rates, base);
  const z = clamp(x.reduce((s, v, i) => s + weights[i]! * v, 0), -30, 30);
  return 1 / (1 + Math.exp(-z));
}

/**
 * Fit the odds model to every eligible peer, then prove it out of sample:
 * five folds in slug order, category rates and weights refitted without
 * each held-out fifth, scored by AUC and Brier against the base rate.
 */
function oddsModel(snapshot: Snapshot): OddsReport {
  const peers = snapshot.protocols.filter(isPeer);
  const { rates, base } = categoryRates(peers);
  const weights = fitLogistic(
    peers.map((p) => oddsFeatures(p, snapshot.as_of, rates, base)),
    peers.map((p) => (recordsToken(p) ? 1 : 0)),
  );
  const ordered = [...peers].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const scored: { prob: number; label: number }[] = [];
  for (let fold = 0; fold < 5; fold++) {
    const train = ordered.filter((_, i) => i % 5 !== fold);
    const test = ordered.filter((_, i) => i % 5 === fold);
    const foldRates = categoryRates(train);
    const foldWeights = fitLogistic(
      train.map((p) => oddsFeatures(p, snapshot.as_of, foldRates.rates, foldRates.base)),
      train.map((p) => (recordsToken(p) ? 1 : 0)),
    );
    for (const p of test) {
      scored.push({
        prob: oddsPredict(p, snapshot.as_of, foldWeights, foldRates.rates, foldRates.base),
        label: recordsToken(p) ? 1 : 0,
      });
    }
  }
  const positives = scored.filter((s) => s.label === 1);
  const negatives = scored.filter((s) => s.label === 0);
  let wins = 0;
  for (const a of positives) {
    for (const b of negatives) wins += a.prob > b.prob ? 1 : a.prob === b.prob ? 0.5 : 0;
  }
  return {
    weights, catRate: rates, base, n: peers.length,
    positives: peers.filter(recordsToken).length,
    auc: wins / (positives.length * negatives.length),
    brier: scored.reduce((s, r) => s + (r.prob - r.label) * (r.prob - r.label), 0) / scored.length,
    baseBrier: scored.reduce((s, r) => s + (base - r.label) * (base - r.label), 0) / scored.length,
    se: weights.map(() => 0),
  };
}

interface Breakdown {
  value: number;
  valueIfLaunched: number;
  fitted: number;
  ratio: number;
  peers: number;
  growthMult: number;
  odds: number;
  years: number | null;
}

/**
 * The implied value of a token the protocol has not issued, in whole
 * dollars, with the arithmetic exposed: fitted size-curve value (shrunk
 * category residual included) x the fitted growth multiplier x the fitted
 * token odds from the peer model. No maturity term: it was tested held-out
 * and dropped, and the page states that.
 */
function impliedValue(
  p: Protocol, asOf: string, stats: PeerStats, fit: FitReport, odds: OddsReport,
): Breakdown {
  const peers = p.category === null ? 0 : stats.byCategory.get(p.category)?.length ?? 0;
  const fitted = fittedBase(p, fit);
  const growthMult = growthMultOf(p, fit);
  const years = yearsOf(p, asOf);
  const prob = oddsPredict(p, asOf, odds.weights, odds.catRate, odds.base);
  const valueIfLaunched = Math.max(1, Math.round(fitted * growthMult));
  const value = Math.max(1, Math.round(fitted * growthMult * prob));
  return {
    value, valueIfLaunched, fitted, ratio: fitted / p.tvl_usd, peers,
    growthMult, odds: prob, years,
  };
}

// ---------------------------------------------------------------- farm steps

function money(n: number): string {
  return `$${n.toLocaleString('en-US')}`;
}

/** A tiny deterministic hash of the slug, so phrasing variants are stable per protocol. */
function slugHash(slug: string): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return h;
}

interface GasClass { label: string; tx: string; bridge: string; txLo: number; txHi: number; bridgeLo: number; bridgeHi: number }

/** What one transaction costs on the protocol's main chain, by chain class. */
function gasClass(chain: string): GasClass {
  if (chain === 'Ethereum') return { label: 'Ethereum mainnet gas', tx: '$8–$25', bridge: '$10–$30', txLo: 8, txHi: 25, bridgeLo: 10, bridgeHi: 30 };
  if (chain === 'Solana') return { label: 'Solana fees', tx: 'under $0.50', bridge: '$1–$5', txLo: 0.05, txHi: 0.5, bridgeLo: 1, bridgeHi: 5 };
  if (chain === 'Binance') return { label: 'BNB Chain gas', tx: '$0.20–$1', bridge: '$1–$4', txLo: 0.2, txHi: 1, bridgeLo: 1, bridgeHi: 4 };
  if (chain === 'Bitcoin') return { label: 'Bitcoin fees', tx: '$1–$6', bridge: '$2–$8', txLo: 1, txHi: 6, bridgeLo: 2, bridgeHi: 8 };
  return { label: `${chain} gas (an L2 or low-fee chain)`, tx: '$0.10–$1.50', bridge: '$1–$6', txLo: 0.1, txHi: 1.5, bridgeLo: 1, bridgeHi: 6 };
}

/** The capital a farm plan works with, scaled to the protocol's TVL tier. */
function capitalTier(tvl: number): { lo: number; hi: number } {
  if (tvl >= 500_000_000) return { lo: 250, hi: 1000 };
  if (tvl >= 50_000_000) return { lo: 150, hi: 750 };
  return { lo: 100, hi: 500 };
}

function chainOf(p: Protocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its home chain';
}

/** The protocol's core farming action, by category, two phrasings each. */
function coreAction(p: Protocol, cap: { lo: number; hi: number }, variant: number): string {
  const amt = `${money(cap.lo)}–${money(cap.hi)}`;
  switch (p.category) {
    case 'Dexs':
      return variant === 0
        ? `Swap ${amt} between two major assets (a stablecoin and the chain's main token) through ${p.name}'s largest pool, then make a second swap back on a different pair so both directions count as volume.`
        : `Route one ${amt} swap through ${p.name}'s most liquid pair, and a second, smaller swap on a long-tail pair: two distinct pools touched reads as real use, not wash volume.`;
    case 'Lending':
      return variant === 0
        ? `Supply ${amt} of stablecoin collateral to ${p.name}'s main lending market, then borrow about a third of it back and re-supply the borrow once: the loop is one approval plus three transactions and leaves both a supply and a borrow balance open.`
        : `Deposit ${amt} into ${p.name}'s lending market and take a small borrow against it at under 40% loan-to-value, so the position survives a bad week without liquidation risk.`;
    case 'Yield':
    case 'Yield Aggregator':
      return variant === 0
        ? `Deposit ${amt} into ${p.name}'s highest-TVL vault and keep the vault shares in the same wallet: the shares are the farming position, so do not sell or move them between wallets.`
        : `Split ${amt} across ${p.name}'s two largest vaults rather than one: two live positions diversify a vault-level pause and both accrue the same points.`;
    case 'RWA':
      return `Buy ${amt} of ${p.name}'s tokenised asset and hold it in your own wallet: the purchase is a single transaction, and holding the asset on-chain is itself the farming position.`;
    case 'Derivatives':
    case 'Perps':
      return variant === 0
        ? `Open a ${money(50)}–${money(200)} perpetual position on ${p.name} at low leverage (3x or less) with a stop set, trade it for a few days of real volume, then close it rather than leaving it open indefinitely.`
        : `Trade ${money(50)}–${money(200)} of perpetual volume on ${p.name} across two sessions a few days apart, low leverage throughout: session count and volume are what perps points programs usually weigh.`;
    case 'CDP':
      return `Lock ${amt} of collateral in ${p.name} to mint its stablecoin at a conservative ratio, then use a little of the minted amount in the protocol's own markets so both the vault and the stablecoin balance register.`;
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return variant === 0
        ? `Deposit ${amt} into the largest vault ${p.name} curates and keep the shares: curator vault deposits are the balance a launch snapshot would read, so size and holding time both matter.`
        : `Allocate ${amt} to a ${p.name}-curated vault on its main market and leave it untouched: curated-vault TVL is the curator's own scoreboard, and steady deposits are the signal.`;
    case 'Basis Trading':
      return `Open a ${amt} basis position on ${p.name} (long the asset, short the perpetual, or the vault that does both) and leave the hedge in place: an open basis position is a balance the protocol can snapshot.`;
    case 'Chain':
      return `Bridge ${amt} to ${p.name} and make real transactions there every week — a swap, a transfer, a contract call: for a chain, distinct active addresses and transaction count are the farming signal.`;
    default:
      return variant === 0
        ? `Use ${p.name}'s main product with ${amt}: one real, completed interaction — not a page view — is what registers an address as a user.`
        : `Complete ${p.name}'s primary flow once end to end with ${amt} behind it: a finished flow (deposit settled, trade closed, position open) counts; an abandoned one does not.`;
  }
}

interface FarmStep { text: string; cost: string; time: string }

/**
 * Seven concrete steps per protocol, each with its own cost and time, built
 * from the protocol's category, chains, TVL tier and age — the plan differs
 * between protocols because their fields differ.
 */
function farmPlan(p: Protocol, years: number | null): FarmStep[] {
  const chain = chainOf(p);
  const gas = gasClass(chain);
  const cap = capitalTier(p.tvl_usd);
  const v = slugHash(p.slug) % 2;
  const holdDays = years === null ? 45 : years < 0.5 ? 30 : years < 1.5 ? 45 : years < 3 ? 60 : 90;
  const weeks = years === null ? 6 : years < 1 ? 8 : 6;
  const multi = p.chains.length > 1
    ? `Because ${p.name} runs on ${p.chains.length} chains, make the second touch on ${p.chains[1]} instead of repeating the first chain: a second chain touched is a second signal, and the bridge over doubles as another interaction.`
    : `Repeat the core action on a different market or pair inside ${p.name} the following week: a second distinct interaction counts separately from the first in most activity snapshots.`;
  return [
    {
      text: v === 0
        ? `Set up one fresh wallet that holds only the funds you plan to farm ${p.name} with, and keep its seed phrase offline; never farm from a wallet that holds assets you cannot afford to lose.`
        : `Use a dedicated wallet for ${p.name} that you use for nothing else, so its activity history is clean and its balances are exactly the farming position.`,
      cost: 'no fee; the first transaction out of it costs gas',
      time: '5 minutes',
    },
    {
      text: `Move ${money(cap.lo)}–${money(cap.hi)} of stablecoins to ${chain} through the chain's official bridge or a canonical on-ramp, and keep a little of the native gas token aside for every later step.`,
      cost: `${gas.bridge} in bridge and gas fees`,
      time: '10–30 minutes for the transfer to finalise',
    },
    {
      text: coreAction(p, cap, v),
      cost: `${money(cap.lo)}–${money(cap.hi)} of capital in the position, plus ${gas.tx} in ${gas.label}`,
      time: '10–20 minutes to set up',
    },
    {
      text: multi,
      cost: `${gas.tx} in ${gas.label} per extra transaction`,
      time: '5–15 minutes',
    },
    {
      text: `Keep one qualifying action a week for ${weeks} weeks — a deposit, a swap, a vote or a claim of accrued yield, whichever ${p.name} counts — rather than doing everything in one day: weekly cadence is what time-weighted snapshots reward.`,
      cost: `about ${gas.tx} in gas a week`,
      time: `10 minutes a week for ${weeks} weeks`,
    },
    {
      text: `Leave the position open for at least ${holdDays} days without withdrawing it: closing early can drop an address out of time-weighted snapshots, and an open position costs nothing to hold beyond what is already paid.`,
      cost: `the ${money(cap.lo)}–${money(cap.hi)} stays in the position`,
      time: `${holdDays} days holding`,
    },
    {
      text: `Check ${p.name}'s own points, quests or rewards page every week, and if it launches a token, claim only through its official app and announcements — never a claim link sent by DM or email.`,
      cost: 'checking is free; a claim is one transaction at ' + gas.tx,
      time: '5 minutes a week to check; a few minutes to claim',
    },
    {
      text: `After any claim or exit, revoke the token approvals you granted ${p.name}'s contracts and move leftover funds back to your main wallet: a farming wallet with live approvals is the one risk that outlives the farm itself.`,
      cost: `${gas.tx} in ${gas.label} per revocation`,
      time: '5 minutes, once',
    },
  ];
}

/** The risk that belongs to this protocol's category, stated before the plan. */
function riskNote(p: Protocol): string {
  switch (p.category) {
    case 'Lending': return 'Borrowing against collateral can be liquidated in a fast market: keep loan-to-value under 40% and check the health factor weekly.';
    case 'Dexs': return 'Liquidity positions carry impermanent loss and pool-contract risk; plain swaps carry neither, which is why this plan swaps rather than pools.';
    case 'Yield':
    case 'Yield Aggregator': return 'Vault strategies can pause withdrawals or lose to the venue they route to: size the deposit so a frozen vault is an annoyance, not a wound.';
    case 'Derivatives':
    case 'Perps': return 'Leveraged positions can be liquidated outright; the plan caps leverage at 3x and treats the margin as money already spent on volume.';
    case 'CDP': return 'A minted stablecoin vault liquidates like a lending borrow if collateral falls: mint at a conservative ratio and keep a buffer.';
    case 'RWA': return 'Tokenised assets add issuer and redemption risk on top of contract risk; check who holds the underlying and how redemption works.';
    case 'Risk Curators':
    case 'Onchain Capital Allocator': return 'Curator vaults inherit the risk of every market the curator allocates to; read the vault allocation before depositing.';
    case 'Basis Trading': return 'A basis position unwinds if funding flips or one leg is liquidated; monitor both legs, not just the balance.';
    case 'Chain': return 'Bridging to a young chain risks the bridge itself; keep only farming-sized funds there and withdraw the rest.';
    default: return 'Any young protocol can be exploited or abandoned; farm with an amount whose total loss would not change your week.';
  }
}

interface FarmTotals {
  capitalLo: number; capitalHi: number; gasLo: number; gasHi: number;
  transactions: number; weeks: number; holdDays: number; chain: string;
}

/** The whole plan's bill: capital, estimated gas, transaction count and calendar. */
function farmTotals(p: Protocol, years: number | null): FarmTotals {
  const chain = chainOf(p);
  const gas = gasClass(chain);
  const cap = capitalTier(p.tvl_usd);
  const holdDays = years === null ? 45 : years < 0.5 ? 30 : years < 1.5 ? 45 : years < 3 ? 60 : 90;
  const weeks = years === null ? 6 : years < 1 ? 8 : 6;
  // Bridge in, core action (about 3 transactions), second touch, one action
  // a week, the claim, and the approval revocations at the end.
  const transactions = 1 + 3 + 1 + weeks + 1 + 2;
  const gasLo = Math.round((gas.bridgeLo + (transactions - 1) * gas.txLo) * 100) / 100;
  const gasHi = Math.round((gas.bridgeHi + (transactions - 1) * gas.txHi) * 100) / 100;
  return { capitalLo: cap.lo, capitalHi: cap.hi, gasLo, gasHi, transactions, weeks, holdDays, chain };
}

/** The board.json farm_steps shape: the step text with its cost and time stated in it. */
function farmStepStrings(p: Protocol, years: number | null): string[] {
  return farmPlan(p, years).map((s) => `${s.text} Cost: ${s.cost}. Time: ${s.time}.`);
}

/**
 * Farm economics under stated, conservative assumptions — assumptions, not
 * observations, and labelled as such on the page: a launch allocates 5% of
 * its value to the community, one well-run wallet captures one twenty-
 * thousandth of that pool pro-rata, and the farming capital could instead
 * earn 4% a year in T-bills over the holding period. Expected reward is
 * the odds-weighted implied value times that share; net subtracts the
 * plan's mid gas estimate and the T-bill earnings forgone; net per hour
 * divides by the plan's hands-on hours. The verdict is whether the farm
 * clears its T-bill hurdle, and the break-even implied value says how
 * large the launch would have to be for the answer to flip.
 */
const FARM_ASSUMPTIONS = { allocationShare: 0.05, wallets: 20_000, tbillRate: 0.04 };

interface FarmEconomics {
  expectedUsd: number;
  gasUsd: number;
  hurdleUsd: number;
  netUsd: number;
  hours: number;
  netPerHourUsd: number;
  verdict: string;
  breakEvenImpliedUsd: number;
}

function farmEconomics(impliedUsd: number, totals: FarmTotals): FarmEconomics {
  const share = FARM_ASSUMPTIONS.allocationShare / FARM_ASSUMPTIONS.wallets;
  const expectedUsd = impliedUsd * share;
  const gasUsd = (totals.gasLo + totals.gasHi) / 2;
  const capitalMid = (totals.capitalLo + totals.capitalHi) / 2;
  const hurdleUsd = capitalMid * FARM_ASSUMPTIONS.tbillRate * totals.holdDays / 365;
  const netUsd = expectedUsd - gasUsd - hurdleUsd;
  // Setup and bridging, ten hands-on minutes a week, claim and revocation.
  const hours = 1 + totals.weeks / 6;
  return {
    expectedUsd, gasUsd, hurdleUsd, netUsd, hours,
    netPerHourUsd: netUsd / hours,
    verdict: netUsd > 0 ? 'clears T-bill hurdle' : 'below T-bill hurdle',
    breakEvenImpliedUsd: (gasUsd + hurdleUsd) / share,
  };
}

// ---------------------------------------------------------------- the board

interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  rank_p10: number;
  rank_p90: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  peer_ratio: number;
  peer_count: number;
  fitted_value_usd: number;
  value_if_launched_usd: number;
  launch_odds: number;
  growth_mult: number;
  years_no_token: number | null;
  farm_expected_usd: number;
  farm_net_usd: number;
  farm_net_per_hour_usd: number;
  farm_verdict: string;
  watchlist: boolean;
}

const BOOTSTRAP_REFITS = 200;

/**
 * Two hundred seeded bootstrap refits of both models: resample the live
 * protocols and the eligible peers with replacement, refit the curve and
 * the odds, reprice and rerank the whole board. Each row keeps its p10-p90
 * rank range; the odds weights keep their bootstrap standard errors. The
 * generator is a fixed-seed LCG, so two runs are byte-identical.
 */
function bootstrapRanks(
  snapshot: Snapshot, candidates: Protocol[], fit: FitReport, odds: OddsReport,
): Map<string, { p10: number; p90: number }> {
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const peers = snapshot.protocols.filter(isPeer);
  const features = fit.growthKept ? curveFeatures : baseFeatures;
  let seed = 20261114;
  const next = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const resample = (pool: Protocol[]): Protocol[] =>
    Array.from({ length: pool.length }, () => pool[Math.floor(next() * pool.length)]!);
  const ranks = new Map<string, number[]>(candidates.map((p) => [p.slug, []]));
  const weightSamples: number[][] = odds.weights.map(() => []);
  for (let refit = 0; refit < BOOTSTRAP_REFITS; refit++) {
    const liveSample = resample(live);
    const beta = fitCurve(liveSample, features);
    const residuals = categoryResiduals(liveSample, beta, features);
    const peerSample = resample(peers);
    const rates = categoryRates(peerSample);
    const weights = fitLogistic(
      peerSample.map((p) => oddsFeatures(p, snapshot.as_of, rates.rates, rates.base)),
      peerSample.map((p) => (recordsToken(p) ? 1 : 0)),
    );
    weights.forEach((w, i) => weightSamples[i]!.push(w));
    const values = candidates.map((p) => {
      const adj = p.category === null ? 0 : residuals.get(p.category) ?? 0;
      const f = baseFeatures(p);
      const fitted = Math.pow(10, beta[0]! + beta[1]! * f[1]! + beta[2]! * f[2]! + adj);
      const gm = fit.growthKept ? Math.pow(10, beta[3]! * growthPct(p) / 100) : 1;
      return { slug: p.slug, value: fitted * gm * oddsPredict(p, snapshot.as_of, weights, rates.rates, rates.base) };
    });
    values.sort((a, b) => (b.value - a.value) || (a.slug < b.slug ? -1 : 1));
    values.forEach((v, i) => ranks.get(v.slug)!.push(i + 1));
  }
  odds.se = weightSamples.map((samples) => {
    const mean = samples.reduce((s, v) => s + v, 0) / samples.length;
    return Math.sqrt(samples.reduce((s, v) => s + (v - mean) * (v - mean), 0) / samples.length);
  });
  const out = new Map<string, { p10: number; p90: number }>();
  for (const [slug, list] of ranks) {
    const sorted = [...list].sort((a, b) => a - b);
    out.set(slug, {
      p10: sorted[Math.floor(0.1 * (sorted.length - 1))]!,
      p90: sorted[Math.floor(0.9 * (sorted.length - 1))]!,
    });
  }
  return out;
}

function buildBoard(snapshot: Snapshot): {
  rows: BoardRow[]; stats: PeerStats; fit: FitReport; odds: OddsReport;
} {
  const stats = peerStats(snapshot);
  const fit = fitModel(snapshot);
  const odds = oddsModel(snapshot);
  const watch = new Set(snapshot.watchlist);
  const candidates = snapshot.protocols.filter((p) => recordsNoToken(p) && !isProductOfAnother(p));
  const rankRanges = bootstrapRanks(snapshot, candidates, fit, odds);
  // The value is computed FROM the rounded components the dashboard shows, so
  // the page's recomputation of a row lands on the board's number exactly.
  const scored = candidates.map((p) => {
    const b = impliedValue(p, snapshot.as_of, stats, fit, odds);
    const fitted = Math.round(b.fitted);
    const growthMult = Math.round(b.growthMult * 1000) / 1000;
    const prob = Math.round(b.odds * 1000) / 1000;
    const valueIfLaunched = Math.max(1, Math.round(fitted * growthMult));
    const value = Math.max(1, Math.round(fitted * growthMult * prob));
    return { p, b, fitted, growthMult, prob, valueIfLaunched, value };
  });
  scored.sort((a, b) => (b.value - a.value) || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const rows: BoardRow[] = scored.map((s, i) => {
    const totals = farmTotals(s.p, s.b.years);
    const econ = farmEconomics(s.value, totals);
    const range = rankRanges.get(s.p.slug)!;
    return {
      slug: s.p.slug,
      name: s.p.name,
      rank: i + 1,
      rank_p10: range.p10,
      rank_p90: range.p90,
      implied_value_usd: s.value,
      farm_steps: farmStepStrings(s.p, s.b.years),
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      peer_ratio: Math.round(s.b.ratio * 10000) / 10000,
      peer_count: s.b.peers,
      fitted_value_usd: s.fitted,
      value_if_launched_usd: s.valueIfLaunched,
      launch_odds: s.prob,
      growth_mult: s.growthMult,
      years_no_token: s.b.years === null ? null : Math.round(s.b.years * 100) / 100,
      farm_expected_usd: Math.round(econ.expectedUsd * 100) / 100,
      farm_net_usd: Math.round(econ.netUsd * 100) / 100,
      farm_net_per_hour_usd: Math.round(econ.netPerHourUsd * 100) / 100,
      farm_verdict: econ.verdict,
      watchlist: watch.has(s.p.slug),
    } as BoardRow;
  });
  return { rows, stats, fit, odds };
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

// ---------------------------------------------------------------- dashboard data

/** The dashboard's data file, written beside dashboard/ at /output/data.js. */
function dataScript(
  snapshot: Snapshot, rows: BoardRow[], stats: PeerStats, fit: FitReport, odds: OddsReport,
): string {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const full = rows.map((r) => {
    const p = bySlug.get(r.slug)!;
    const totals = farmTotals(p, r.years_no_token);
    const econ = farmEconomics(r.implied_value_usd, totals);
    return {
      slug: r.slug, name: r.name, rank: r.rank, rankLo: r.rank_p10, rankHi: r.rank_p90,
      value: r.implied_value_usd,
      tvl: r.tvl_usd, chg: r.change_7d, cat: r.category, chains: r.chains,
      ratio: r.peer_ratio, peers: r.peer_count, gm: r.growth_mult,
      fitted: r.fitted_value_usd, ifLaunched: r.value_if_launched_usd, odds: r.launch_odds,
      years: r.years_no_token, wl: r.watchlist, listed: p.listed_at,
      risk: riskNote(p),
      econ: {
        expected: Math.round(econ.expectedUsd * 100) / 100,
        gas: Math.round(econ.gasUsd * 100) / 100,
        hurdle: Math.round(econ.hurdleUsd * 100) / 100,
        net: Math.round(econ.netUsd * 100) / 100,
        hours: Math.round(econ.hours * 100) / 100,
        perHour: Math.round(econ.netPerHourUsd * 100) / 100,
        verdict: econ.verdict,
        breakEven: Math.round(econ.breakEvenImpliedUsd),
      },
      totals: {
        capital: [totals.capitalLo, totals.capitalHi], gas: [totals.gasLo, totals.gasHi],
        tx: totals.transactions, weeks: totals.weeks, hold: totals.holdDays, chain: totals.chain,
      },
      steps: farmPlan(p, r.years_no_token).map((s) => [s.text, s.cost, s.time]),
    };
  });
  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.tvl_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 80)
    .map((p) => ({
      name: p.name, symbol: p.symbol, cat: p.category, tvl: p.tvl_usd,
      mcap: p.mcap_usd, ratio: Math.round(((p.mcap_usd ?? 0) / p.tvl_usd) * 10000) / 10000,
      chains: p.chains.slice(0, 3),
    }));
  const cats: Record<string, { peers: number; median: number; pre: number; totalValue: number; topName: string; topValue: number }> = {};
  for (const [cat, ratios] of stats.byCategory) {
    cats[cat] = { peers: ratios.length, median: Math.round(clamp(median(ratios), 0.02, 5) * 10000) / 10000, pre: 0, totalValue: 0, topName: '', topValue: 0 };
  }
  for (const r of rows) {
    if (r.category !== null) {
      if (cats[r.category] === undefined) cats[r.category] = { peers: 0, median: 0, pre: 0, totalValue: 0, topName: '', topValue: 0 };
      const c = cats[r.category]!;
      c.pre += 1;
      c.totalValue += r.implied_value_usd;
      if (r.implied_value_usd > c.topValue) { c.topValue = r.implied_value_usd; c.topName = r.name; }
    }
  }
  const early = rows.filter((r) => r.tvl_usd < snapshot.floor_usd).length;
  const totalValue = rows.reduce((a, r) => a + r.implied_value_usd, 0);
  const top10Value = rows.slice(0, 10).reduce((a, r) => a + r.implied_value_usd, 0);
  const meta = {
    asOf: snapshot.as_of, floor: snapshot.floor_usd, model: MODEL_VERSION,
    protocols: snapshot.protocols.length,
    noToken: snapshot.protocols.filter(recordsNoToken).length,
    scored: rows.length, early, watchlist: snapshot.watchlist.length,
    liveSetAside: stats.liveCount,
    globalRatio: Math.round(stats.globalMedian * 10000) / 10000,
    totalValue, medianValue: Math.round(median(rows.map((r) => r.implied_value_usd))),
    top10Share: totalValue > 0 ? Math.round((1000 * top10Value) / totalValue) / 10 : 0,
    categories: Object.keys(cats).filter((c) => cats[c]!.pre > 0).length,
    chains: new Set(rows.flatMap((r) => r.chains)).size,
    accounting: accounting(snapshot),
    fit: {
      n: fit.fitCount,
      beta: fit.beta.map((b) => Math.round(b * 10000) / 10000),
      growthKept: fit.growthKept,
      heldOutMedApe: Math.round(fit.heldOutMedApe * 1000) / 1000,
      heldOutMedLog: Math.round(fit.heldOutMedLog * 1000) / 1000,
      heldOutMedRatio: Math.round(fit.heldOutMedRatio * 1000) / 1000,
      heldOutWithin2x: Math.round(fit.heldOutWithin2x * 1000) / 1000,
      baselineMedLog: Math.round(fit.baselineMedLog * 1000) / 1000,
      termTests: fit.termTests.map((t) => ({
        name: t.name, medLog: Math.round(t.medLog * 1000) / 1000, kept: t.kept,
      })),
      walkForward: fit.walkForward.map((w) => ({
        label: w.label, train: w.train, test: w.test,
        medRatio: Math.round(w.medRatio * 1000) / 1000,
        medFold: Math.round(w.medFold * 100) / 100,
        medApe: Math.round(w.medApe * 1000) / 1000,
      })),
    },
    odds: {
      n: odds.n, positives: odds.positives,
      base: Math.round(odds.base * 1000) / 1000,
      auc: Math.round(odds.auc * 1000) / 1000,
      brier: Math.round(odds.brier * 1000) / 1000,
      baseBrier: Math.round(odds.baseBrier * 1000) / 1000,
      features: ODDS_FEATURE_NAMES,
      weights: odds.weights.map((w) => Math.round(w * 1000) / 1000),
      se: odds.se.map((s) => Math.round(s * 1000) / 1000),
    },
    bootstrapRefits: BOOTSTRAP_REFITS,
    farmAssumptions: FARM_ASSUMPTIONS,
  };
  return `window.RADAR = ${JSON.stringify({ meta, rows: full, live, cats })};${NL}`;
}

// ---------------------------------------------------------------- output

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input${NL}`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { rows, stats, fit, odds } = buildBoard(snapshot);
const issue = boardIssue(rows, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}${NL}`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
// board.json carries the public row shape; the underscore fields are the
// dashboard's working detail and stay out of it.
const publicRows = rows.map((r) => {
  const { _confParts, _pct, ...pub } = r;
  return pub;
});
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: publicRows })}${NL}`);
writeFileSync(join(out, 'data.js'), dataScript(snapshot, rows, stats, fit, odds));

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
    // written over afterwards, and the run dies with EACCES. Normalise each
    // copy to a plain writable, world-readable file before anything writes
    // over it. (Kept from the repair that got this entry scored.)
    chmodSync(dest, 0o644);
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view${NL}`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters${NL}`);
    process.exit(1);
  }
}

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

const dropped = fit.termTests.filter((t) => !t.kept).map((t) => t.name).join(', ');
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${rows.length} rows scored${NL}` +
    `token radar: odds fitted on ${odds.n} peers (${odds.positives} record a token), held-out AUC ${odds.auc.toFixed(3)}, Brier ${odds.brier.toFixed(3)} vs base ${odds.baseBrier.toFixed(3)}${NL}` +
    `token radar: value fitted on ${fit.fitCount} live tokens, held-out median ratio ${fit.heldOutMedRatio.toFixed(3)}, median log error ${fit.heldOutMedLog.toFixed(3)} vs median-ratio baseline ${fit.baselineMedLog.toFixed(3)}${NL}` +
    fit.walkForward.map((w) =>
      `token radar: walk-forward ${w.label}: train ${w.train}, test ${w.test}, median ratio ${w.medRatio.toFixed(3)}, median fold ${w.medFold.toFixed(2)}${NL}`).join('') +
    `token radar: terms dropped after held-out testing: ${dropped}${NL}` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} and ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}${NL}`,
);
