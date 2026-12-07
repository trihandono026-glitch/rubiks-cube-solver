# Build & test transcript — Rubik's Cube Solver entry

Bounty: "Build the best Rubik's Cube solver" (make.fun,
rubiks-cube-solver-01-run-20261206) — $150, 50 paid places, deadline
Tue 2026-12-08 07:00 WIB. Reward requires a score strictly above the
house baseline "two-phase 1.0.0". Rules honoured: Node runs
`node /bot/main.ts`, JS/TS only, nothing installed, ≤ 60 s per 10-cube
set, repo ≤ 1 MiB, deterministic output (two executions, same bytes).
This package was prepared and tested locally only — nothing submitted,
no starter kit downloaded or run.

## Why not the easy options (from the 2026-12-07 pre-test)

- **cubejs 1.3.2**: correct and fast, but solutions average ~21 moves on
  16–18-move scrambles (~6 over par) — the same class as a plain
  two-phase baseline, so no reason to expect beating it strictly.
- **npm min2phase 0.0.1**: an empty project template, not a solver.

## What was built

`main.ts` (~27 KB, zero dependencies): a from-scratch two-phase
(Kociemba) solver —

- cubie model + Kociemba facelet parser (U,R,F,D,L,B order);
- coordinate move tables (twist 2187, flip 2048, UDSlice 495,
  corner/edge permutations 40320, slice permutation 24);
- BFS pruning tables generated at startup in ~0.6 s:
  (twist×slice) and (flip×slice) for phase 1, (corner×slicePerm) and
  (edge×slicePerm) for phase 2 — all fully reached, max distances
  9 / 9 / 14 / 12. Tables are optionally cached in the OS temp dir
  between runs; regeneration is deterministic and always equivalent;
- IDA* phase 1 enumerating up to 3,000 prefixes per depth, each
  completed by a bounded IDA* phase 2;
- 12 search variants per cube (6 whole-cube rotations × {cube,
  inverse}) under a shared budget of 20,000,000 search nodes —
  a node budget, not a clock, so output is byte-for-byte reproducible;
- a solution reducer (same-face merges + opposite-face commutation
  cancellations, including across the phase-1/phase-2 boundary).

## Bugs found by testing and fixed before delivery

The verifier is an independent geometric sticker simulator (facelets as
3D coordinates rotated per move; shares no tables with the solver).
Cross-checking every move table against it caught:

1. `epR` had BR/BL swapped at the DR/BL slots.
2. `EDGE_FACELET`: DF/DB D-face indices swapped, and FL pointed at the
   L-centre sticker instead of L6.
3. `epB` edge cycle ran the wrong way (corners were correct).
4. `permUnrank` read factorial digits in reverse order, corrupting the
   phase-2 move tables for all non-identity states (phase-2 pruning
   tables came out 99.998% unreached — the tell-tale symptom).
5. `solveCube` re-applied each variant's frame mapping to the incumbent
   solution even when that variant had not improved it, corrupting
   otherwise-valid answers.

After the fixes: all 6 basic moves match geometry exactly; 300 random
cubes × 18 moves show zero coordinate-transition mismatches; 50 random
scrambles round-trip through parse → inverse sequence → identity.

## Final test results (Node v24.22.1, this machine)

Battery A — 30 scrambles of 16–18 moves (seed 20261207), batches of 10,
first batch cold (table generation included):

- **30/30 solutions verified** to solve their cube (geometric simulator).
- Lengths: mean **18.23**, median 19, min 12, max 20.
  (cubejs reference on the same scramble class: mean ~21, range 18–22.)
- Worst 10-cube batch: **8.33 s** (limit 60 s).
- Two repeated runs: byte-identical output.

Battery B — 100 scrambles, fresh seed (777001):

- **100/100 verified.** Mean **18.17**, median 19, max 21.
- Worst 10-cube batch: **8.88 s**; total 77.4 s for all 100.

Edge cases, all passing:

- Solved cube in → empty line out.
- Input via stdin, via argv facelet string, via `cube.txt` in cwd, and
  via `cube.txt` next to `main.ts` when cwd has none.
- A 25-move scramble (beyond the brief's 16–18 range) solved in 18 moves.
- `answer.txt` mirrors stdout.

Package size: `main.ts` 27,010 B + `LICENSE` + `README.md` +
`transcript.md` ≈ **31 KB total**, far under the 1 MiB repo limit.

## Honest assessment

The solver averages ≈ 18.2 moves vs ≈ 21 for a plain two-phase
implementation (cubejs measurement), i.e. roughly **2.8 moves per cube
better**, with a worst observed case of 21. Against the house
"two-phase 1.0.0" baseline — a reference two-phase program, most
plausibly returning first-found solutions in the ~20–22 range — this
entry should score strictly above it on a 10-cube set with a wide
margin. It is not an optimal solver (God's-number class tools would
find ~17–18 on random-state cubes); the remaining gap to par (14–16)
is the price of the two-phase structure, partly recovered by the
multi-variant search.
