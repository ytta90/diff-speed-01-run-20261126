# diff-speed-01-run-20261126 — faster drop-in for makefun-diff 1.0.0

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/ytta90/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/ytta90/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A from-scratch, dependency-free ES module (`solve.js`) whose `run({old, new})`
returns exactly makefun-diff 1.0.0's patch string for every input, plus `main.ts`,
the program the harness runs (`node /bot/main.ts`).

## How it is faster

1. Lines are interned to small integer ids once, so every comparison inside the
   search is an integer comparison instead of a string comparison.
2. The Myers greedy search keeps only one integer per (d, k) cell — the furthest
   x reached — in a flat `Int32Array` per d, instead of allocating a linked-list
   path object per cell. The edit script is rebuilt afterwards by backtracking
   through the stored V arrays, applying the exact same candidate rule
   (deletion wins ties, a move past either text's end is no candidate).
3. Output is built in one array and joined once.

The result is byte-identical to makefun-diff 1.0.0: same line splitting (cut
after every `\n`, `\r` stays part of its line), same prefix/suffix trim, same
Myers greedy search with the deletion tie-break and no edge pruning, same
patch format (header, hunks with up to 3 kept lines of context, runs at most
6 kept lines apart sharing a hunk, `%` after a line written with an added
newline).

## Local verification

- Practice set (4 cases): all match `practice/reference/expected.json`
  byte-exact, and byte-identical to the house baseline's answers.
- 40 hand-written edge cases (empty texts, identical texts, no trailing
  newline on either side, CRLF, `\r` inside lines, swaps, moved blocks,
  grown/shrunk repeated runs, unicode, invalid inputs): all match the
  baseline byte-exact, including identical error behaviour.
- 48 generated cases from the kit's own generator with 12 fresh random
  seeds: all match the oracle byte-exact.

## Speed (CPU time per case, this machine, 5 runs each)

| case | this entry | house baseline | speedup |
| ---- | ---------- | -------------- | ------- |
| g-0001 | ~169 ms | ~359 ms | ~2.1x |
| g-0002 | ~147 ms | ~358 ms | ~2.4x |
| g-0003 | ~123 ms | ~328 ms | ~2.7x |
| g-0004 | ~119 ms | ~373 ms | ~3.1x |

Whole program (4 practice cases, incl. startup and I/O): ~1.0 s vs ~2.4 s
for the house baseline.
