# Rubik's Cube Solver

[![Rubik's Cube Solver on make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
![Live rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/trihandono026-glitch/rubiks-cube-solver/rank.svg)
![Live reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/trihandono026-glitch/rubiks-cube-solver/reward.svg)

A fast, self-contained 3x3x3 Rubik's Cube solver in a single file
(`main.ts`, plain JavaScript, no dependencies). Node runs it directly:

```
node main.ts
```

## Input / output

- **Input:** `cube.txt` in the working directory (fallbacks: next to
`main.ts`, `/bot/cube.txt`, an argv path or literal, or stdin) containing
one or more 54-letter facelet strings in Kociemba's order
(faces U, R, F, D, L, B; letters `U R F D L B`).
- **Output:** one line per cube on stdout — a solution in the half-turn
metric (tokens such as `U`, `U2`, `U'`, `R`, `F2`), as short as the
solver can make it. The same text is also written to `answer.txt`.

## How it works

Classic two-phase algorithm (Kociemba): phase 1 brings the cube into the
subgroup `<U, D, R2, F2, L2, B2>`, phase 2 solves inside it, both driven
by IDA* over coordinate representations (twist/flip/UDSlice for phase 1;
corner/edge/slice permutations for phase 2) with exact-distance pruning
tables generated deterministically at startup.

On top of the plain algorithm, the search follows the min2phase playbook:

- **12 attack variants per cube** — 6 choices of which face is "up"
(whole-cube rotations) × {the cube, its inverse} — keeping the shortest
solution found anywhere.
- **Many phase-1 prefixes per depth** are enumerated and each is completed
with an optimal-bounded phase-2 search.
- A **reducer** merges adjacent same-face moves and cancels pairs across
commuting opposite faces (including across the phase boundary).
- The search runs on a fixed **node budget**, never on wall-clock time, so
two executions always produce byte-identical output.

## Measured performance (local, Node 24, this repo's test harness)

- 130 random 16–18-move scrambles: **130/130 solutions verified** by an
independent geometric sticker simulator.
- Solution length: **mean ≈ 18.2 moves**, median 19, max 21
(plain two-phase/cubejs reference: mean ≈ 21 on the same scramble type;
par is 14–16).
- Worst 10-cube batch: **≈ 9 s** of the 60 s budget, including the
one-time ~0.6 s pruning-table generation.
- Deterministic: repeated runs are byte-identical.

See `transcript.md` for the build and test record.

<!-- Competition badges are added at submission time. -->
