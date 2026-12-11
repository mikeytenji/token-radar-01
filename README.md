# Token Launch Radar

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mikeytenji/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mikeytenji/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for the make.fun bounty "Build the best token launch radar"
(https://make.fun/bounty/token-radar-01), model radar-3.

`main.ts` (Node 22, standard library only) reads the sealed DefiLlama snapshot
at `/input/snapshot.json`, ranks every rankable pre-token protocol by an implied
launch value — TVL × the market-cap-to-TVL ratio of its category's live-token
peers, shrunk toward the snapshot-wide median, lifted by 7-day growth and by
years run with no token — and writes `/output/board.json`, `/output/data.js`,
the dashboard, the screenshots and `/output/dossier.json`. Every row carries a
confidence grade for the evidence behind its price, a scenario band at half and
double the peer ratio, signal tags, and an eight-step farm plan with per-step
cost and time plus the whole bill up front.

Run locally:

    mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
