import type { Cue, Show } from './model';

/** Count the project once, then check the size of each incoming cue before
 * copying it. Never materialize a full patch × full song expansion to check
 * whether the resulting file will fit the project reader. */
export function timingBudget(show: Show, ids: Iterable<number>) {
  const selected = new Set(ids);
  const encoder = new TextEncoder();
  const bytes = (value: unknown) => {
    const json = JSON.stringify(value);
    // Patch data and timing windows are commonly ASCII. Avoid allocating a
    // second byte buffer for them while accounting for UTF-8 names exactly.
    return /[^\u0000-\u007f]/.test(json) ? encoder.encode(json).length : json.length;
  };
  let remaining = 16 * 1024 * 1024 - bytes({ ...show, cues: [] }) - Math.max(0, show.cues.length - 1);
  const account = (cue: Cue) => {
    remaining -= bytes(cue);
    if (remaining < 0)
      throw Error('This timing edit would exceed the 16 MiB show limit. Select fewer cues or fixtures.');
  };
  show.cues.forEach((cue, i) => {
    if (!selected.has(i)) account(cue);
  });
  return account;
}
