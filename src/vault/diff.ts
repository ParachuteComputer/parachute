// Lightweight LCS line diff (zero external dependencies) for Conflict Compare (§3.5).
// Compares `theirs` (current vault version) against `mine` (offline edit copy) line by line,
// folding long unchanged stretches while keeping `context` unchanged lines around each change.

export type DiffLine = { kind: "same" | "del" | "ins" | "gap"; text: string };

/** Split text into lines (empty string -> [] so adding text to an empty note shows pure insertions). */
const linesOf = (s: string): string[] => (s === "" ? [] : s.split("\n"));

/** Longest common subsequence line diff between `theirs` and `mine`.
 *  Returns `null` only if the differing region is huge (> 2,000,000 DP cells) so callers can fall back cleanly. */
export function diffLines(theirs: string, mine: string, context = 2): DiffLine[] | null {
  if (theirs === mine) {
    const x = linesOf(theirs);
    return x.map((text) => ({ kind: "same", text }));
  }
  const x = linesOf(theirs);
  const y = linesOf(mine);
  let lo = 0;
  while (lo < x.length && lo < y.length && x[lo] === y[lo]) lo++;
  let hx = x.length;
  let hy = y.length;
  while (hx > lo && hy > lo && x[hx - 1] === y[hy - 1]) { hx--; hy--; }
  const xs = x.slice(lo, hx);
  const ys = y.slice(lo, hy);
  const n = xs.length;
  const m = ys.length;
  if (n * m > 2_000_000) return null;

  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      L[i][j] = xs[i] === ys[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
  }
  const mid: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && xs[i] === ys[j]) {
      mid.push({ kind: "same", text: xs[i] });
      i++;
      j++;
    } else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) {
      mid.push({ kind: "del", text: xs[i] });
      i++;
    } else {
      mid.push({ kind: "ins", text: ys[j] });
      j++;
    }
  }
  const all: DiffLine[] = [
    ...x.slice(0, lo).map((text): DiffLine => ({ kind: "same", text })),
    ...mid,
    ...x.slice(hx).map((text): DiffLine => ({ kind: "same", text })),
  ];
  if (context < 0) return all;

  const near = (k: number) => {
    const start = Math.max(0, k - context);
    const end = Math.min(all.length, k + context + 1);
    for (let idx = start; idx < end; idx++) if (all[idx].kind !== "same") return true;
    return false;
  };
  const out: DiffLine[] = [];
  let folded = 0;
  for (let k = 0; k < all.length; k++) {
    const l = all[k];
    if (l.kind !== "same" || near(k)) {
      if (folded > 0) out.push({ kind: "gap", text: `${folded} ${folded === 1 ? "line" : "lines"} unchanged` });
      folded = 0;
      out.push(l);
    } else {
      folded++;
    }
  }
  if (folded > 0 && out.length > 0) {
    out.push({ kind: "gap", text: `${folded} ${folded === 1 ? "line" : "lines"} unchanged` });
  }
  return out;
}
