import type { Channel, Personality } from './personalities';
import { framePreset } from './framing';
import { frameByte, framePosition, frameRoles, isFrameRole } from './gdtfFrame';
import { touringChart } from './touring';
import type { Aim } from './heads';

type Key = 'iris' | 'frost';
export interface BeamMap {
  key: Key;
  slot: number;
  /** Zero-based fine slot. A paired range is in native words, not bytes. */
  fine?: number;
  /** Only indexed stops in this factory chart may be sent. */
  stops?: number[];
  range?: [number, number, number, number];
}
const cache = new WeakMap<Personality, BeamMap[]>();
const frameRanges = new WeakMap<Personality, NonNullable<Channel['range']>[]>();
export function beamControls(mode: Personality) {
  const cached = cache.get(mode);
  if (cached) return cached;
  const maps: BeamMap[] = [];
  const ranges: NonNullable<Channel['range']>[] = [];
  const options = touringChart(mode)?.options;
  mode.channels.forEach((ch, slot) => {
    if (ch.range && isFrameRole(ch.role)) ranges[frameRoles.indexOf(ch.role)] = ch.range;
    if ((ch.role === 'iris' || ch.role === 'frost') && ch.range)
      maps.push({ key: ch.role, slot, range: ch.range });
    if (ch.role !== 'optic' || !options?.[ch.name]) return;
    // The factory editor's numbered second frost is independent of the primary frost.
    if (ch.name !== 'Iris' && ch.name !== 'Frost 1' && ch.name !== 'Frost') return;
    // Rivale V117 p. 2 and Lucius traits p. 5. The first pulse is
    // 0xc000. Clamp interpolation to the last stationary word, 0xbfff.
    const trim = mode.channels[slot + 1];
    if (ch.name === 'Iris' && trim?.name === 'Iris fine' && trim.role === 'optic' &&
        ((mode.catalog === 'rivale-65' && slot === 36) || (mode.catalog === 'lucius-68' && slot === 38))) {
      maps.push({ key: 'iris', slot, fine: slot + 1, range: [0, 0xbfff, 1, 0] });
      return;
    }
    const stops = Object.keys(options[ch.name])
      .map(Number)
      .sort((a, b) => a - b);
    if (ch.name === 'Iris') stops.reverse();
    if (stops.length >= 2) maps.push({ key: ch.name === 'Iris' ? 'iris' : 'frost', slot, stops });
  });
  if (frameRoles.every((_, i) => ranges[i])) frameRanges.set(mode, ranges);
  cache.set(mode, maps);
  return maps;
}

const unit = (n: number) => Math.max(0, Math.min(1, n));

/** Returns a full native word when the map owns a fine channel. */
export function beamByte(map: BeamMap, value: number) {
  if (map.stops) return map.stops[Math.round(unit(value) * (map.stops.length - 1))];
  const r = map.range!;
  const lo = r[0], hi = r[1], from = r[2], to = r[3];
  return Math.round(lo + (hi - lo) * unit((value - from) / (to - from)));
}

export function beamLevel(map: BeamMap, value: number) {
  if (map.stops) {
    const index = map.stops.indexOf(value);
    return index === -1 ? undefined : index / (map.stops.length - 1);
  }
  const r = map.range!;
  const lo = r[0], hi = r[1], from = r[2], to = r[3];
  if (value < lo || value > hi) return;
  return from + ((to - from) * (value - lo)) / (hi - lo);
}

export function beamDefault(mode: Personality, map: BeamMap) {
  const coarse = mode.channels[map.slot].value;
  if (coarse === undefined) return;
  return beamLevel(map, map.fine === undefined ? coarse : coarse * 256);
}

/** A blend begins/ends at the actual chosen stationary stop when there is no cue value. */
export function beamDefaults(mode: Personality, aim: Aim) {
  const controls = beamControls(mode);
  for (let i = 0; i < controls.length; i++) {
    const map = controls[i];
    if (aim[map.key] === undefined && mode.channels[map.slot].value)
      aim[map.key] = beamDefault(mode, map);
  }
}

/** Match the attainable aperture and discrete stops after all bus and cue fades. */
export function fitBeam(mode: Personality, aim: Aim) {
  const controls = beamControls(mode);
  for (let i = 0; i < controls.length; i++) {
    const map = controls[i];
    const n = aim[map.key];
    if (n !== undefined) aim[map.key] = beamLevel(map, beamByte(map, n));
  }
  const authored = aim.framing;
  const ranges = authored && frameRanges.get(mode);
  if (authored && ranges) {
    // Poses can still reference a cue or fixture directly. Never quantize the
    // author's values in place, or another fixture can inherit the wrong limits.
    const fitted = framePreset('open');
    for (let i = 0; i < frameRoles.length; i++) {
      const role = frameRoles[i],
        range = ranges[i];
      const n = framePosition(role, range, frameByte(role, range, authored));
      if (i < 4) fitted.cuts[i] = n;
      else if (i < 8) fitted.angles[i - 4] = n;
      else fitted.rotation = n;
    }
    aim.framing = fitted;
  }
  return aim;
}
