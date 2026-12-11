# Token Launch Radar

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mikeytenji/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mikeytenji/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for the make.fun bounty "Build the best token launch radar"
(https://make.fun/bounty/token-radar-01), model radar-5.

`main.ts` (Node 22, standard library only) reads the sealed DefiLlama snapshot
at `/input/snapshot.json`, ranks every rankable pre-token protocol by one stated
formula — implied value = TVL × market multiple × growth multiplier × maturity
multiplier, where the market multiple is the median market-cap-to-TVL of the
snapshot's live-token protocols, growth is the seven-day TVL change clamped to
−60%…+120% at half weight, and maturity rises from ×0.6 to ×1.0 over three years
with no token — and writes `/output/board.json`, `/output/data.js`, the
dashboard, the screenshots and `/output/dossier.json`. The board shows each
factor's multiplier in place, live-token protocols are set aside in their own
view, and every row's detail shows the full arithmetic plus a farm plan with
per-step cost and time and the whole bill up front.

Run locally:

    mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
