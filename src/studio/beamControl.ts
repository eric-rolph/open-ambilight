import type { Channel, Personality } from './personalities';
import { framePreset } from './framing';
import { frameByte, framePosition, frameRoles, isFrameRole } from './gdtfFrame';
import { touringChart } from './touring';
import type { Aim } from './heads';

type Key = 'iris' | 'frost';
export interface BeamMap {
  key: Key;
  slot: number;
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

export function beamByte(map: BeamMap, value: number) {
  if (map.stops) return map.stops[Math.round(unit(value) * (map.stops.length - 1))];
  const [lo, hi, from, to] = map.range!;
  return Math.round(lo + (hi - lo) * unit((value - from) / (to - from)));
}

export function beamLevel(map: BeamMap, value: number) {
  if (map.stops) {
    const index = map.stops.indexOf(value);
    return index === -1 ? undefined : index / (map.stops.length - 1);
  }
  const [lo, hi, from, to] = map.range!;
  if (value < lo || value > hi) return;
  return from + ((to - from) * (value - lo)) / (hi - lo);
}

/** A blend begins/ends at the actual chosen stationary stop when there is no cue value. */
export function beamDefaults(mode: Personality, aim: Aim) {
  for (const map of beamControls(mode)) {
    if (map.stops && aim[map.key] === undefined) {
      const value = mode.channels[map.slot].value;
      if (value) aim[map.key] = beamLevel(map, value);
    }
  }
}

/** Match the attainable aperture and discrete stops after all bus and cue fades. */
export function fitBeam(mode: Personality, aim: Aim) {
  for (const map of beamControls(mode)) {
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
