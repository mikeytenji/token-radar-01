# Token Launch Radar

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mikeytenji/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mikeytenji/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for the make.fun bounty "Build the best token launch radar"
(https://make.fun/bounty/token-radar-01), model radar-7.

`main.ts` (Node 22, standard library only) reads the sealed DefiLlama snapshot
at `/input/snapshot.json`, accounts for all 758 protocols (198 ranked pre-token
+ 144 with a recorded market cap set aside + 272 recording a token but no
market cap + 144 wrapped, staked, bridged or versioned products), and ranks
the pre-token board by implied value = fitted value if launched × fitted token
odds. Both halves are fitted at runtime and held-out tested: the value is a
Huber-robust size curve (log market cap on log TVL, its square and clamped
seven-day growth) fitted to the 128 live-token protocols with a shrunk,
half-decade-capped category residual — every candidate term is five-fold
held-out tested, the growth term is kept, and the age term and the old growth
and maturity prior multipliers are dropped for making held-out error worse —
with two walk-forward splits (time and size) reported on the page. The odds
are a ridge logistic model fitted to the 518 eligible peers (not wrapped,
staked, bridged or exchange products; versioned deployments kept) with the
label "records a token", five-fold held-out AUC and Brier shown beside the
base rate. Two hundred seeded bootstrap refits give each row a p10–p90 rank
range and the odds coefficients their standard errors. Farm economics use
stated conservative pro-rata assumptions (community allocation share, wallet
count) netted against gas and a T-bill hurdle, with a net-per-hour verdict and
break-even implied value per row. It writes `/output/board.json`,
`/output/data.js`, the dashboard, the screenshots and `/output/dossier.json`.
Live-token protocols are set aside in their own view, and every row's detail
shows the full arithmetic, the farm economics, the whole bill up front and a
farm plan with per-step cost and time.

Run locally:

    mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
