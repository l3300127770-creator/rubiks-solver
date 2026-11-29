// Rubik's Cube solver v3 for make.fun rubiks-cube-solver-01-run-20261129.
//
// Written from scratch for this entry. The solver core is Kociemba's
// two-phase algorithm (public algorithm), strengthened over v2 in four ways:
//   1. Canonical move ordering in both searches: adjacent turns of opposite
//      faces (U/D, R/L, F/B) are only generated in one fixed order. Opposite
//      turns commute, so every endpoint keeps a same-length representative
//      path, while the phase-1 enumeration tree shrinks by about half.
//   2. Depth-13 phase 1: the phase-1 iteration cap is a budget parameter,
//      and the upgrade stages run it at 13 instead of 12. The remaining gap
//      to par lives in longer phase-1 prefixes with short phase-2 tails.
//   3. Probe descent (the Cube Explorer / min2phase discipline): after
//      stage A, the solver repeatedly probes L = incumbent - 1. A probe
//      seeks ANY solution of length <= L (phase 1 and phase 2 jointly
//      bounded by L, phase 2 an exact IDA* inside the skeleton) and stops
//      at the first hit; on a miss it spends a fixed node budget and the
//      instance is done at that L. Forward probes spread over all six
//      decompositions (3 axes x {cube, inverse cube}); when a pass stalls,
//      concentrated probes run single decompositions deep, in both the
//      normal and the reversed phase-1 move order (a reversed traversal
//      explores a different prefix of the depth-13 tree under the same
//      node cap). Each instance carries an admissible lower bound (the
//      max phase-1 distance over the decompositions); an instance at its
//      bound is provably finished. Inside a probe the search still keeps
//      a soft incumbent for pruning - bounding the phase-2 proofs by L
//      alone, with no incumbent, measurably doubles their cost.
//   4. Hard node pools: probe budgets chain into per-instance pools and
//      one global pool, and the searches poll the chain, so the whole
//      run's work is capped deterministically, not just accounted after.
// The v2 suffix re-solve stage is gone: v2's own tests proved two-phase
// suffixes locally unimprovable, and in the shipped v2 configuration the
// stage never even ran (the pool was already drained). Its budget funds
// the depth-13 work instead.
//
// Everything is budgeted in search nodes, never in wall time, and there is
// no randomness, no clock and no environment input anywhere: the same input
// always produces byte-identical output. All pruning tables are generated
// at start-up by deterministic breadth-first searches; no table files are
// shipped. Layout: this file is the whole program (Node 22, erasable
// TypeScript only).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model (cubie form; the move definition is the competition subject's)
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
const OPPF = [3, 4, 5, 0, 1, 2]; // opposite face of each face
const NC = 8;
const NE = 12;

// The six clockwise quarter turns as cubie permutations / orientation deltas.
// cp[to] is the slot the cubie now at `to` came from; co/eo are added at the
// destination (mod 3 / mod 2).
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet layout (Kociemba order U R F D L B, nine per face): the facelets
// of each corner / edge slot, in the order of the slot's colour name.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function identityCube(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function cloneCube(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function applyBasic(cp: number[], co: number[], ep: number[], eo: number[], f: number): void {
  const bcp = BASIC_CP[f], bco = BASIC_CO[f], bep = BASIC_EP[f], beo = BASIC_EO[f];
  const ncp = new Array<number>(NC), nco = new Array<number>(NC);
  const nep = new Array<number>(NE), neo = new Array<number>(NE);
  for (let i = 0; i < NC; i++) { ncp[i] = cp[bcp[i]]; nco[i] = (co[bcp[i]] + bco[i]) % 3; }
  for (let i = 0; i < NE; i++) { nep[i] = ep[bep[i]]; neo[i] = (eo[bep[i]] + beo[i]) % 2; }
  for (let i = 0; i < NC; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
  for (let i = 0; i < NE; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
}

// The 18 moves: index = face * 3 + power (0 quarter, 1 half, 2 counter).
const CP18 = new Int32Array(18 * NC);
const CO18 = new Int32Array(18 * NC);
const EP18 = new Int32Array(18 * NE);
const EO18 = new Int32Array(18 * NE);
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) {
    const c = identityCube();
    for (let k = 0; k <= p; k++) applyBasic(c.cp, c.co, c.ep, c.eo, f);
    const m = f * 3 + p;
    for (let i = 0; i < NC; i++) { CP18[m * NC + i] = c.cp[i]; CO18[m * NC + i] = c.co[i]; }
    for (let i = 0; i < NE; i++) { EP18[m * NE + i] = c.ep[i]; EO18[m * NE + i] = c.eo[i]; }
  }
}
const MOVE_NAME: string[] = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) MOVE_NAME.push(FACES[f] + ['', '2', "'"][p]);

function applyMove(c: Cubie, m: number): void {
  const b = m * NC, be = m * NE;
  const ncp = new Array<number>(NC), nco = new Array<number>(NC);
  const nep = new Array<number>(NE), neo = new Array<number>(NE);
  for (let i = 0; i < NC; i++) { ncp[i] = c.cp[CP18[b + i]]; nco[i] = (c.co[CP18[b + i]] + CO18[b + i]) % 3; }
  for (let i = 0; i < NE; i++) { nep[i] = c.ep[EP18[be + i]]; neo[i] = (c.eo[EP18[be + i]] + EO18[be + i]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}
function isSolved(c: Cubie): boolean {
  for (let i = 0; i < NC; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < NE; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < NC; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < NE; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = identityCube();
  const seenC = new Set<number>();
  for (let i = 0; i < NC; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const first = s[CORNER_FACELET[i][ori]];
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === first && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < NE; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}
function invCube(cube: Cubie): Cubie {
  const inv = identityCube();
  for (let i = 0; i < NC; i++) { inv.cp[cube.cp[i]] = i; inv.co[cube.cp[i]] = (3 - cube.co[i]) % 3; }
  for (let i = 0; i < NE; i++) { inv.ep[cube.ep[i]] = i; inv.eo[cube.ep[i]] = cube.eo[i]; }
  return inv;
}
function invMove(m: number): number {
  const f = (m / 3) | 0, p = m % 3;
  return f * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
}
function invSeq(sol: number[]): number[] {
  const out = new Array<number>(sol.length);
  for (let i = 0; i < sol.length; i++) out[i] = invMove(sol[sol.length - 1 - i]);
  return out;
}

// ---------------------------------------------------------------------------
// Axis conjugation: fixed rotations of the whole cube, built from 3D
// coordinates of the facelets, so the R/L and F/B axes can take the role of
// the U/D axis in the two-phase search. A conjugation maps face turns to
// face turns of the same power; PI[a] is that move map, PI_INV[a] its
// inverse (used to translate solutions back).
// ---------------------------------------------------------------------------

const NORMALS: number[][] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceletPos(f: number, r: number, c: number): number[] {
  switch (f) {
    case 0: return [c - 1, 1, r - 1];       // U: F at the bottom of the picture
    case 3: return [c - 1, -1, 1 - r];      // D: F at the top
    case 2: return [c - 1, 1 - r, 1];       // F
    case 5: return [1 - c, 1 - r, -1];      // B
    case 1: return [1, 1 - r, 1 - c];       // R
    default: return [-1, 1 - r, c - 1];     // L
  }
}
const FACELET_KEY: string[] = [];
for (let f = 0; f < 6; f++) {
  for (let i = 0; i < 9; i++) {
    const p = faceletPos(f, (i / 3) | 0, i % 3);
    const n = NORMALS[f];
    FACELET_KEY.push((p[0] + n[0]) + ',' + (p[1] + n[1]) + ',' + (p[2] + n[2]) + '|' + n[0] + ',' + n[1] + ',' + n[2]);
  }
}
type VecFn = (v: number[]) => number[];
const ROT: VecFn[] = [
  (v) => v,                        // identity: U/D axis
  (v) => [v[1], -v[0], v[2]],      // about the F-B axis: U -> R
  (v) => [v[0], v[2], -v[1]],      // about the R-L axis: U -> B
];
const ROT_PERM: number[][] = ROT.map((M) => {
  const idxByKey = new Map<string, number>();
  FACELET_KEY.forEach((k, j) => idxByKey.set(k, j));
  const perm = new Array<number>(54);
  for (let j = 0; j < 54; j++) {
    const bar = FACELET_KEY[j].indexOf('|');
    const pk = FACELET_KEY[j].slice(0, bar).split(',').map(Number);
    const nk = FACELET_KEY[j].slice(bar + 1).split(',').map(Number);
    const cen = [pk[0] - nk[0], pk[1] - nk[1], pk[2] - nk[2]];
    const cen2 = M(cen), n2 = M(nk);
    const key2 = (cen2[0] + n2[0]) + ',' + (cen2[1] + n2[1]) + ',' + (cen2[2] + n2[2]) + '|' + n2[0] + ',' + n2[1] + ',' + n2[2];
    perm[j] = idxByKey.get(key2) as number;
  }
  return perm;
});
const ROT_FACE: number[][] = ROT.map((M) => {
  const map = new Array<number>(6);
  for (let f = 0; f < 6; f++) {
    const n2 = M(NORMALS[f]);
    map[f] = NORMALS.findIndex((n) => n[0] === n2[0] && n[1] === n2[1] && n[2] === n2[2]);
  }
  return map;
});
function conjFacelets(s: string, a: number): string {
  if (a === 0) return s;
  const perm = ROT_PERM[a];
  const sig = ROT_FACE[a];
  const out = new Array<string>(54);
  for (let j = 0; j < 54; j++) out[perm[j]] = FACES[sig[FACES.indexOf(s[j])]];
  return out.join('');
}
// PI[a][m]: the move the conjugated cube undergoes when the original cube
// undergoes m. (Verified against the cubie model in development tests.)
const PI: (number[] | null)[] = [null, null, null];
const PI_INV: (number[] | null)[] = [null, null, null];
for (let a = 1; a <= 2; a++) {
  const sig = ROT_FACE[a];
  const pi = new Array<number>(18);
  for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) pi[f * 3 + p] = sig[f] * 3 + p;
  PI[a] = pi;
  const inv = new Array<number>(18);
  for (let m = 0; m < 18; m++) inv[pi[m]] = m;
  PI_INV[a] = inv;
}
function conjCube(cube: Cubie, a: number): Cubie {
  if (a === 0) return cube;
  const c = fromFacelets(conjFacelets(toFacelets(cube), a));
  if (c === null) throw new Error('conjugation produced no cube');
  return c;
}

// ---------------------------------------------------------------------------
// Coordinates and pruning tables (all built at start-up by BFS)
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];
const N_TWIST = 2187;   // 3^7 corner orientations
const N_FLIP = 2048;    // 2^11 edge orientations
const N_SLICE = 495;    // C(12,4) UD-slice edge slots
const N_CP = 40320;     // 8! corner permutation
const N_EP8 = 40320;    // 8! permutation of the eight U/D edges (in H)
const N_SP = 24;        // 4! permutation of the four slice edges (in H)

function twistIdx(co: number[]): number { let v = 0; for (let i = 0; i < 7; i++) v = v * 3 + co[i]; return v; }
function flipIdx(eo: number[]): number { let v = 0; for (let i = 0; i < 11; i++) v = v * 2 + eo[i]; return v; }
// The slice coordinate is the set of slots holding the four slice edges,
// ranked through a 12-bit mask lookup (built once below): the solved
// arrangement (slice edges in slots 8-11) has index 0.
const SLICE_MASK_INDEX = new Int16Array(4096).fill(-1);
{
  let rank = 0;
  for (let a = 0; a < 12; a++) for (let b = a + 1; b < 12; b++) for (let c = b + 1; c < 12; c++) for (let d = c + 1; d < 12; d++) {
    SLICE_MASK_INDEX[(1 << a) | (1 << b) | (1 << c) | (1 << d)] = 494 - rank;
    rank++;
  }
}
function sliceIdx(ep: number[]): number {
  let mask = 0;
  for (let i = 0; i < NE; i++) if (ep[i] >= 8) mask |= 1 << i;
  return SLICE_MASK_INDEX[mask];
}
function cpIdx(cp: number[]): number { let v = 0; for (let i = 0; i < 7; i++) { let c = 0; for (let j = i + 1; j < NC; j++) if (cp[j] < cp[i]) c++; v += c * FACT[7 - i]; } return v; }
function ep8Idx(ep: number[]): number { let v = 0; for (let i = 0; i < 7; i++) { let c = 0; for (let j = i + 1; j < 8; j++) if (ep[j] < ep[i]) c++; v += c * FACT[7 - i]; } return v; }
function spIdx(ep: number[]): number { let v = 0; for (let i = 0; i < 3; i++) { let c = 0; for (let j = i + 1; j < 4; j++) if (ep[8 + j] < ep[8 + i]) c++; v += c * FACT[3 - i]; } return v; }
function cpFromIdx(v: number, cp: number[]): void { const pool = [0, 1, 2, 3, 4, 5, 6, 7]; for (let i = 0; i < NC; i++) { const f = FACT[7 - i]; const q = (v / f) | 0; cp[i] = pool.splice(q, 1)[0]; v -= q * f; } }
function epFromEp8(v: number, ep: number[]): void { const pool = [0, 1, 2, 3, 4, 5, 6, 7]; for (let i = 0; i < 8; i++) { const f = FACT[7 - i]; const q = (v / f) | 0; ep[i] = pool.splice(q, 1)[0]; v -= q * f; } for (let i = 8; i < NE; i++) ep[i] = i; }
function epFromSp(v: number, ep: number[]): void { const pool = [8, 9, 10, 11]; for (let i = 0; i < 4; i++) { const f = FACT[3 - i]; const q = (v / f) | 0; ep[8 + i] = pool.splice(q, 1)[0]; v -= q * f; } for (let i = 0; i < 8; i++) ep[i] = i; }

// Move tables for the single-cubie-group coordinates (18 moves).
function buildCoordMoveTables(): { twist: Uint16Array; flip: Uint16Array; slice: Uint16Array; cp: Uint16Array } {
  const twist = new Uint16Array(N_TWIST * 18);
  const flip = new Uint16Array(N_FLIP * 18);
  const slice = new Uint16Array(N_SLICE * 18);
  const cp = new Uint16Array(N_CP * 18);
  const c = identityCube();
  for (let i = 0; i < N_TWIST; i++) {
    for (let k = 0; k < 7; k++) c.co[k] = ((i / (3 ** (6 - k))) | 0) % 3;
    c.co[7] = (3 - (c.co.slice(0, 7).reduce((a, b) => a + b, 0) % 3)) % 3;
    for (let m = 0; m < 18; m++) { const d = cloneCube(c); applyMove(d, m); twist[i * 18 + m] = twistIdx(d.co); }
  }
  for (let i = 0; i < N_FLIP; i++) {
    for (let k = 0; k < 11; k++) c.eo[k] = ((i / (2 ** (10 - k))) | 0) % 2;
    c.eo[11] = c.eo.slice(0, 11).reduce((a, b) => a + b, 0) % 2;
    for (let m = 0; m < 18; m++) { const d = cloneCube(c); applyMove(d, m); flip[i * 18 + m] = flipIdx(d.eo); }
  }
  {
    const c2 = identityCube();
    // One representative arrangement per slice coordinate: slice edges in
    // the masked slots (in order), U/D edges in the remaining slots.
    for (let mask = 0; mask < 4096; mask++) {
      const idx = SLICE_MASK_INDEX[mask];
      if (idx < 0) continue;
      let s = 8, u = 0;
      for (let p = 0; p < 12; p++) c2.ep[p] = (mask & (1 << p)) !== 0 ? s++ : u++;
      for (let m = 0; m < 18; m++) { const dd = cloneCube(c2); applyMove(dd, m); slice[idx * 18 + m] = sliceIdx(dd.ep); }
    }
  }
  for (let i = 0; i < N_CP; i++) {
    cpFromIdx(i, c.cp);
    for (let m = 0; m < 18; m++) { const d = cloneCube(c); applyMove(d, m); cp[i * 18 + m] = cpIdx(d.cp); }
  }
  return { twist, flip, slice, cp };
}

// Exact BFS distance table for a pair of coordinates sharing a move set.
function buildPairPrune(sizeA: number, sizeB: number, moveA: Uint16Array, moveB: Uint16Array, moves: number): Int8Array {
  const dist = new Int8Array(sizeA * sizeB).fill(-1);
  dist[0] = 0;
  let frontier: number[] = [0];
  let depth = 0;
  while (frontier.length > 0) {
    const next: number[] = [];
    for (const idx of frontier) {
      const a = (idx / sizeB) | 0, b = idx % sizeB;
      for (let k = 0; k < moves; k++) {
        const idx2 = moveA[a * moves + k] * sizeB + moveB[b * moves + k];
        if (dist[idx2] === -1) { dist[idx2] = depth + 1; next.push(idx2); }
      }
    }
    frontier = next;
    depth++;
  }
  return dist;
}

const COORD = buildCoordMoveTables();
// Phase-1 pruning: (twist, slice) and (flip, slice).
const PR_TW_SL = buildPairPrune(N_TWIST, N_SLICE, COORD.twist, COORD.slice, 18);
const PR_FL_SL = buildPairPrune(N_FLIP, N_SLICE, COORD.flip, COORD.slice, 18);
function hPhase1(tw: number, fl: number, sl: number): number {
  const a = PR_TW_SL[tw * N_SLICE + sl];
  const b = PR_FL_SL[fl * N_SLICE + sl];
  return a > b ? a : b;
}

// Phase-2 move tables: the 10 moves that preserve the subgroup H.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2_FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];
const P2T = ((): { cp: Uint16Array; ep: Uint16Array; sp: Uint16Array } => {
  const cp = new Uint16Array(N_CP * 10);
  const ep = new Uint16Array(N_EP8 * 10);
  const sp = new Uint16Array(N_SP * 10);
  const c = identityCube();
  for (let i = 0; i < N_CP; i++) { cpFromIdx(i, c.cp); for (let k = 0; k < 10; k++) { const d = cloneCube(c); applyMove(d, P2_MOVES[k]); cp[i * 10 + k] = cpIdx(d.cp); } }
  for (let i = 0; i < N_EP8; i++) { epFromEp8(i, c.ep); for (let k = 0; k < 10; k++) { const d = cloneCube(c); applyMove(d, P2_MOVES[k]); ep[i * 10 + k] = ep8Idx(d.ep); } }
  for (let i = 0; i < N_SP; i++) { epFromSp(i, c.ep); for (let k = 0; k < 10; k++) { const d = cloneCube(c); applyMove(d, P2_MOVES[k]); sp[i * 10 + k] = spIdx(d.ep); } }
  return { cp, ep, sp };
})();
const PR_CP_SP = buildPairPrune(N_CP, N_SP, P2T.cp, P2T.sp, 10);
const PR_EP_SP = buildPairPrune(N_EP8, N_SP, P2T.ep, P2T.sp, 10);
function hPhase2(cp: number, ep: number, sp: number): number {
  const a = PR_CP_SP[cp * N_SP + sp];
  const b = PR_EP_SP[ep * N_SP + sp];
  return a > b ? a : b;
}

// ---------------------------------------------------------------------------
// Solvers. Budgets are node counts; `pool` is a shared countdown so the
// whole run stays inside a fixed, deterministic work envelope.
// ---------------------------------------------------------------------------

type Pool = { left: number; up?: Pool };
function chainLeft(p?: Pool): number {
  let m = Infinity;
  for (let q = p; q; q = q.up) if (q.left < m) m = q.left;
  return m;
}
type Budget = { p1Nodes: number; candCap: number; p2Total: number; p2Per: number; p1Max?: number; rev?: boolean; targetL?: number; pool?: Pool };

// Phase 2: optimal IDA* inside H (10 generators). Returns the shortest
// completion with length <= maxD2, or null when the node budget runs out.
function phase2Solve(cp0: number, ep0: number, sp0: number, maxD2: number, nodeBudget: number, bannedFace: number): { sol: number[] | null; nodes: number } {
  if (cp0 === 0 && ep0 === 0 && sp0 === 0) return { sol: [], nodes: 0 };
  let nodes = 0;
  let aborted = false;
  const path: number[] = [];
  const dfs = (cp: number, ep: number, sp: number, depth: number, lastFace: number, limit: number): boolean => {
    if (aborted) return false;
    nodes++;
    if (nodes > nodeBudget) { aborted = true; return false; }
    if (cp === 0 && ep === 0 && sp === 0) return true;
    if (depth === limit) return false;
    if (depth + hPhase2(cp, ep, sp) > limit) return false;
    for (let k = 0; k < 10; k++) {
      const f = P2_FACE[k];
      if (f === lastFace) continue;
      if (lastFace >= 0 && f === OPPF[lastFace] && f < lastFace) continue;
      if (depth === 0 && f === bannedFace) continue;
      path.push(P2_MOVES[k]);
      if (dfs(P2T.cp[cp * 10 + k], P2T.ep[ep * 10 + k], P2T.sp[sp * 10 + k], depth + 1, f, limit)) return true;
      path.pop();
      if (aborted) return false;
    }
    return false;
  };
  for (let d = hPhase2(cp0, ep0, sp0); d <= maxD2; d++) {
    path.length = 0;
    if (dfs(cp0, ep0, sp0, 0, -1, d)) return { sol: path.slice(), nodes };
    if (aborted) return { sol: null, nodes };
  }
  return { sol: null, nodes };
}

type Cand = { moves: number[]; d1: number; cp: number; ep: number; sp: number; lb: number };

// Two-phase solve on the U/D axis with interleaved candidate completion.
// Returns the shortest solution found within the budgets (not necessarily
// the two-phase optimum when a budget cuts in), or null if none was found.
function twoPhase(cube: Cubie, B: Budget): number[] | null {
  const charge = (n: number): void => { for (let q = B.pool; q; q = q.up) q.left -= n; };
  const tw0 = twistIdx(cube.co), fl0 = flipIdx(cube.eo), sl0 = sliceIdx(cube.ep);
  if (tw0 === 0 && fl0 === 0 && sl0 === 0) {
    const cap = B.targetL !== undefined ? B.targetL : 22;
    const r = phase2Solve(cpIdx(cube.cp), ep8Idx(cube.ep), spIdx(cube.ep), cap, Math.min(B.p2Total, chainLeft(B.pool)), -1);
    charge(r.nodes);
    return r.sol;
  }
  const cands: Cand[] = [];
  const seen = new Set<number>();
  const path: number[] = [];
  let p1Nodes = 0;
  let aborted = false;
  const record = (): void => {
    const d = cloneCube(cube);
    for (const m of path) applyMove(d, m);
    const cp = cpIdx(d.cp), ep = ep8Idx(d.ep), sp = spIdx(d.ep);
    const key = cp * 4096 * 32 + ep * 32 + sp;
    if (seen.has(key)) return;
    seen.add(key);
    cands.push({ moves: path.slice(), d1: path.length, cp, ep, sp, lb: path.length + hPhase2(cp, ep, sp) });
  };
  const dfs = (tw: number, fl: number, sl: number, depth: number, lastFace: number, limit: number): void => {
    if (aborted) return;
    p1Nodes++;
    if (p1Nodes > B.p1Nodes) { aborted = true; return; }
    if ((p1Nodes & 1023) === 0 && chainLeft(B.pool) - (p1Nodes + p2Spent) <= 0) { aborted = true; return; }
    if (tw === 0 && fl === 0 && sl === 0) { if (depth > 0) record(); return; }
    if (depth === limit) return;
    if (depth + hPhase1(tw, fl, sl) > limit) return;
    for (let mi = 0; mi < 18; mi++) {
      const m = B.rev ? 17 - mi : mi;
      const f = (m / 3) | 0;
      if (f === lastFace) continue;
      if (lastFace >= 0 && f === OPPF[lastFace] && f < lastFace) continue;
      path.push(m);
      dfs(COORD.twist[tw * 18 + m], COORD.flip[fl * 18 + m], COORD.slice[sl * 18 + m], depth + 1, f, limit);
      path.pop();
      if (aborted) return;
    }
  };
  let best: number[] | null = null;
  let bestTotal = Infinity;
  let p2Spent = 0;
  let tried = 0;
  const h0 = hPhase1(tw0, fl0, sl0);
  for (let iter = 0; iter <= (B.p1Max ?? 12) - h0; iter++) {
    const limit = h0 + iter;
    if (limit >= bestTotal) break;
    const before = cands.length;
    dfs(tw0, fl0, sl0, 0, -1, limit);
    const fresh = cands.splice(before);
    fresh.sort((a, b) => a.lb - b.lb);
    for (const c of fresh) {
      if (c.lb >= bestTotal) continue;
      if (tried >= B.candCap || p2Spent >= B.p2Total) break;
      const maxD2 = best === null ? 22 : bestTotal - c.d1 - 1;
      if (maxD2 < hPhase2(c.cp, c.ep, c.sp)) continue;
      const remain = chainLeft(B.pool) - (p1Nodes + p2Spent);
      if (remain <= 0) break;
      tried++;
      const banned = (c.moves[c.moves.length - 1] / 3) | 0;
      const r = phase2Solve(c.cp, c.ep, c.sp, maxD2, Math.min(B.p2Per, remain), banned);
      p2Spent += r.nodes;
      if (r.sol !== null) {
        const tot = c.d1 + r.sol.length;
        if (tot < bestTotal) {
          bestTotal = tot; best = c.moves.concat(r.sol);
          if (B.targetL !== undefined && tot <= B.targetL) { charge(p1Nodes + p2Spent); return best; }
        }
      }
    }
    cands.push(...fresh);
    if (aborted || tried >= B.candCap || p2Spent >= B.p2Total) break;
  }
  if (best === null) {
    if (B.targetL !== undefined) { charge(p1Nodes + p2Spent); return null; }
    // Fallback: complete the most promising candidates with a larger share.
    cands.sort((a, b) => a.lb - b.lb);
    for (const c of cands.slice(0, 8)) {
      const banned = (c.moves[c.moves.length - 1] / 3) | 0;
      const remain = chainLeft(B.pool) - (p1Nodes + p2Spent);
      if (remain <= 0) break;
      const r = phase2Solve(c.cp, c.ep, c.sp, 22, Math.min(B.p2Per * 4, remain), banned);
      p2Spent += r.nodes;
      if (r.sol !== null) { charge(p1Nodes + p2Spent); return c.moves.concat(r.sol); }
    }
    charge(p1Nodes + p2Spent);
    return null;
  }
  charge(p1Nodes + p2Spent);
  return best;
}

// One decomposition: index 0-2 = the cube itself on axes 0-2,
// 3-5 = the inverse cube on axes 0-2. The solution is translated back
// into the original cube's move alphabet.
function runDecomp(cube: Cubie, idx: number, B: Budget): number[] | null {
  const inv = idx >= 3;
  const a = idx % 3;
  const base = inv ? invCube(cube) : cube;
  const cc = conjCube(base, a);
  let sol = twoPhase(cc, B);
  if (sol === null) return null;
  if (a > 0) {
    const invMap = PI_INV[a] as number[];
    sol = sol.map((m) => invMap[m]);
  }
  if (inv) sol = invSeq(sol);
  return sol;
}

// Solve via a set of decompositions (default: all six). `order` lists the
// decomposition indices to try, in order; `stopAt` ends the sweep early
// once the incumbent is at most that long. Returns the best solution and
// the best length each decomposition achieved in this call.
function solveAllDecomps(cube: Cubie, B: Budget, opts?: { order?: number[]; stopAt?: number }): { sol: number[] | null; per: (number | null)[] } {
  const per: (number | null)[] = [null, null, null, null, null, null];
  let best: number[] | null = null;
  const order = opts?.order ?? [0, 1, 2, 3, 4, 5];
  for (const idx of order) {
    if (chainLeft(B.pool) <= 0 && best !== null) break;
    const sol = runDecomp(cube, idx, B);
    if (sol === null) continue;
    per[idx] = sol.length;
    if (best === null || sol.length < best.length) best = sol;
    if (opts?.stopAt !== undefined && best.length <= opts.stopAt) break;
  }
  return { sol: best, per };
}

// Admissible lower bound on the solution length: the phase-1 distance of
// every decomposition lower-bounds the total (any solution's phase-1 part
// is at least that long), so the max over decompositions is a valid bound.
// It is weak (phase 1 ignores phase 2 entirely), but it is exact bookkeeping
// for the probe discipline: an instance at its bound is provably done.
function lowerBound(cube: Cubie): number {
  let lb = 0;
  for (let idx = 0; idx < 6; idx++) {
    const base = idx >= 3 ? invCube(cube) : cube;
    const cc = conjCube(base, idx % 3);
    const h = hPhase1(twistIdx(cc.co), flipIdx(cc.eo), sliceIdx(cc.ep));
    if (h > lb) lb = h;
  }
  return lb;
}

function solveCubeStageA(cube: Cubie): { sol: number[] | null; per: (number | null)[] } {
  const r = solveAllDecomps(cube, BUDGET_A, { stopAt: 17 });
  if (r.sol !== null) return r;
  // Guaranteed-solution path with generous budgets on the plain axis.
  return { sol: twoPhase(cube, BUDGET_FALLBACK), per: r.per };
}

const BUDGET_A: Budget = { p1Nodes: 2500000, candCap: 500, p2Total: 4000000, p2Per: 600000, p1Max: 12 };
// Probe budgets: a probe seeks any solution of length <= targetL and stops
// at the first hit, so it spends only what the descent step needs.
const BUDGET_PROBE: Budget = { p1Nodes: 16000000, candCap: 60000, p2Total: 25000000, p2Per: 6000000, p1Max: 13 };
const PROBE_POOL_NODES = 85000000;
const FWD_POOL_NODES = 190000000;
// Stage C: deep single-decomposition runs, forward and reversed move order.
const BUDGET_C: Budget = { p1Nodes: 130000000, candCap: 300000, p2Total: 60000000, p2Per: 20000000, p1Max: 13 };
const BUDGET_FALLBACK: Budget = { p1Nodes: 60000000, candCap: 100000, p2Total: 40000000, p2Per: 4000000 };
// One global node pool funds stages B and C; stage B draws through its own
// sub-pool so the concentrated stage always keeps a reserve. Per-instance
// pools chain into these, and the searches poll the chain, so the caps are
// hard: the whole run's upgrade work is bounded deterministically.
const GLOBAL_POOL_NODES = 330000000;
// Forward probes draw through a sub-pool so concentrated probes always
// keep a reserve: some instances are provably spread-proof at depth 13
// and only a concentrated run can move them.
const INSTANCE_C_POOL_NODES = 260000000;

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  type Work = { id: string; cube: Cubie | null; sol: number[] | null; perMin: (number | null)[] };
  const work: Work[] = [];
  const mergePer = (w: Work, per: (number | null)[]): void => {
    for (let i = 0; i < 6; i++) {
      const v = per[i];
      if (v !== null && (w.perMin[i] === null || v < (w.perMin[i] as number))) w.perMin[i] = v;
    }
  };
  // Stage A: every instance gets a solid six-decomposition solution, and
  // we remember which decompositions produced what.
  for (const id of ids) {
    const text = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(text);
    const w: Work = { id, cube, sol: null, perMin: [null, null, null, null, null, null] };
    if (cube !== null) {
      const r = solveCubeStageA(cube);
      w.sol = r.sol;
      mergePer(w, r.per);
    }
    work.push(w);
  }
  const globalPool: Pool = { left: GLOBAL_POOL_NODES };
  const fwdPool: Pool = { left: FWD_POOL_NODES, up: globalPool };
  // ------------------------------------------------------------------
  // Probe descent (replaces the v3 stages B and C). Each instance carries
  // an admissible lower bound; a probe at L = best - 1 either returns a
  // solution of length <= L (first hit wins) or spends its budget and
  // marks the instance done at that L. Forward probes (spread over all
  // six decompositions, recorded order) run in passes, shortest incumbent
  // first; when a full pass stalls, concentrated probes (deep single
  // decompositions on the ones that produced the incumbent, forward and
  // reversed move order) take a round. Instances at their lower bound are
  // provably finished and are never probed again.
  // ------------------------------------------------------------------
  type Probe = { w: Work; lb: number; doneF: boolean; doneC: boolean };
  const probes: Probe[] = [];
  for (const w of work) {
    if (w.cube !== null && w.sol !== null) probes.push({ w, lb: lowerBound(w.cube), doneF: false, doneC: false });
  }
  const solLen = (w: Work): number => (w.sol as number[]).length;
  const decompOrder = (w: Work): number[] => [0, 1, 2, 3, 4, 5].sort((x, y) => {
    const vx = w.perMin[x] === null ? 99 : (w.perMin[x] as number);
    const vy = w.perMin[y] === null ? 99 : (w.perMin[y] as number);
    return vx - vy || x - y;
  });
  const notePer = (w: Work, idx: number, sol: number[]): void => {
    if (w.perMin[idx] === null || sol.length < (w.perMin[idx] as number)) w.perMin[idx] = sol.length;
  };
  const probeFwd = (p: Probe): boolean => {
    const w = p.w;
    const L = solLen(w) - 1;
    const pool: Pool = { left: PROBE_POOL_NODES, up: fwdPool };
    for (const idx of decompOrder(w)) {
      if (chainLeft(pool) <= 0) break;
      const sol = runDecomp(w.cube as Cubie, idx, { ...BUDGET_PROBE, targetL: L, pool });
      if (sol !== null) {
        notePer(w, idx, sol);
        if (sol.length <= L) { w.sol = sol; return true; }
      }
    }
    return false;
  };
  const probeConc = (p: Probe): boolean => {
    const w = p.w;
    const L = solLen(w) - 1;
    const pool: Pool = { left: INSTANCE_C_POOL_NODES, up: globalPool };
    let tied = [0, 1, 2, 3, 4, 5].filter((i) => w.perMin[i] === solLen(w));
    if (tied.length === 0) {
      let arg = 0;
      for (let i = 1; i < 6; i++) {
        const v = w.perMin[i] === null ? 99 : (w.perMin[i] as number);
        const va = w.perMin[arg] === null ? 99 : (w.perMin[arg] as number);
        if (v < va) arg = i;
      }
      tied = [arg];
    }
    tied = tied.slice(0, 3);
    for (let t = 0; t < tied.length; t++) {
      const idx = tied[t];
      for (const rev of t % 2 === 0 ? [false, true] : [true, false]) {
        if (chainLeft(pool) <= 0) return false;
        const sol = runDecomp(w.cube as Cubie, idx, { ...BUDGET_C, rev, targetL: L, pool });
        if (sol !== null) {
          notePer(w, idx, sol);
          if (sol.length <= L) { w.sol = sol; return true; }
        }
      }
    }
    return false;
  };
  for (;;) {
    if (chainLeft(globalPool) <= 0) break;
    let anySuccess = false;
    const live = probes
      .filter((p) => !p.doneF && solLen(p.w) >= 18 && solLen(p.w) > p.lb)
      .sort((a, b) => solLen(a.w) - solLen(b.w) || (a.w.id < b.w.id ? -1 : 1));
    for (const p of live) {
      if (chainLeft(fwdPool) <= 0) break;
      if (probeFwd(p)) anySuccess = true;
      else p.doneF = true;
    }
    if (anySuccess) continue;
    let concSuccess = false;
    const hard = probes
      .filter((p) => !p.doneC && solLen(p.w) >= 19 && solLen(p.w) > p.lb)
      .sort((a, b) => solLen(b.w) - solLen(a.w) || (a.w.id < b.w.id ? -1 : 1));
    for (const p of hard) {
      if (chainLeft(globalPool) <= 0) break;
      if (probeConc(p)) { concSuccess = true; p.doneF = false; }
      else p.doneC = true;
    }
    if (!concSuccess) break;
  }
  // Final cheap probes for the instances stage A already brought to 17 or
  // less: one shallow pass each, only while the pool clearly allows it.
  for (const p of probes.slice().sort((a, b) => solLen(a.w) - solLen(b.w) || (a.w.id < b.w.id ? -1 : 1))) {
    if (solLen(p.w) >= 18 || solLen(p.w) <= p.lb) continue;
    if (chainLeft(globalPool) < 40000000) break;
    const w = p.w;
    const L = solLen(w) - 1;
    const pool: Pool = { left: 40000000, up: globalPool };
    for (const idx of decompOrder(w)) {
      if (chainLeft(pool) <= 0) break;
      const sol = runDecomp(w.cube as Cubie, idx, { ...BUDGET_PROBE, p1Nodes: 8000000, targetL: L, pool });
      if (sol !== null && sol.length <= L) { w.sol = sol; break; }
    }
  }
  for (const w of work) {
    let solution = '';
    if (w.cube !== null && w.sol !== null) {
      // Never emit an unverified solution.
      const check = cloneCube(w.cube);
      for (const m of w.sol) applyMove(check, m);
      if (isSolved(check)) solution = w.sol.map((m) => MOVE_NAME[m]).join(' ');
    }
    const dir = join(outputDir, w.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'solution.txt'), solution + '\n');
  }
}

main();
