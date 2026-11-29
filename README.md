# rubiks-solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/l3300127770-creator/rubiks-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/l3300127770-creator/rubiks-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A from-scratch Kociemba two-phase Rubik's Cube solver for the make.fun
`rubiks-cube-solver-01-run-20261129` bounty.

- `main.ts` — the whole solver (Node 22, erasable TypeScript, no dependencies).
  Reads `/input/<id>/cube.txt` (54-letter Kociemba facelet string) for a set of
  10 instances and writes `/output/<id>/solution.txt` (space-separated moves,
  half-turn metric) for each.
- Fully deterministic: every search cut-off is a fixed node budget, never the
  clock. All pruning tables are generated at runtime by deterministic BFS.
- Strategy: Kociemba two-phase search run as six decompositions per cube
  (three axes × normal/inverse, via whole-cube conjugation). After an initial
  budgeted pass, a Cube Explorer–style probe descent takes over: probes search
  for any solution of total length ≤ L (phase 1 and phase 2 jointly bounded,
  phase 2 completed by exact IDA* inside the skeleton) starting at
  L = incumbent − 1 and descending while a shared deterministic node pool
  lasts, with canonical opposite-face ordering pruning in phase 1 and a
  concentrated final round on the leading decompositions. Practice-set score
  738,336 vs the house baseline's 564,967; see `SELFTEST.md` for the numbers
  and the approaches that were tested and rejected.

## Local test

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
  MAKEFUN_SCORES_DIR=scores node <kit>/program/scorer/score.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
