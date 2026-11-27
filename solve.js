// Faster drop-in for makefun-diff 1.0.0 (written from scratch, from the rule stated in
// the house baseline's header — not a copy of its code).
//
// Same contract: run({old, new}) returns makefun-diff 1.0.0's patch string, exactly.
// Same line rule: cut after every "\n" (a "\r" is part of its line); a last line with
// no "\n" is a line too; two lines are equal only when identical code units, newline
// (or its absence) included. Same edit script: common prefix, then common suffix,
// then Myers's greedy search with the deletion tie-break, no edge pruning, snake
// after every step. Same patch format: makefun-diff/1 header, hunks with up to 3
// kept lines of context, runs at most 6 kept lines apart sharing a hunk, "%" after
// a line written with an added newline.
//
// Speed comes from three changes versus the reference:
//  1. Lines are interned to small integer ids once, so every comparison in the
//     search is an integer comparison instead of a string comparison.
//  2. The search keeps only one integer per (d, k) cell — the furthest x reached —
//     in a flat Int32Array per d, instead of allocating a linked-list path object
//     per cell. The script is rebuilt afterwards by backtracking through the
//     stored V arrays, applying the exact same candidate rule (deletion wins
//     ties, a move past either text's end is no candidate).
//  3. Output is built in one array and joined once.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Split a text into lines, each carrying its "\n" except a last line without one. */
function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last + (parts[last] !== '' ? 1 : 0));
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') lines[last] = parts[last];
  return lines;
}

/** Intern an array of line strings to integer ids, sharing one table. */
function intern(lines, table) {
  const ids = new Int32Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i];
    let id = table.get(s);
    if (id === undefined) {
      id = table.size;
      table.set(s, id);
    }
    ids[i] = id;
  }
  return ids;
}

/**
 * The edit runs of the middle (already prefix/suffix-trimmed) id arrays.
 * Returns [{kind, count}] in order, kinds KEEP/DELETE/INSERT.
 * Exactly the baseline's greedy search, replayed from stored V arrays.
 */
function editRuns(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) return [{ kind: INSERT, count: m }];
  if (m === 0) return [{ kind: DELETE, count: n }];

  // Vs[d] is an Int32Array of length 2d+1, index k+d, holding (furthest x)+1,
  // 0 when no path reaches that diagonal at that d.
  const Vs = [];
  let foundD = -1;
  let foundK = 0;

  outer: for (let d = 0; ; d++) {
    const V = new Int32Array(2 * d + 1);
    if (d === 0) {
      let x = 0;
      while (x < n && x < m && a[x] === b[x]) x++;
      V[0] = x + 1;
      Vs.push(V);
      if (x >= n && x >= m) {
        foundD = 0;
        foundK = 0;
        break outer;
      }
      continue;
    }
    const prev = Vs[d - 1];
    // One step on diagonal k: furthest x after the edit, then the snake.
    // Edge diagonals have a single candidate; interior diagonals have both,
    // and their prev indices are always in range, so no bounds checks there.
    // k = -d: insertion only, from prev index 0.
    {
      const add = prev[0] - 1;
      let x = -1;
      if (add >= 0 && add + d - 1 < m) {
        x = add;
        let y = x + d;
        while (x < n && y < m && a[x] === b[y]) {
          x++;
          y++;
        }
        V[0] = x + 1;
        if (x >= n && y >= m) {
          foundD = d;
          foundK = -d;
          Vs.push(V);
          break outer;
        }
      }
    }
    // Interior diagonals k = -d+2 .. d-2: prev indices ri = k+d-2, ai = k+d.
    let ri = 0;
    let ai = 2;
    let vi = 2;
    for (let k = -d + 2; k <= d - 2; k += 2, ri += 2, ai += 2, vi += 2) {
      const rem = prev[ri] - 1;
      const add = prev[ai] - 1;
      const canRemove = rem >= 0 && rem < n;
      const canAdd = add >= 0 && add - (k + 1) < m;
      if (!canRemove && !canAdd) continue;
      // Deletion wins ties: rem+1 >= add  <=>  furthest x after the step.
      let x = canRemove && (!canAdd || rem + 1 >= add) ? rem + 1 : add;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      V[vi] = x + 1;
      if (x >= n && y >= m) {
        foundD = d;
        foundK = k;
        Vs.push(V);
        break outer;
      }
    }
    // k = d: deletion only, from prev index 2d-2.
    if (foundD < 0) {
      const rem = prev[2 * d - 2] - 1;
      if (rem >= 0 && rem < n) {
        let x = rem + 1;
        let y = x - d;
        while (x < n && y < m && a[x] === b[y]) {
          x++;
          y++;
        }
        V[2 * d] = x + 1;
        if (x >= n && y >= m) {
          foundD = d;
          foundK = d;
          Vs.push(V);
          break outer;
        }
      }
    }
    Vs.push(V);
  }

  // Backtrack from (foundD, foundK), rebuilding the runs in reverse.
  const rev = [];
  let d = foundD;
  let k = foundK;
  let x = Vs[d][k + d] - 1;
  const push = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  while (d > 0) {
    const prev = Vs[d - 1];
    const ri = k - 1 + (d - 1);
    const ai = k + 1 + (d - 1);
    const rem = ri >= 0 && ri < prev.length ? prev[ri] - 1 : -1;
    const add = ai >= 0 && ai < prev.length ? prev[ai] - 1 : -1;
    const canRemove = rem >= 0 && rem < n;
    const canAdd = add >= 0 && add - (k + 1) < m;
    const byDeletion = canRemove && (!canAdd || rem + 1 >= add);
    const xStep = byDeletion ? rem + 1 : add;
    push(KEEP, x - xStep); // the snake after this step
    push(byDeletion ? DELETE : INSERT, 1);
    if (byDeletion) {
      k = k - 1;
      x = rem;
    } else {
      k = k + 1;
      x = add;
    }
    d--;
  }
  push(KEEP, x); // the d=0 snake
  rev.reverse();
  return rev;
}

/** A line as the patch writes it: op, the line, a newline, "%" alone when it had none. */
function written(op, line, out) {
  if (line.charCodeAt(line.length - 1) === 10) out.push(op + line);
  else {
    out.push(op + line + '\n%\n');
  }
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // Intern both texts through one table so equal lines share one id.
  const table = new Map();
  const ai = intern(a, table);
  const bi = intern(b, table);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && ai[prefix] === bi[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ai[n - 1 - suffix] === bi[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const mid = editRuns(
    ai.subarray(prefix, n - suffix),
    bi.subarray(prefix, m - suffix),
  );
  for (const r of mid) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  if (suffix > 0) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === KEEP) last.count += suffix;
    else runs.push({ kind: KEEP, count: suffix });
  }

  // The change runs: each a stretch of deletions and insertions between two kept
  // lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const CONTEXT = 3;
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) written('=', a[at], out);
      for (let i = 0; i < c.dels; i++) written('-', a[c.o + i], out);
      for (let i = 0; i < c.ins; i++) written('+', b[c.p + i], out);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) written('=', a[at], out);
  }
  return out.join('');
}
