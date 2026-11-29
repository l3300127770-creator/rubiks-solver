# Self-test record (practice set, kit's own scorer)

Date: 2026-11-29. Kit: rubiks-cube-solver-01-run-20261129-kit.
Command: `MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts`,
then the kit scorer with `MAKEFUN_REFERENCE_DIR=<kit>/practice/reference`.

## Scores (official scorer, `scores.json`)

| | v3 (this entry) | v2 | v1 | house baseline two-phase 1.0.0 |
|---|---|---|---|---|
| score | **738,336** | 715,552 | 662,198 | 564,967 |
| passed / answered | 1 / 10 | 1 / 10 | 1 / 10 | 1 / 10 |

Per instance (points): i001 812,500; i002 755,556; i003 812,500;
i004 634,349; i005 908,651; i006 634,349; i007 592,000; i008 698,615;
i009 712,000; i010 822,837.

Solution lengths (moves, HTM): 16, 18, 16, 19, 17, 19, 20, 19, 20, 17
(pars 14, 15, 14, 14, 16, 14, 14, 15, 16, 15). Baseline lengths: 22 on nine
instances, 21 on i010. This entry is strictly above the baseline (+173,369)
and above v2 (+22,784).

## Method (v3)

Stage A is a from-scratch Kociemba two-phase solver run on all six
decompositions (3 axes x {cube, inverse cube}); with the canonical
move-ordering pruning below, stage A alone reproduces v2's final lengths.
Everything after stage A is a **probe descent** (the Cube Explorer /
min2phase discipline):

- Each instance carries an admissible lower bound (max phase-1 distance
  over the six decompositions; measured 7–8 on the practice set — weak,
  see "Measured and rejected" for what that means).
- A probe at L = incumbent − 1 seeks ANY solution of length ≤ L: phase 1
  and phase 2 are jointly bounded by L, phase 2 is an exact IDA* inside
  the phase-1 skeleton, and the probe returns at the first hit. Inside a
  probe the search keeps a soft incumbent purely for pruning — bounding
  the phase-2 proofs by L alone (no incumbent) was measured to roughly
  double per-decomposition probe cost (33M vs 16M nodes), because every
  candidate then needs a full "no completion ≤ L" proof.
- Forward probes spread over all six decompositions (recorded-best order)
  in passes, shortest incumbent first; when a pass stalls, concentrated
  probes run single decompositions deep (130M-node calls), forward and
  reversed phase-1 move order alternating, on the decompositions that
  produced the incumbent. A final shallow probe round covers instances
  stage A already brought to ≤17.
- Budgets are node counts only, chained into per-instance pools and one
  global pool (330M) that the searches poll, so the caps are hard and the
  whole run is deterministic: two consecutive practice runs are
  byte-identical (`diff -r` clean).

Search-level changes vs v2:

1. **Canonical move ordering** in both IDA* searches: adjacent turns of
   opposite faces (U/D, R/L, F/B) are generated in one fixed order only.
   Opposite turns commute, so every endpoint keeps a same-length
   representative path; the phase-1 enumeration tree shrinks by ~48%
   (a full depth-12 enumeration of one decomposition: 27.7M → 14.3M
   nodes, same optimum).
2. **Phase-1 depth 13** in probes (v2 capped at 12). The remaining gap
   to par lives in longer phase-1 prefixes with short phase-2 tails:
   at depth 12 several instances are provably stuck, at 13 they move
   (i004: 20 → 19 only via a depth-13 skeleton).
3. **Goal-check first + no heuristic call at the depth limit** in both
   DFS loops (traversal unchanged, cheaper leaves).
4. The v2 suffix re-solve stage is removed (v2's own tests proved
   two-phase suffixes locally unimprovable, and in the shipped v2
   configuration the stage never ran — the pool was already drained).
   Its budget funds the depth-13 probes.

## Generalisation check (self-generated sets)

Three fresh sets of 10 instances were drawn with the kit generator
(seeds sha256("rubiks-v3-generalization-{1,2,3}")), same distribution as
the competition (scramble length uniform in {16,17,18}). v2 run on the
same sets for comparison:

| set | v3 | v2 | v3 lengths | time |
|---|---|---|---|---|
| gen1 | **699,363** | 693,502 | 17,19,18,19,20,18,16,18,20,20 | ~25 s |
| gen2 | **743,983** | 698,788 | 17,19,17,16,18,18,17,19,19,19 | ~25 s |
| gen3 | **757,677** | 747,911 | 19,20,17,18,17,19,19,17,19,17 | ~24 s |

v3 ≥ v2 on every set; no overfitting to the practice set. Edge cases:
a solved cube yields an empty solution; a 2-move scramble (F R) yields
the optimal R' F'.

## Determinism

Two consecutive runs on the practice set produce byte-identical outputs
(`diff -r` clean). No clock, no environment variation, no randomness:
every cut-off is a fixed node budget and the upgrade stages share fixed
node pools that the searches poll.

## Timing

Full practice set: ~24.6 s wall (local VM, Node v24.22.1), against the
60 s budget — about 2.4× headroom. Table build (coordinate move tables +
four pruning-table BFS runs) is ~1.3 s and included.

## Repo size

main.ts + README.md + LICENSE (MIT, byte-identical to the kit starter's
LICENSE) — about 40 KB total, far under the 1 MiB cap. No lookup-table
files: all pruning tables are generated at runtime by deterministic BFS.

## Measured and rejected this round (A/B on the practice set)

- **TwistFlip pruning table** (the third min2phase phase-1 table,
  max(UDSliceTwist, UDSliceFlip, TwistFlip)): built completely (0.94 s,
  all 4,479,552 pairs reached) but made stage A *slower* (8.1 s → 10.6 s,
  identical lengths) and a depth-13 concentrated run slower (2.7 s →
  3.5 s, same result). The two slice tables already capture nearly all
  of its pruning power here; the extra lookup per node is pure cost.
  Rejected. Phase 2 was checked and already carries the standard pair
  tables (corner perm × slice perm, UD-edge perm × slice perm).
- **Phase-boundary move merging** (drop the first-move ban in phase 2,
  merge a same-face pair across the boundary for −1/−2): in isolation
  (stage A only) lengths were identical to no-merge on all 10 instances
  at +35% time — the wins seen in one full-pipeline run were budget
  dynamics, not merges. With the phase-2 depth slack it needs (+1/+2 on
  maxD2), full-pipeline runs were neutral (same lengths, +1.7 s) to
  negative (one instance 16 → 20, 29.2 s). Rejected.
- **Lower bound strength**: the admissible bound (max phase-1 distance)
  measures only 7–8 against incumbents of 16–20, so "stop when best ==
  bound" never fires and gap-based allocation is indistinguishable from
  length-based allocation (bound varies by 1 across the set). The bound
  is kept as bookkeeping; a stronger admissible bound would need
  full-cube pattern databases — the route v2 already proved infeasible
  in this envelope (one instance at target 18 exceeded 1,000M nodes).
- **Pre-move conjugation** and the **Reid three-direction limited
  search** (research-ranked options): not attempted. At the 28 s local
  cap the probe pool is fully spent by proven probes; either would
  displace them for a speculative +0.1–0.3 moves. The instances the
  Reid gate would target (best ≤ 17: i001, i005, i010) already receive
  the final shallow probe round.
- **Global pool +40M** (330M → 370M): no length changed on the practice
  set, +2.1 s. Reverted; the margin under 28 s is worth more.
- Routes already rejected in v2 and not revisited: full-cube IDA* with
  pattern databases, window/segment surgery, free (non-subgroup)
  completions of phase-1 boundary states — two-phase solutions are
  locally tight; the remaining gap to optimal is global.
