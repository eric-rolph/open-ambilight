import { festivalNightfall } from '../walls/rig';
import { type Cue, type Fixture, type Show, validateShow } from './model';
import { autoPatch, buildPatch } from './patch';
import { applyPersonality } from './personalities';
import { pixelDecoder } from './pixelDecoder';
import { touringModes } from './touring';
import { goboSlots, goboWheels, matchingDetent } from './goboSlots';
import { nightfallAtRedRocks, recordingHash } from './nightfallRecording';

// Keep the show order (including wall sampling) independent of cable order.
// Each physical bank starts on a clean universe. No segment crosses a port.
export const banks = [
  { key: 'truss', label: 'Overhead', start: 1, count: 96, modes: ['rivale-65', 'rivale-42'], estimate: 700 },
  {
    key: 'wings',
    label: 'Side towers',
    start: 97,
    count: 48,
    modes: ['vl3600-54', 'vl3600-49'],
    estimate: 1520,
  },
  { key: 'wash', label: 'Rock wash', start: 145, count: 24, modes: ['rogue-r2x-wash-15'], estimate: 346 },
  {
    key: 'floor',
    label: 'Floor beams',
    start: 169,
    count: 24,
    modes: ['lucius-68', 'lucius-43'],
    estimate: 1000,
  },
  {
    key: 'rails',
    label: 'Pixel rails',
    start: 321,
    count: 48,
    modes: ['x4-bar-20-89', 'x4-bar-20-88'],
    estimate: 450,
  },
  { key: 'wall', label: 'Wall tiles', start: 193, count: 128, modes: ['rgb64'], cells: 64 },
  { key: 'apron', label: 'Apron', start: 369, count: 32, modes: ['rgb8'], cells: 8 },
] as const;
export type Bank = (typeof banks)[number];
export type RigModes = Record<Bank['key'], string>;
export const modePreset = (compact = false): RigModes =>
  Object.fromEntries(banks.map((b) => [b.key, compact ? b.modes.at(-1)! : b.modes[0]])) as RigModes;

export function bankModes() {
  return new Map([
    ...touringModes().map((m) => [m.catalog!, m] as const),
    ['rgb64', pixelDecoder(64)] as const,
    ['rgb8', pixelDecoder(8)] as const,
  ]);
}
const id = (n: number) => 'night-amphitheatre-' + n;
export function isNightfallRig(s: Show) {
  if (s.fixtures.length !== 400) return false;
  // A music change does not replace the physical rig. Still distinguish
  // this recording's layout from the other generic 400-fixture studies.
  if (
    s.beatSha256 !== recordingHash &&
    !s.fixtures.some(
      (f) =>
        f.id === id(1) && f.personality?.catalog && banks[0].modes.some((k) => k === f.personality?.catalog),
    )
  )
    return false;
  const lookup = new Set(s.fixtures.map((f) => f.id));
  return s.fixtures.every((_, i) => lookup.has(id(i + 1)));
}
export function bankFixtures(s: Show, b: Bank) {
  const units = new Map(s.fixtures.map((f) => [f.id, f]));
  return Array.from({ length: b.count }, (_, i) => units.get(id(b.start + i))!);
}
export function currentModes(s: Show) {
  const m = modePreset();
  for (const b of banks) {
    const p = bankFixtures(s, b)[0].personality?.catalog;
    if (p && b.modes.some((key) => key === p)) m[b.key] = p;
  }
  return m;
}

// Substitution is only automatic between the two footprints of the SAME product.
// A custom optical setting, alternate personality or edited port layout requires
// the general Patch editor. Never silently overwrite an operator's slot choices.
export function configureNightfall(s: Show, choices: RigModes) {
  if (!isNightfallRig(s)) throw Error('Choose the 400-unit Nightfall rig.');
  const modes = bankModes(),
    result = new Map<string, Fixture>();
  let u = 1,
    changed = false;
  for (const bank of banks) {
    const key = choices[bank.key],
      p = modes.get(key);
    if (!p || !bank.modes.some((k) => k === key)) throw Error('Check the mode for ' + bank.label + '.');
    const fixtures = bankFixtures(s, bank).map((f) => {
      const old = f.personality;
      const kind =
        bank.key === 'wall'
          ? 'matrix'
          : bank.key === 'rails' || bank.key === 'apron'
            ? 'strip'
            : 'moving_head';
      if (
        f.kind !== kind ||
        (old && !bank.modes.some((k) => JSON.stringify(modes.get(k)) === JSON.stringify(old))) ||
        (!old &&
          (f.profile !== (kind === 'moving_head' ? 'head' : 'rgb') ||
            f.ledCount !== (bank.key === 'rails' ? 16 : p.cells)))
      )
        throw Error(
          f.name + ' has a different fixture or edited mapping. Use Patch studio to review it individually.',
        );
      if (old?.catalog === key || (old && 'cells' in bank)) return f;
      changed = true;
      const next = applyPersonality(f, p, f.enabled);
      if (!old && 'estimate' in bank) next.watts = bank.estimate;
      return next;
    });
    const assigned =
      'cells' in bank
        ? fixtures.map((f, i) => ({
            ...f,
            dmxUniverse: u + Math.floor((i * bank.cells) / 128),
            dmxChannel: 1 + 3 * ((i * bank.cells) % 128),
          }))
        : autoPatch(fixtures, u);
    for (const f of assigned) result.set(f.id, f);
    u = assigned.at(-1)!.dmxUniverse + 1;
  }
  // Preview and score edits alone must leave manually patched ports intact.
  const fixtures = changed ? s.fixtures.map((f) => result.get(f.id)!) : s.fixtures;
  const patch = buildPatch(fixtures);
  if (!patch.valid) throw Error(patch.errors[0]);
  if (!changed) return structuredClone(s);
  const next = structuredClone({ ...s, fixtures, equipmentPreview: true });
  // Preserve stationary wheel edits (including protected playback moves).
  // Require the same documented detent, label and byte in both footprints.
  const before = new Map(s.fixtures.map((f) => [f.id, f]));
  for (const cue of [...next.cues, ...(next.executors ?? []).flatMap((e) => e.steps)]) {
    for (const [unit, row] of Object.entries(cue.tracking ?? {})) {
      const f = result.get(unit)!,
        old = before.get(unit)!;
      if (!f || !old || old.personality?.catalog === f.personality?.catalog) continue;
      for (const wheel of goboWheels) {
        const move = row[wheel];
        if (!move?.value) continue;
        const target = matchingDetent(old, f, wheel, move.value);
        if (!target) throw Error('Review the tracked wheel on ' + f.name + ' before switching modes.');
        move.value = target;
      }
    }
  }
  return validateShow(next);
}

// Only add authored moves when building a NEW sample, never on a user re-patch.
export function productionNightfall(compact = false, venue: 'festival' | 'redrocks' = 'festival') {
  const show = configureNightfall(
    venue === 'redrocks' ? nightfallAtRedRocks() : festivalNightfall(),
    modePreset(compact),
  );
  // Rack focus with each phrase. These are normalized lens travels, not
  // surveyed throwing distances. Use the existing all-rig layer for the
  // base and preserve explicit per-bank decisions in the score.
  for (const [q, cue] of show.cues.entries()) {
    const base = cue.layers.findLast((l) => l.enabled && l.level && !l.mask && l.target === 'all');
    if (!base) continue;
    base.focusDistance =
      q < 3
        ? 0.34
        : q < 6
          ? 0.46
          : q < 16
            ? 0.6
            : q < 19
              ? 0.32
              : q < 22
                ? 0.44
                : q < 27
                  ? 0.58
                  : q < 30
                    ? 0.65
                    : 0.37;
    if ([1, 9, 16, 17, 23, 26].includes(q)) base.iris = q === 26 ? 0.25 : 0.75;
  }
  demoWheels(show, show.cues);
  return validateShow(show);
}

function demoWheels(show: Show, cues: Cue[]) {
  for (const [bankIndex, step, wheel, events] of [
    [
      0,
      4,
      'fixedGobo',
      [
        [0, 2],
        [3, 0],
        [9, 4],
        [11, 0],
        [16, 2],
        [19, 0],
        [27, 9],
        [29, 0],
      ],
    ],
    [
      1,
      3,
      'indexedGobo',
      [
        [1, 3],
        [4, 0],
        [12, 4],
        [14, 0],
        [17, 3],
        [20, 0],
      ],
    ],
    [
      3,
      2,
      'fixedGobo',
      [
        [7, 2],
        [10, 0],
        [23, 3],
        [26, 0],
      ],
    ],
  ] as const) {
    bankFixtures(show, banks[bankIndex]).forEach((f, i) => {
      if (i % step !== 0) return;
      const slots = goboSlots(f, wheel);
      for (const [q, n] of events) {
        const cue = cues[q];
        if (!slots[n]) continue;
        const row = ((cue.tracking ??= {})[f.id] ??= {});
        row[wheel] = { kind: 'move', owner: 'operator', value: n ? slots[n].value : null };
      }
    });
  }
}

/** A replacement score may have no matching cue boundaries. Offer to remove
 * the unedited sample ONLY when every record in the stack is still original.
 * Refuse partial matches, protected edits, relabelled cues and additions. */
export function releaseSampleWheels(s: Show): Cue[] | undefined {
  if (!isNightfallRig(s) || s.cues.length !== 32 || !s.cues.some((q) => q.tracking)) return;
  const expected = festivalNightfall();
  const scale = s.duration / expected.duration;
  demoWheels(s, expected.cues);
  if (
    s.cues.some((q, i) => {
      const ref = expected.cues[i];
      return (
        q.id !== ref.id ||
        Math.abs(q.time - ref.time * scale) > 1e-8 ||
        q.name !== ref.name ||
        JSON.stringify(q.tracking) !== JSON.stringify(ref.tracking)
      );
    })
  )
    return;
  return s.cues.map(({ tracking, ...q }) => q);
}
