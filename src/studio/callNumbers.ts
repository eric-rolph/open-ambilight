import type { Cue } from './model';

// A cue's public call number is a label. Array order remains authoritative
// for tracking, automatic advances, timecode and ordinal script selectors.
export const callNumber = (cue: Cue, index: number) => cue.callNumber ?? index + 1;
export const callLabel = (cue: Cue, index: number) => String(callNumber(cue, index)).padStart(2, '0');

function checkNumber(n: number) {
  if (!Number.isFinite(n) || n < 0.001 || n > 99999.999 || Math.round(n * 1000) / 1000 !== n)
    throw Error('Use a cue number from 0.001 to 99999.999 with up to three decimals.');
}
export function validateCallNumbers(cues: readonly Cue[]) {
  const used = new Set<number>();
  for (const [i, c] of cues.entries()) {
    if (!c || c.callNumber === null) throw Error('Invalid cue number.');
    const n = callNumber(c, i);
    checkNumber(n);
    if (used.has(n)) throw Error('Cue number ' + n + ' is already in use.');
    used.add(n);
  }
}
export function callIndex(cues: readonly Cue[], n: number) {
  checkNumber(n);
  const idx = cues.findIndex((c, i) => callNumber(c, i) === n);
  if (idx < 0) throw Error('Cue ' + n + ' is not in this stack.');
  return idx;
}
export function setCallNumber(cues: readonly Cue[], i: number, n: number) {
  checkNumber(n);
  if (callNumber(cues[i], i) === n) return;
  if (cues.some((c, j) => j !== i && callNumber(c, j) === n))
    throw Error('Cue number ' + n + ' is already in use.');
  cues[i].callNumber = n;
}

/** Keep call numbers attached to cue IDs through insert, delete and reorder.
 * Unnumbered shows retain the familiar automatic numbering by row. */
export function reconcileCalls(before: readonly Cue[], after: Cue[]) {
  if (!before.some((c) => c.callNumber !== undefined)) return after;
  const byId = new Map(before.map((c, i) => [c.id, callNumber(c, i)]));
  const calls = after.map((c) => byId.get(c.id));
  const used = new Set(calls.filter((n): n is number => n !== undefined));
  let free = 1;
  // Divide each gap in one pass, even when a bar grid inserts hundreds of cues.
  for (let i = 0; i < calls.length;) {
    if (calls[i] !== undefined) {
      i++;
      continue;
    }
    const start = i;
    while (i < calls.length && calls[i] === undefined) i++;
    const left = Math.round((calls[start - 1] ?? 0) * 1000);
    const span = calls[i] === undefined ? 1000 * (i - start + 1) : Math.round(calls[i]! * 1000) - left;
    for (let j = start; j < i; j++) {
      let n = (left + Math.round((span * (j - start + 1)) / (i - start + 1))) / 1000;
      // Reordered calls, a full decimal gap or a very large final number
      // can require a spare whole number elsewhere in the list.
      if (span <= i - start || n > 99999.999 || used.has(n)) {
        while (used.has(free)) free++;
        n = free++;
      }
      calls[j] = n;
      used.add(n);
    }
  }
  return after.map((c, i) => {
    const n = calls[i]!;
    if (callNumber(c, i) === n) return c;
    return { ...c, callNumber: n };
  });
}
