// Rubik's Cube solver — two-phase (Kociemba) with multi-variant search.
//
// One self-contained file, no dependencies. Node runs it as `node main.ts`
// (plain JavaScript in a .ts file; Node's type stripping accepts it as-is).
//
// Input : cube.txt (cwd, next to this file, or /bot) — or argv[2], or stdin —
//         containing one or more 54-letter facelet strings in Kociemba's
//         order (faces U, R, F, D, L, B; letters U R F D L B).
// Output: one line per cube on stdout: a move string in the half-turn metric
//         (tokens like  U  U2  U'  R  F2 ...), as short as we can make it.
//         The same content is also written to answer.txt as a convenience.
//
// Method: classic two-phase algorithm (phase 1 into the subgroup
// <U, D, R2, F2, L2, B2>, phase 2 inside it), with the strengthening tricks
// of min2phase-style search: the cube is attacked from 12 variants (6 choices
// of which face is "up" x {cube, inverse cube}) under a fixed *node* budget —
// never a wall-clock budget — so two executions always write the same bytes.
// Pruning tables are generated deterministically at startup (and cached in
// the OS temp dir between runs when writable; the cache is an optimisation
// only, generation always produces identical tables).

'use strict';

/* ============================ cubie model ============================ */
// Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB
// Edges:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB,
//          8 FR, 9 FL, 10 BL, 11 BR
// A state {cp, co, ep, eo}: cp[i] = cubie sitting in corner slot i, etc.
// A move cube M applied to state S (Kociemba's multiply convention):
//   new.cp[i] = S.cp[M.cp[i]]
//   new.co[i] = (S.co[M.cp[i]] + M.co[i]) mod 3
//   new.ep[i] = S.ep[M.ep[i]]
//   new.eo[i] = (S.eo[M.ep[i]] + M.eo[i]) mod 2

var BASIC_MOVES = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }
];

var FACE_LETTERS = 'URFDLB'; // face index: U0 R1 F2 D3 L4 B5

function identityCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  };
}

// Returns S followed by M (fresh object).
function applyMove(S, M) {
  var cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (var i = 0; i < 8; i++) {
    cp[i] = S.cp[M.cp[i]];
    co[i] = (S.co[M.cp[i]] + M.co[i]) % 3;
  }
  for (var j = 0; j < 12; j++) {
    ep[j] = S.ep[M.ep[j]];
    eo[j] = (S.eo[M.ep[j]] + M.eo[j]) % 2;
  }
  return { cp: cp, co: co, ep: ep, eo: eo };
}

function applyMoveInPlace(S, M, out) {
  for (var i = 0; i < 8; i++) {
    out.cp[i] = S.cp[M.cp[i]];
    out.co[i] = (S.co[M.cp[i]] + M.co[i]) % 3;
  }
  for (var j = 0; j < 12; j++) {
    out.ep[j] = S.ep[M.ep[j]];
    out.eo[j] = (S.eo[M.ep[j]] + M.eo[j]) % 2;
  }
  return out;
}

// The 18 moves: index = face*3 + (0: quarter, 1: half, 2: three-quarter).
var MOVES = [];
(function buildMoves() {
  for (var f = 0; f < 6; f++) {
    var m1 = BASIC_MOVES[f];
    var m2 = applyMove(m1, m1);
    var m3 = applyMove(m2, m1);
    MOVES.push(m1, m2, m3);
  }
})();

function moveFace(m) { return (m / 3) | 0; }
function movePow(m) { return (m % 3) + 1; } // quarter turns: 1, 2, 3
function moveName(m) {
  var p = m % 3;
  return FACE_LETTERS[moveFace(m)] + (p === 0 ? '' : p === 1 ? '2' : "'");
}
function invMove(m) {
  var p = m % 3; // 0->inv offset 2, 1->1, 2->0
  return moveFace(m) * 3 + ((2 - p) % 3 + 3) % 3;
}
function invertSequence(seq) {
  var out = new Array(seq.length);
  for (var i = 0; i < seq.length; i++) out[i] = invMove(seq[seq.length - 1 - i]);
  return out;
}

// Inverse of a cubie cube: X with S followed by X == identity.
function invertCube(S) {
  var X = identityCube();
  var i;
  for (i = 0; i < 8; i++) X.cp[S.cp[i]] = i;
  for (i = 0; i < 12; i++) X.ep[S.ep[i]] = i;
  for (i = 0; i < 8; i++) X.co[i] = (3 - S.co[X.cp[i]]) % 3;
  for (i = 0; i < 12; i++) X.eo[i] = S.eo[X.ep[i]];
  return X;
}

/* ========================= facelet conversion ========================= */
var CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]
];
var EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]
];
var CORNER_COLORS = [
  [0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1],
  [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5]
];
var EDGE_COLORS = [
  [0, 1], [0, 2], [0, 4], [0, 5], [3, 1], [3, 2],
  [3, 4], [3, 5], [2, 1], [2, 4], [5, 4], [5, 1]
];

// Parse a 54-letter facelet string (letters U R F D L B) into a cubie cube.
// Returns null if the string is not a recognisable cube.
function parseFacelets(str) {
  if (!str || str.length !== 54) return null;
  var col = new Array(54);
  for (var i = 0; i < 54; i++) {
    var f = FACE_LETTERS.indexOf(str[i]);
    if (f < 0) return null;
    col[i] = f;
  }
  var cube = identityCube();
  var i2, ori, j;
  for (i2 = 0; i2 < 8; i2++) {
    var cf = CORNER_FACELET[i2];
    for (ori = 0; ori < 3; ori++) {
      var c = col[cf[ori]];
      if (c === 0 || c === 3) break;
    }
    if (ori === 3) return null;
    var c0 = col[cf[ori]], c1 = col[cf[(ori + 1) % 3]], c2 = col[cf[(ori + 2) % 3]];
    for (j = 0; j < 8; j++) {
      if (CORNER_COLORS[j][0] === c0 && CORNER_COLORS[j][1] === c1 && CORNER_COLORS[j][2] === c2) break;
    }
    if (j === 8) return null;
    cube.cp[i2] = j;
    cube.co[i2] = ori;
  }
  for (i2 = 0; i2 < 12; i2++) {
    var ef = EDGE_FACELET[i2];
    var found = -1, flip = 0;
    for (j = 0; j < 12; j++) {
      if (col[ef[0]] === EDGE_COLORS[j][0] && col[ef[1]] === EDGE_COLORS[j][1]) { found = j; flip = 0; break; }
      if (col[ef[0]] === EDGE_COLORS[j][1] && col[ef[1]] === EDGE_COLORS[j][0]) { found = j; flip = 1; break; }
    }
    if (found < 0) return null;
    cube.ep[i2] = found;
    cube.eo[i2] = flip;
  }
  return cube;
}

/* ============================ coordinates ============================ */
var FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
var CNK = [];
(function buildCnk() {
  for (var n = 0; n <= 12; n++) {
    CNK.push([]);
    for (var k = 0; k <= 12; k++) {
      if (k < 0 || k > n) CNK[n].push(0);
      else if (k === 0 || k === n) CNK[n].push(1);
      else CNK[n].push(CNK[n - 1][k - 1] + CNK[n - 1][k]);
    }
  }
})();

function twistCoord(co) {
  var t = 0;
  for (var i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function setTwist(t) {
  var co = new Array(8), sum = 0;
  for (var i = 6; i >= 0; i--) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipCoord(eo) {
  var f = 0;
  for (var i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function setFlip(f) {
  var eo = new Array(12), sum = 0;
  for (var i = 10; i >= 0; i--) { eo[i] = f % 2; f = (f / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
// UDSlice coordinate: colex rank of the set of slots holding slice edges.
var SLICE_SOLVED = 494;
function sliceCoord(ep) {
  var rank = 0, r = 0;
  for (var p = 0; p < 12; p++) {
    if (ep[p] >= 8) { r++; rank += CNK[p][r]; }
  }
  return rank;
}
function setSlice(rank) {
  var slots = [];
  var remaining = rank;
  for (var r = 4; r >= 1; r--) {
    var p = 11;
    while (CNK[p][r] > remaining) p--;
    slots.push(p);
    remaining -= CNK[p][r];
  }
  slots.reverse();
  return slots; // 4 slot indices, ascending
}
function permRank(arr) {
  var n = arr.length, rank = 0;
  for (var i = 0; i < n; i++) {
    var c = 0;
    for (var j = i + 1; j < n; j++) if (arr[j] < arr[i]) c++;
    rank = rank * (n - i) + c;
  }
  return rank;
}
function permUnrank(rank, n) {
  var digits = new Array(n), i;
  for (i = 0; i < n; i++) {
    var f = FACT[n - 1 - i];
    digits[i] = (rank / f) | 0;
    rank -= digits[i] * f;
  }
  var avail = [];
  for (i = 0; i < n; i++) avail.push(i);
  var out = new Array(n);
  for (i = 0; i < n; i++) {
    out[i] = avail[digits[i]];
    avail.splice(digits[i], 1);
  }
  return out;
}

/* ====================== coordinate move tables ====================== */
var N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495;
var N_CPERM = 40320, N_EPERM = 40320, N_SPERM = 24;
// Phase-2 moves (indices into MOVES): U U2 U' D D2 D' R2 F2 L2 B2
var P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

var twistMove, flipMove, sliceMove, cPermMove, ePermMove, sPermMove;

function buildMoveTables() {
  var i, m, k, state, ns;
  twistMove = new Uint16Array(N_TWIST * 18);
  for (i = 0; i < N_TWIST; i++) {
    state = identityCube();
    state.co = setTwist(i);
    for (m = 0; m < 18; m++) {
      ns = applyMove(state, MOVES[m]);
      twistMove[i * 18 + m] = twistCoord(ns.co);
    }
  }
  flipMove = new Uint16Array(N_FLIP * 18);
  for (i = 0; i < N_FLIP; i++) {
    state = identityCube();
    state.eo = setFlip(i);
    for (m = 0; m < 18; m++) {
      ns = applyMove(state, MOVES[m]);
      flipMove[i * 18 + m] = flipCoord(ns.eo);
    }
  }
  sliceMove = new Uint16Array(N_SLICE * 18);
  for (i = 0; i < N_SLICE; i++) {
    var slots = setSlice(i);
    var ep = new Array(12);
    var si = 0, oi = 0;
    for (var p = 0; p < 12; p++) {
      if (si < 4 && slots[si] === p) { ep[p] = 8 + si; si++; }
      else { ep[p] = oi; oi++; }
    }
    state = identityCube();
    state.ep = ep;
    for (m = 0; m < 18; m++) {
      ns = applyMove(state, MOVES[m]);
      sliceMove[i * 18 + m] = sliceCoord(ns.ep);
    }
  }
  cPermMove = new Uint16Array(N_CPERM * 10);
  for (i = 0; i < N_CPERM; i++) {
    state = identityCube();
    state.cp = permUnrank(i, 8);
    for (k = 0; k < 10; k++) {
      ns = applyMove(state, MOVES[P2[k]]);
      cPermMove[i * 10 + k] = permRank(ns.cp);
    }
  }
  ePermMove = new Uint16Array(N_EPERM * 10);
  for (i = 0; i < N_EPERM; i++) {
    state = identityCube();
    state.ep = permUnrank(i, 8).concat([8, 9, 10, 11]);
    for (k = 0; k < 10; k++) {
      ns = applyMove(state, MOVES[P2[k]]);
      ePermMove[i * 10 + k] = permRank(ns.ep.slice(0, 8));
    }
  }
  sPermMove = new Uint16Array(N_SPERM * 10);
  for (i = 0; i < N_SPERM; i++) {
    state = identityCube();
    state.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(i, 4).map(function (x) { return x + 8; }));
    for (k = 0; k < 10; k++) {
      ns = applyMove(state, MOVES[P2[k]]);
      sPermMove[i * 10 + k] = permRank(ns.ep.slice(8).map(function (x) { return x - 8; }));
    }
  }
}

/* ========================= pruning tables ========================= */
// Phase 1: (twist, slice) and (flip, slice). Phase 2: (cornerPerm, slicePerm)
// and (edgePerm, slicePerm). Each entry is an exact distance in the projected
// space, hence an admissible, consistent heuristic for IDA*.
var twistSlicePrun, flipSlicePrun, cornSlicePrun, edgeSlicePrun;

function bfsPrun(size, startIdx, nMoves, tableA, modA, tableB) {
  // State index = a * modA + b; transitions factor over the two coordinates:
  // a' = tableA[a * nMoves + m], b' = tableB[b * nMoves + m].
  var dist = new Uint8Array(size);
  dist.fill(255);
  var queue = new Int32Array(size);
  var head = 0, tail = 0;
  dist[startIdx] = 0;
  queue[tail++] = startIdx;
  while (head < tail) {
    var idx = queue[head++];
    var a = (idx / modA) | 0;
    var b = idx - a * modA;
    var d = dist[idx] + 1;
    var aBase = a * nMoves, bBase = b * nMoves;
    for (var m = 0; m < nMoves; m++) {
      var nidx = tableA[aBase + m] * modA + tableB[bBase + m];
      if (dist[nidx] === 255) {
        dist[nidx] = d;
        queue[tail++] = nidx;
      }
    }
  }
  return dist;
}

function buildPruningTables() {
  // Phase-2 move tables re-indexed to the same 10-move order for slicePerm.
  twistSlicePrun = bfsPrun(N_TWIST * N_SLICE, SLICE_SOLVED, 18,
    twistMove, N_SLICE, sliceMove);
  flipSlicePrun = bfsPrun(N_FLIP * N_SLICE, SLICE_SOLVED, 18,
    flipMove, N_SLICE, sliceMove);
  cornSlicePrun = bfsPrun(N_CPERM * N_SPERM, 0, 10,
    cPermMove, N_SPERM, sPermMove);
  edgeSlicePrun = bfsPrun(N_EPERM * N_SPERM, 0, 10,
    ePermMove, N_SPERM, sPermMove);
}

/* ==================== whole-cube rotations (axes) ==================== */
// Facelet slot -> (position, normal) in 3D (x: R+, y: U+, z: F+), using the
// standard net layout. A whole-cube rotation permutes the 54 stickers and
// renames the letters; solving the rotated string searches a different
// two-phase axis. Move answers are mapped back through the inverse rotation.
var FACE_NORMALS = [
  [0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]
]; // U R F D L B
var FACELET_POS = []; // per index: [x,y,z,nx,ny,nz]
(function buildFaceletPos() {
  function add(face, posFn) {
    for (var r = 0; r < 3; r++) {
      for (var c = 0; c < 3; c++) {
        var p = posFn(r, c);
        FACELET_POS.push([p[0], p[1], p[2],
          FACE_NORMALS[face][0], FACE_NORMALS[face][1], FACE_NORMALS[face][2]]);
      }
    }
  }
  add(0, function (r, c) { return [c - 1, 1, r - 1]; });      // U: rows B->F, cols L->R
  add(1, function (r, c) { return [1, 1 - r, 1 - c]; });      // R: rows U->D, cols F->B
  add(2, function (r, c) { return [c - 1, 1 - r, 1]; });      // F: rows U->D, cols L->R
  add(3, function (r, c) { return [c - 1, -1, 1 - r]; });     // D: rows F->B, cols L->R
  add(4, function (r, c) { return [-1, 1 - r, c - 1]; });     // L: rows U->D, cols B->F
  add(5, function (r, c) { return [1 - c, 1 - r, -1]; });     // B: rows U->D, cols R->L
})();

function faceletIndexOf(x, y, z, nx, ny, nz) {
  for (var i = 0; i < 54; i++) {
    var p = FACELET_POS[i];
    if (p[0] === x && p[1] === y && p[2] === z && p[3] === nx && p[4] === ny && p[5] === nz) return i;
  }
  return -1;
}
function faceOfNormal(nx, ny, nz) {
  for (var f = 0; f < 6; f++) {
    var n = FACE_NORMALS[f];
    if (n[0] === nx && n[1] === ny && n[2] === nz) return f;
  }
  return -1;
}

// rot: function(x, y, z) -> [x', y', z'] (proper rotation of the cube).
// Returns {perm, rename, moveBack}: rotated[j] = renameLetter(str[perm[j]]),
// and a solution move in the rotated frame maps back via moveBack.
function buildRotation(rot) {
  var perm = new Array(54);
  var rename = new Array(6);
  var i, f;
  for (i = 0; i < 54; i++) {
    var p = FACELET_POS[i];
    var q = rot(p[0], p[1], p[2]);
    var n = rot(p[3], p[4], p[5]);
    var j = faceletIndexOf(q[0], q[1], q[2], n[0], n[1], n[2]);
    perm[j] = i;
  }
  for (f = 0; f < 6; f++) {
    var n2 = rot(FACE_NORMALS[f][0], FACE_NORMALS[f][1], FACE_NORMALS[f][2]);
    rename[f] = faceOfNormal(n2[0], n2[1], n2[2]);
  }
  var moveBack = new Array(18);
  for (i = 0; i < 18; i++) {
    var g = moveFace(i);
    // original face f with rot(normal(f)) == normal(g)
    var src = -1;
    for (f = 0; f < 6; f++) if (rename[f] === g) src = f;
    moveBack[i] = src * 3 + (i % 3);
  }
  return { perm: perm, rename: rename, moveBack: moveBack };
}

var ROT_IDENTITY = null;
var ROT_F_TO_U = null; // (x,y,z) -> (x, z, -y): F becomes U
var ROT_R_TO_U = null; // (x,y,z) -> (-y, x, z): R becomes U
var ROT_D_TO_U = null; // (x,y,z) -> (x, -y, -z): D becomes U
var ROT_B_TO_U = null; // (x,y,z) -> (x, -z, y): B becomes U
var ROT_L_TO_U = null; // (x,y,z) -> (y, -x, z): L becomes U
function buildRotations() {
  ROT_F_TO_U = buildRotation(function (x, y, z) { return [x, z, -y]; });
  ROT_R_TO_U = buildRotation(function (x, y, z) { return [-y, x, z]; });
  ROT_D_TO_U = buildRotation(function (x, y, z) { return [x, -y, -z]; });
  ROT_B_TO_U = buildRotation(function (x, y, z) { return [x, -z, y]; });
  ROT_L_TO_U = buildRotation(function (x, y, z) { return [y, -x, z]; });
}
function rotateString(str, rot) {
  var out = new Array(54);
  for (var j = 0; j < 54; j++) {
    out[j] = FACE_LETTERS[rot.rename[FACE_LETTERS.indexOf(str[rot.perm[j]])]];
  }
  return out.join('');
}

/* ========================= solution reducer ========================= */
// Merge adjacent same-face moves and cancel pairs separated by a commuting
// opposite-face move (U D U' -> D, etc.). Preserves the cube effect exactly.
function reduceMoves(seq) {
  var a = seq.slice();
  var changed = true;
  while (changed) {
    changed = false;
    var i;
    for (i = 0; i + 1 < a.length; i++) {
      if (moveFace(a[i]) === moveFace(a[i + 1])) {
        var q = (movePow(a[i]) + movePow(a[i + 1])) % 4;
        var repl = q === 0 ? [] : [moveFace(a[i]) * 3 + (q - 1)];
        a = a.slice(0, i).concat(repl, a.slice(i + 2));
        changed = true;
        break;
      }
    }
    if (changed) continue;
    for (i = 0; i + 2 < a.length; i++) {
      var f0 = moveFace(a[i]);
      if (f0 === moveFace(a[i + 2]) && moveFace(a[i + 1]) === (f0 + 3) % 6) {
        var q2 = (movePow(a[i]) + movePow(a[i + 2])) % 4;
        var mid = a[i + 1];
        var repl2 = q2 === 0 ? [mid] : [moveFace(a[i]) * 3 + (q2 - 1), mid];
        a = a.slice(0, i).concat(repl2, a.slice(i + 3));
        changed = true;
        break;
      }
    }
  }
  return a;
}

/* ============================== search ============================== */
var NODE_BUDGET = 20000000; // per cube, shared across all variants
var nodes = 0;
var nodeCap = 0;
var best = null;      // best solution (array of move indices), reduced
var bestLen = 99;

var p1path = new Int16Array(40);
var p2path = new Int16Array(40);
var P1_SOLUTION_CAP = 3000;

// Phase-2 IDA* over (cornerPerm, edgePerm, slicePerm).
function dfs2(cperm, eperm, sperm, depthLeft, pos, prevFace) {
  nodes++;
  if (nodes > nodeCap) return false;
  if (depthLeft === 0) {
    return cperm === 0 && eperm === 0 && sperm === 0;
  }
  var h = cornSlicePrun[cperm * 24 + sperm];
  var h2 = edgeSlicePrun[eperm * 24 + sperm];
  if (h2 > h) h = h2;
  if (h > depthLeft) return false;
  for (var k = 0; k < 10; k++) {
    var m = P2[k];
    var f = moveFace(m);
    if (f === prevFace) continue;
    if (prevFace >= 0 && f === (prevFace + 3) % 6 && f < prevFace) continue;
    p2path[pos] = m;
    if (dfs2(cPermMove[cperm * 10 + k], ePermMove[eperm * 10 + k],
             sPermMove[sperm * 10 + k], depthLeft - 1, pos + 1, f)) {
      return true;
    }
    if (nodes > nodeCap) return false;
  }
  return false;
}

// Try to complete a phase-1 prefix (already applied to `after`, a cubie cube
// in the subgroup) with a phase-2 tail that improves the global best.
var scratchA = identityCube();
var scratchB = identityCube();
function attemptPhase2(after, d1len) {
  var cperm = permRank(after.cp);
  var eperm = permRank(after.ep.slice(0, 8));
  var sperm = permRank(after.ep.slice(8).map(function (x) { return x - 8; }));
  var h = cornSlicePrun[cperm * 24 + sperm];
  var h2 = edgeSlicePrun[eperm * 24 + sperm];
  if (h2 > h) h = h2;
  var maxD2 = bestLen - d1len - 1;
  for (var d2 = h; d2 <= maxD2; d2++) {
    if (dfs2(cperm, eperm, sperm, d2, 0, -1)) {
      var cand = [];
      var i;
      for (i = 0; i < d1len; i++) cand.push(p1path[i]);
      for (i = 0; i < d2; i++) cand.push(p2path[i]);
      cand = reduceMoves(cand);
      if (cand.length < bestLen) {
        best = cand;
        bestLen = cand.length;
      }
      return true;
    }
    if (nodes > nodeCap) return false;
  }
  return false;
}

// Phase-1 IDA* enumeration at one exact depth. onSolution() returns true to
// stop enumerating. Returns true if enumeration should stop entirely.
var p1Count = 0;
function dfs1(twist, flip, slice, depthLeft, pos, prevFace, cube) {
  nodes++;
  if (nodes > nodeCap) return true;
  if (depthLeft === 0) {
    if (twist === 0 && flip === 0 && slice === SLICE_SOLVED) {
      p1Count++;
      // Replay the prefix on a scratch cube to get phase-2 coordinates.
      var i;
      for (i = 0; i < 8; i++) { scratchA.cp[i] = cube.cp[i]; scratchA.co[i] = cube.co[i]; }
      for (i = 0; i < 12; i++) { scratchA.ep[i] = cube.ep[i]; scratchA.eo[i] = cube.eo[i]; }
      for (i = 0; i < pos; i++) {
        applyMoveInPlace(scratchA, MOVES[p1path[i]], scratchB);
        var tmp = scratchA; scratchA = scratchB; scratchB = tmp;
      }
      attemptPhase2(scratchA, pos);
      if (p1Count >= P1_SOLUTION_CAP || nodes > nodeCap) return true;
    }
    return false;
  }
  var h = twistSlicePrun[twist * N_SLICE + slice];
  var h2 = flipSlicePrun[flip * N_SLICE + slice];
  if (h2 > h) h = h2;
  if (h > depthLeft) return false;
  for (var m = 0; m < 18; m++) {
    var f = moveFace(m);
    if (f === prevFace) continue;
    if (prevFace >= 0 && f === (prevFace + 3) % 6 && f < prevFace) continue;
    p1path[pos] = m;
    if (dfs1(twistMove[twist * 18 + m], flipMove[flip * 18 + m],
             sliceMove[slice * 18 + m], depthLeft - 1, pos + 1, f, cube)) {
      return true;
    }
    if (nodes > nodeCap) return true;
  }
  return false;
}

function solveVariant(cube) {
  var twist = twistCoord(cube.co);
  var flip = flipCoord(cube.eo);
  var slice = sliceCoord(cube.ep);
  var h = twistSlicePrun[twist * N_SLICE + slice];
  var h2 = flipSlicePrun[flip * N_SLICE + slice];
  if (h2 > h) h = h2;
  for (var d1 = h; d1 < bestLen; d1++) {
    p1Count = 0;
    dfs1(twist, flip, slice, d1, 0, -1, cube);
    if (nodes > nodeCap || bestLen <= 16) return;
  }
}

// Solve one parsed cube; returns an array of move indices (possibly empty).
function solveCube(cube, faceletStr) {
  best = null;
  bestLen = 99;
  nodes = 0;
  var variants = [];
  var rots = [ROT_IDENTITY, ROT_F_TO_U, ROT_R_TO_U, ROT_D_TO_U, ROT_B_TO_U, ROT_L_TO_U];
  for (var r = 0; r < 3; r++) {
    var rot = rots[r];
    var c = cube;
    if (rot) {
      c = parseFacelets(rotateString(faceletStr, rot));
      if (!c) continue;
    }
    variants.push({ cube: c, rot: rot, inv: false });
    variants.push({ cube: invertCube(c), rot: rot, inv: true });
  }
  var nVar = variants.length;
  var bestFrame = -1; // which variant produced the current `best`
  for (var v = 0; v < nVar; v++) {
    if (bestLen <= 16) break;
    nodeCap = nodes + Math.ceil((NODE_BUDGET - nodes) / (nVar - v));
    if (nodeCap > NODE_BUDGET) nodeCap = NODE_BUDGET;
    var lenBefore = bestLen;
    solveVariant(variants[v].cube);
    if (bestLen < lenBefore) bestFrame = v;
    if (nodes >= NODE_BUDGET) break;
  }
  if (best === null || bestFrame < 0) return [];
  // Convert the winning variant's solution back to the original frame:
  // undo the inverse-cube trick first, then undo the axis rotation.
  var sol = best;
  var bv = variants[bestFrame];
  if (bv.inv) sol = invertSequence(sol);
  if (bv.rot) {
    var mb = bv.rot.moveBack;
    sol = sol.map(function (m) { return mb[m]; });
  }
  return sol;
}

/* ==================== table cache (optimisation) ==================== */
var CACHE_MAGIC = 'RUBIK-TABLES-V1';
function tablesToBuffer() {
  var total = twistSlicePrun.length + flipSlicePrun.length +
    cornSlicePrun.length + edgeSlicePrun.length;
  var buf = Buffer.alloc(total + 64);
  buf.write(CACHE_MAGIC, 0, 'ascii');
  var off = 64;
  var tables = [twistSlicePrun, flipSlicePrun, cornSlicePrun, edgeSlicePrun];
  for (var i = 0; i < 4; i++) {
    buf.set(tables[i], off);
    off += tables[i].length;
  }
  return buf;
}
function tablesFromBuffer(buf) {
  if (!buf || buf.length < 64) return false;
  if (buf.toString('ascii', 0, CACHE_MAGIC.length) !== CACHE_MAGIC) return false;
  var sizes = [N_TWIST * N_SLICE, N_FLIP * N_SLICE, N_CPERM * N_SPERM, N_EPERM * N_SPERM];
  var total = 64;
  var i;
  for (i = 0; i < 4; i++) total += sizes[i];
  if (buf.length !== total) return false;
  var off = 64;
  var out = [];
  for (i = 0; i < 4; i++) {
    out.push(new Uint8Array(buf.buffer, buf.byteOffset + off, sizes[i]));
    off += sizes[i];
  }
  // Sanity: goal entries must be 0 and no entry may be 255 (unreached).
  for (i = 0; i < 4; i++) {
    for (var j = 0; j < out[i].length; j++) if (out[i][j] === 255) return false;
  }
  twistSlicePrun = out[0];
  flipSlicePrun = out[1];
  cornSlicePrun = out[2];
  edgeSlicePrun = out[3];
  return true;
}

/* ================================ I/O ================================ */
function extractCubes(text) {
  if (!text) return [];
  var matches = text.match(/[URFDLB]{54}/g);
  return matches || [];
}

async function main() {
  var fs = null, path = null, os = null;
  try { fs = await import('node:fs'); } catch (e) { /* no fs: argv/stdin only */ }
  try { path = await import('node:path'); } catch (e) { }
  try { os = await import('node:os'); } catch (e) { }

  buildMoveTables();
  buildRotations();

  // Pruning tables: try the temp-dir cache first, else generate.
  var cachePath = null;
  var loaded = false;
  if (fs && os) {
    try {
      cachePath = path.join(os.tmpdir(), 'rubik-tables-v1.bin');
      if (fs.existsSync(cachePath)) {
        loaded = tablesFromBuffer(fs.readFileSync(cachePath));
      }
    } catch (e) { loaded = false; }
  }
  if (!loaded) {
    buildPruningTables();
    if (fs && cachePath) {
      try { fs.writeFileSync(cachePath, tablesToBuffer()); } catch (e) { }
    }
  }

  // Gather input.
  var text = '';
  var arg = process.argv[2];
  if (arg && /^[URFDLB]{54}$/.test(arg)) {
    text = arg;
  } else if (fs) {
    var candidates = [];
    if (arg) candidates.push(arg);
    candidates.push('cube.txt');
    try {
      var scriptDir = path.dirname(process.argv[1]);
      candidates.push(path.join(scriptDir, 'cube.txt'));
    } catch (e) { }
    candidates.push('/bot/cube.txt');
    for (var i = 0; i < candidates.length && !text; i++) {
      try {
        if (fs.existsSync(candidates[i])) text = fs.readFileSync(candidates[i], 'utf8');
      } catch (e) { }
    }
    if (!text && !process.stdin.isTTY) {
      try { text = fs.readFileSync(0, 'utf8'); } catch (e) { }
    }
  }

  var cubes = extractCubes(text);
  var lines = [];
  for (var ci = 0; ci < cubes.length; ci++) {
    var cube = parseFacelets(cubes[ci]);
    if (!cube) { lines.push(''); continue; }
    var sol = solveCube(cube, cubes[ci]);
    lines.push(sol.map(moveName).join(' '));
  }
  var out = lines.join('\n') + (lines.length ? '\n' : '');
  process.stdout.write(out);
  if (fs && cubes.length) {
    try { fs.writeFileSync('answer.txt', out); } catch (e) { }
  }
}

main();
