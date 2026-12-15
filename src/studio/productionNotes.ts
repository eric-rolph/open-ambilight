import type { Proposal, Compiled, Policies } from './productionScore';
import type { StoryBeat } from './productionStory';
import type { Show } from './model';

export type Note = { index: number; reason: string; fix?: 'thin' | 'dim'; level?: number };

// Artistic notes about the compiled stack. Compare entrance levels against
// the preceding *effective* cue and avoid stacking proposed accents over
// operator-authored clips. Never remove an existing clip or brighten a cue.
export function productionNotes(
  original: Show,
  compiled: Compiled,
  rows: Proposal[],
  beats: StoryBeat[],
  editable: number[],
  policy: Policies,
) {
  const writable = new Set(editable.filter((i) => rows[i].use && !original.cues[i].arc?.locked));
  const notes: Note[] = [];
  const beat = 60 / original.bpm;
  const used = (original.effects ?? [])
    .filter((c) => c.enabled)
    .map((c) => ({ start: c.start, end: c.start + c.duration }));
  const queue = rows.flatMap((r, i) => (compiled.decisions[i].effect ? [i] : []));
  const priority = (i: number) =>
    !writable.has(i) ? 1000 : beats[i].role === 'impact' ? 200 + beats[i].target : beats[i].target;
  queue.sort((a, b) => priority(b) - priority(a) || a - b);
  // Pace model flourishes against the duration of the song. Reserve first
  // choice for stronger entrances, then quieter accents if budget remains.
  const budget = Math.max(1, Math.ceil(original.duration / (48 * beat)));
  let count = 0;
  for (const i of queue) {
    const r = rows[i],
      role = beats[i].role;
    const span = {
      start: r.peak,
      end: Math.min(
        original.cues[i + 1]?.time ?? original.duration,
        r.peak + beat * (r.effect === 'fog' ? 8 : 4),
      ),
    };
    const crowded = used.some(
      (c) => Math.abs(span.start - c.start) < 8 * beat || (span.start < c.end && c.start < span.end),
    );
    const reason =
      role === 'withhold'
        ? 'New FX on a pullback'
        : crowded
          ? 'FX overlap or less than eight beats apart'
          : r.effect === 'confetti' && role !== 'impact'
            ? 'Confetti outside an impact'
            : count >= budget && writable.has(i)
              ? 'More than one proposed accent per 48 beats on average'
              : '';
    if (reason) notes.push({ index: i, reason, fix: writable.has(i) && policy.effects ? 'thin' : undefined });
    if (!reason || !writable.has(i)) {
      count++;
      used.push(span);
    }
  }
  for (const [i, row] of compiled.decisions.entries()) {
    if (row.optics && !row.optics.applied && row.optics.unavailable + row.optics.kept)
      notes.push({ index: i, reason: row.optics.detail });
    if (!i || beats[i].role !== 'impact' || beats[i - 1].role !== 'withhold' || !policy.lighting) continue;
    const a = compiled.show.cues[i - 1].arc?.level ?? 100;
    const b = compiled.show.cues[i].arc?.level ?? 100;
    if (b - a >= 20) continue;
    const next = Math.max(0, b - 24, a - 20);
    notes.push({
      index: i - 1,
      reason: 'Only ' + (b - a) + ' level points into cue ' + (i + 1),
      ...(writable.has(i - 1) && next < a ? { fix: 'dim' as const, level: next } : {}),
    });
  }
  return notes.sort((a, b) => a.index - b.index);
}
export function refineDirection(rows: Proposal[], notes: Note[]) {
  const next = rows.slice();
  for (const n of notes) {
    if (!n.fix) continue;
    const row = next[n.index],
      reason =
        n.fix === 'dim'
          ? 'Lowered the lead-in to separate the next entrance.'
          : 'Left this moment clear of extra FX.';
    next[n.index] = {
      ...row,
      reason,
      origin: 'Refined',
      ...(n.fix === 'thin' ? { effect: undefined } : { light: { ...row.light, level: n.level!, reason } }),
    };
  }
  return next;
}
