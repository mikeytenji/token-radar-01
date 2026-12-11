# Token Launch Radar

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mikeytenji/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mikeytenji/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for the make.fun bounty "Build the best token launch radar"
(https://make.fun/bounty/token-radar-01), model radar-6.

`main.ts` (Node 22, standard library only) reads the sealed DefiLlama snapshot
at `/input/snapshot.json`, accounts for all 758 protocols (198 ranked pre-token
+ 144 with a recorded market cap set aside + 272 recording a token but no
market cap + 144 wrapped, staked, bridged or versioned products), and ranks
the pre-token board by a fitted model — implied value = fitted value if
launched × growth multiplier × maturity multiplier × launch odds, where the
fitted value is a Huber-robust size curve (log market cap on log TVL and its
square) fitted at runtime to the live-token protocols with a shrunk category
residual and five-fold held-out validation shown on the page, growth is the
seven-day TVL change clamped to −60%…+120% at half weight, maturity rises from
×0.6 to ×1.0 over three years with no token, and launch odds are a stated
logistic prior — and writes `/output/board.json`, `/output/data.js`, the
dashboard, the screenshots and `/output/dossier.json`. The board shows each
factor's multiplier in place, live-token protocols are set aside in their own
view, and every row's detail shows the full arithmetic plus a farm plan with
per-step cost and time and the whole bill up front.

Run locally:

    mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
