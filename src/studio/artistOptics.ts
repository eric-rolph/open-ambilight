import { goboWheels } from './goboSlots';
import type { Cue, Show } from './model';
import { orchestrateOptics, type OpticalIntent } from './productionOptics';
import { fieldKept } from './programFields';
import { instruction, type Instruction } from './tracking';

const lanes = ['gobo', ...goboWheels] as const;
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function reservations(c: Cue) {
  return c.layers
    .filter((l) => l.enabled && (fieldKept(l, 'gobo') || l.links?.beam))
    .map((l) => l.mask ?? l.target);
}

// A changed motor, address, position or reservation can change which fixtures
// get a move even when both drawings use exactly the same fixture IDs.
function compatible(a: Show, b: Show) {
  return (
    a.duration === b.duration &&
    a.bpm === b.bpm &&
    a.beatOffset === b.beatOffset &&
    a.beatSha256 === b.beatSha256 &&
    a.cues.length === b.cues.length &&
    same(a.timecode, b.timecode) &&
    same(a.desk, b.desk) &&
    same(a.executors, b.executors) &&
    a.fixtures.length === b.fixtures.length &&
    a.fixtures.every((f, i) => same(f, b.fixtures[i])) &&
    a.cues.every((c, i) => {
      const d = b.cues[i];
      return (
        c.id === d.id &&
        c.time === d.time &&
        c.fade === d.fade &&
        c.phraseFamily === d.phraseFamily &&
        same(c.trigger, d.trigger) &&
        same(c.transition, d.transition) &&
        same(c.recipes, d.recipes) &&
        same(c.marks, d.marks) &&
        same(reservations(c), reservations(d)) &&
        !!c.arc?.locked === !!d.arc?.locked
      );
    })
  );
}

function sameMove(a?: Instruction, b?: Instruction) {
  return (
    a === b ||
    (a?.kind === b?.kind && a?.owner === b?.owner && a?.value === b?.value && a?.protected === b?.protected)
  );
}

// An unmatched wheel can bleed into later cues. It stops invalidating later
// examples only at a shared, explicit boundary on the same fixture and lane.
function exactSpans(expected: Show, actual: Show) {
  const stale = new Set<string>();
  return expected.cues.map((a, i) => {
    const b = actual.cues[i];
    if (!stale.size && a.tracking === b.tracking) return true;
    const startedClean = !stale.size;
    const ids = new Set([...Object.keys(a.tracking ?? {}), ...Object.keys(b.tracking ?? {})]);
    for (const id of ids)
      for (const key of lanes) {
        const x = instruction(a, id, key),
          y = instruction(b, id, key);
        if (!x && !y) continue;
        const lane = key + ':' + id;
        if (sameMove(x, y)) stale.delete(lane);
        else stale.add(lane);
      }
    return startedClean && !stale.size;
  });
}

// A new move is only a hypothesis. Never save the detent, speed or fixture
// selection as a preference; the target production will determine those.
function candidate(a: Cue, b: Cue): OpticalIntent {
  if (a.tracking === b.tracking || a.arc?.level === 0 || b.arc?.level === 0) return 'inherit';
  for (const [id, row] of Object.entries(b.tracking ?? {}))
    for (const key of goboWheels) {
      const m = row[key];
      if (
        instruction(a, id, key) ||
        m?.kind !== 'move' ||
        m.owner !== 'assistant' ||
        m.protected ||
        typeof m.value !== 'string'
      )
        continue;
      if (m.value.endsWith(':0')) return 'clear';
      return key === 'prism2' ? 'fan' : key === 'prism1' ? 'halo' : 'texture';
    }
  return 'inherit';
}

/** Compare against the whole generated move and restore, including both
 * neighbours of a selected cue. Adjacent requests can share a boundary,
 * so replay each connected run as a unit even when only one cue was selected. */
export function captureArtistOptics(before: Show, after: Show, ids: readonly number[]) {
  const found = new Map<number, OpticalIntent>();
  const selected = new Set(ids);
  const intents = before.cues.map((c, i) => (after.cues[i] ? candidate(c, after.cues[i]) : 'inherit'));
  if (!intents.some((intent, i) => intent !== 'inherit' && selected.has(i)) || !compatible(before, after))
    return found;

  // The artist can change the beam spread, motion or motif in the same
  // transaction. Compile against those final values and the original tracking.
  const cues = before.cues.map((c, i) => ({ ...c, arc: after.cues[i].arc }));
  const { show, rows } = orchestrateOptics({ ...before, cues }, intents);
  const clean = exactSpans(show, after);
  for (let i = 0; i < intents.length;) {
    if (intents[i] === 'inherit') {
      i++;
      continue;
    }
    const start = i;
    let exact = true;
    while (i < intents.length && intents[i] !== 'inherit') {
      if (!rows[i].applied || !clean[i]) exact = false;
      i++;
    }
    if (exact && (i === cues.length || clean[i]))
      for (let j = start; j < i; j++) if (selected.has(j)) found.set(j, intents[j]);
  }
  return found;
}

function addedRestore(before: Cue | undefined, after: Cue | undefined) {
  return Object.entries(after?.tracking ?? {}).some(([id, row]) =>
    goboWheels.some((key) => row[key]?.kind === 'restore' && !instruction(before, id, key)),
  );
}

/** Recompute wheel positions on the destination rig, once for the entire
 * selection. Refuse the batch if even one request has no eligible heads. */
export function applyArtistOptics(show: Show, requested: ReadonlyMap<number, OpticalIntent>) {
  const intents: OpticalIntent[] = show.cues.map(() => 'inherit');
  for (const [i, intent] of requested) {
    const cue = show.cues[i];
    if (!Number.isInteger(i) || !cue) throw Error('Choose a cue in the current show.');
    if (cue.arc?.locked || cue.arc?.level === 0)
      throw Error('Keep locked cues and blackouts. Check cue ' + (i + 1) + '.');
    if (intent === 'inherit') throw Error('Choose a named optical intent for cue ' + (i + 1) + '.');
    intents[i] = intent;
  }
  const { show: next, rows } = orchestrateOptics(show, intents);
  const reviews = intents.flatMap((intent, i) => {
    if (intent === 'inherit') return [];
    const cue = i + 1;
    if (!rows[i].applied)
      throw Error('Cue ' + cue + ' has no eligible fixtures for ' + intent + '. ' + rows[i].detail);
    const restore = addedRestore(show.cues[i + 1], next.cues[i + 1]);
    return [{ cue, intent, ...rows[i], ...(restore && { restore: cue + 1 }) }];
  });
  return { show: next, reviews };
}
