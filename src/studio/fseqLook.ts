import type { Frame } from './engine';
import { applyCueLevels, levelBlock, levelMode, levelSteps, type CueLevel } from './levelCommand';
import { validateCueStack, type Fixture, type Show } from './model';
import { buildPatch, isIntensityOnly } from './patch';
import { cellAttribute, rowAttributes, trackedSources, trackingIssue, type TrackingRow } from './tracking';
import { guardProtectedTracking } from './trackingCommands';

type Capture = {
  show: Show;
  steps?: string;
  fixtures: number;
  cells: number;
  skipped: string[];
  clipped: number;
};

function colorIssue(f: Fixture, prior?: TrackingRow) {
  if (!levelMode(f)) return 'No complete intensity mapping.';
  if (
    prior &&
    rowAttributes(prior).some(
      (key) => (key === 'level' || key === 'color' || key.startsWith('cell:')) && prior[key]?.protected,
    )
  )
    return 'Protected level, color or cell.';
  const mono = isIntensityOnly(f);
  if (f.ledCount === 1) return mono ? undefined : trackingIssue(f, 'color');
  for (let cell = 1; cell <= f.ledCount; cell++) {
    const issue =
      trackingIssue(f, cellAttribute(cell, 'level')) ||
      (!mono && trackingIssue(f, cellAttribute(cell, 'color')));
    if (issue) return issue;
  }
}

function hue(red: number, green: number, blue: number, peak: number) {
  if (!peak) return '#ffffff';
  const full = (value: number) => Math.min(255, Math.round((255 * value) / peak));
  return '#' + ((full(red) << 16) | (full(green) << 8) | full(blue)).toString(16).padStart(6, '0');
}

// One row per fixture. Cloning an entire tracking row once per move would be
// quadratic for a long strip. Preserve existing moves on the following cue.
function applyColors(
  s: Show,
  index: number,
  moves: Map<string, TrackingRow>,
  active: Map<string, TrackingRow>,
) {
  const cues = s.cues.slice();
  const first = { ...cues[index].tracking },
    next = cues[index + 1];
  const restored = { ...next?.tracking };
  for (const [id, edits] of moves) {
    Object.defineProperty(first, id, {
      value: { ...(Object.hasOwn(first, id) ? first[id] : {}), ...edits },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    if (!next) continue;
    const row = { ...(Object.hasOwn(restored, id) ? restored[id] : {}) };
    const prior = active.get(id);
    for (const key of rowAttributes(edits)) {
      if (row[key]) continue;
      const source = prior?.[key];
      Object.assign(row, {
        [key]: { kind: 'restore', owner: source?.owner ?? 'operator', value: source?.value ?? null },
      });
    }
    Object.defineProperty(restored, id, { value: row, enumerable: true, configurable: true, writable: true });
  }
  cues[index] = { ...cues[index], tracking: first };
  if (next) cues[index + 1] = { ...next, tracking: restored };
  const show = { ...s, cues };
  guardProtectedTracking(s, show);
  validateCueStack(show);
  return show;
}

/** Capture only decoded light from the caller's matched fixture list. The frame already
 * contains the source master. No position, optics, FX or patch data enters this edit. */
export function captureFseqLook(
  s: Show,
  index: number,
  frame: Frame,
  fixtureNumbers: number[],
  scale: number,
  mode: 'levels' | 'color',
): Capture {
  if (!Number.isInteger(index) || !s.cues[index]) throw Error('Choose a destination cue.');
  if (!Number.isFinite(scale) || scale < 0 || scale > 1) throw Error('Scale from 0 to 100%.');
  if (mode !== 'levels' && mode !== 'color') throw Error('Choose levels or color.');
  if (
    !Array.isArray(fixtureNumbers) ||
    fixtureNumbers.length > 8192 ||
    fixtureNumbers.some((n) => !Number.isSafeInteger(n) || n < 1) ||
    new Set(fixtureNumbers).size !== fixtureNumbers.length
  )
    throw Error('Choose up to 8,192 unique fixture numbers.');
  const patch = buildPatch(s.fixtures);
  if (!patch.valid) throw Error('Check the destination patch. ' + patch.errors[0]);
  const result: Capture = { show: s, fixtures: 0, cells: 0, skipped: [], clipped: 0 };
  const active = mode === 'color' ? trackedSources(s.cues, index) : new Map<string, TrackingRow>();
  const block = mode === 'levels' ? levelBlock(s, index) : undefined;
  const levels: CueLevel[] = [];
  const colors = new Map<string, TrackingRow>();
  for (const n of fixtureNumbers) {
    const f = s.fixtures[n - 1];
    const skip = (reason: string) => result.skipped.push('Fixture ' + n + ' · ' + reason);
    if (!f) {
      skip('No matching fixture.');
      continue;
    }
    if (!f.enabled) {
      skip('Disabled.');
      continue;
    }
    const rgb = frame.rgb.get(f.id);
    if (!(rgb instanceof Uint8Array) || rgb.length !== f.ledCount * 3) {
      skip('Missing or incomplete decoded frame.');
      continue;
    }
    const gain = s.master * s.levels[f.group];
    if (!Number.isFinite(gain) || gain <= 0) {
      skip('Master or group is down.');
      continue;
    }
    const reason = block ? block(f) : colorIssue(f, active.get(f.id));
    if (reason) {
      skip(reason);
      continue;
    }
    const level = (target: number) => {
      if (target > Math.round(gain * 255)) result.clipped++;
      return Math.min(1, target / (gain * 255));
    };
    // Quantize on the decoded byte grid before normalizing hue. Doing it
    // afterwards can nudge a half step down by one code point.
    const scaled = (value: number) => Math.round(value * scale + Number.EPSILON * value);
    if (mode === 'levels') {
      let peak = 0;
      for (const v of rgb) peak = Math.max(peak, v);
      levels.push({ fixture: n, value: level(scaled(peak)) });
      result.cells++;
    } else {
      if (result.cells + f.ledCount > 20000) throw Error('Choose up to 20,000 emitters for color capture.');
      const row: TrackingRow = {};
      const mono = isIntensityOnly(f);
      for (let cell = 1, i = 0; cell <= f.ledCount; cell++, i += 3) {
        const red = scaled(rgb[i]),
          green = scaled(rgb[i + 1]),
          blue = scaled(rgb[i + 2]);
        const peak = Math.max(red, green, blue);
        const levelKey = f.ledCount === 1 ? 'level' : cellAttribute(cell, 'level');
        row[levelKey] = { kind: 'move', owner: 'operator', value: level(peak) };
        if (!mono) {
          const colorKey = f.ledCount === 1 ? 'color' : cellAttribute(cell, 'color');
          // A master at 85% tops out at 216.75, which rounds to byte 217.
          // Preserve that fractional headroom when normalizing adjacent colors.
          const denominator = peak === Math.round(gain * 255) ? Math.min(peak, gain * 255) : peak;
          row[colorKey] = { kind: 'move', owner: 'operator', value: hue(red, green, blue, denominator) };
        }
      }
      colors.set(f.id, row);
      result.cells += f.ledCount;
    }
    result.fixtures++;
  }
  if (levels.length) {
    result.show = applyCueLevels(s, index, levels, 'operator');
    result.steps = levelSteps(index, levels)?.join('\n');
  } else if (colors.size) result.show = applyColors(s, index, colors, active);
  return result;
}
