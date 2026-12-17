import { groups, roles } from '../studio/stageGroups';
import type { Frame } from '../studio/engine';
import type { Show } from '../studio/model';
import { shift } from '../studio/harmony';
import { looks } from '../walls/score';
import type { Frame as Wall } from '../walls/display';
import { panLimit, tiltLimit } from '../studio/focusPath';
import { zoomRange } from '../studio/touring';
import { lens, isLamp } from '../studio/heads';
import { clamp01 } from '../engine/math';

export const sources = {
  x: 'Touch X',
  y: 'Touch Y',
  down: 'Touch gate',
  kick: 'Kick',
  bass: 'Bass',
  melody: 'Midrange',
  note: 'MIDI note',
  cc: 'MIDI CC',
  osc: 'OSC level',
};
export const targets = {
  hue: 'Hue shift',
  gain: 'Intensity',
  detail: 'Detail',
  amount: 'Response',
  mix: 'Media mix',
  composition: 'Pattern blend',
  pan: 'Pan',
  tilt: 'Tilt',
  zoom: 'Beam zoom',
  iris: 'Iris',
  frost: 'Diffusion',
};
export const curves = { linear: 'Linear', soft: 'Ease in/out', slow: 'Slow start', fast: 'Fast start' };
export const shapes = { follow: 'Follow', gate: 'Gate', pulse: 'One shot' };
export const zones = { all: 'All groups', ...groups };
export type Source = keyof typeof sources;
export type Target = keyof typeof targets;
export type Zone = keyof typeof zones;
export type Surface = 'wall' | 'stage';
export type Lane = {
  source: Source;
  target: Target;
  zone: Zone;
  on: boolean;
  inLow: number;
  inHigh: number;
  low: number;
  high: number;
  attack: number;
  release: number;
  curve: keyof typeof curves;
  shape: keyof typeof shapes;
  threshold: number;
  reset: number;
  hold: number;
  cooldown: number;
  channel: number;
  number: number;
  patternA?: number;
  patternB?: number;
};
export const targetsFor = (surface: Surface): Target[] =>
  surface === 'wall'
    ? ['hue', 'gain', 'detail', 'amount', 'mix', 'composition']
    : ['hue', 'gain', 'pan', 'tilt', 'zoom', 'iris', 'frost'];
export const limit = 8;
export function route(source: Source = 'x', target: Target = 'hue', extra: Partial<Lane> = {}): Lane {
  return {
    source,
    target,
    zone: 'all',
    on: true,
    inLow: 0,
    inHigh: 100,
    low: target === 'hue' ? -135 : 18,
    high: target === 'hue' ? 135 : 100,
    attack: 50,
    release: 240,
    curve: 'linear',
    shape: 'follow',
    threshold: 55,
    reset: 32,
    hold: 180,
    cooldown: 350,
    channel: 1,
    number: source === 'cc' ? 1 : 60,
    ...(target === 'composition' ? { patternA: -1, patternB: 11, low: 0 } : {}),
    ...extra,
  };
}
export const presets = ['Touch duet', 'Rhythm & color', 'Note bloom', 'OSC wash'];
export function preset(n: number, surface: Surface): Lane[] {
  const wall = surface === 'wall';
  switch (n) {
    case 1:
      return [
        route('bass', 'hue', { low: -30, high: 115, attack: 140, release: 460, curve: 'soft' }),
        route('kick', wall ? 'detail' : 'gain', {
          low: wall ? 10 : 42,
          high: 100,
          shape: 'pulse',
          attack: 40,
          release: 350,
          hold: 80,
        }),
      ];
    case 2:
      return [
        route('note', 'gain', { low: 12, attack: 70, release: 720 }),
        route('note', 'hue', { low: 0, high: 155, attack: 140, release: 920 }),
      ];
    case 3:
      return [
        route('osc', 'hue', { low: 0, high: 170, attack: 70, release: 320 }),
        route('osc', wall ? 'amount' : 'gain', { low: 15, attack: 60, release: 500 }),
      ];
    default:
      return [route('x', 'hue'), route('y', 'gain', { low: 12, attack: 65, curve: 'soft' })];
  }
}

const numeric = (v: unknown, low: number, high: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= low && v <= high;
const key = (obj: object, v: unknown) => typeof v === 'string' && Object.hasOwn(obj, v);
export function encode(surface: Surface, lanes: Lane[]) {
  return JSON.stringify({ schema: 'open-ambilight/signals-1', surface, lanes }, null, 2);
}
export function decode(text: string, surface: Surface): Lane[] {
  if (text.length > 32768) throw Error('Choose a Signals file under 32 KB.');
  const data = JSON.parse(text);
  if (
    data?.schema !== 'open-ambilight/signals-1' ||
    data.surface !== surface ||
    !Array.isArray(data.lanes) ||
    data.lanes.length > limit ||
    !data.lanes.length
  )
    throw Error('Choose a Signals file for ' + (surface === 'wall' ? 'Wall Studio.' : 'the Live stage.'));
  return data.lanes.map((l: Lane, i: number) => {
    const min = l?.target === 'hue' ? -180 : 0,
      max = l?.target === 'hue' ? 180 : 100;
    if (
      !l ||
      Object.keys(l).some((k) => !Object.hasOwn(route('x', l.target), k)) ||
      typeof l.on !== 'boolean' ||
      !key(sources, l.source) ||
      !targetsFor(surface).includes(l.target) ||
      (l.target === 'composition' && (!numeric(l.patternA, -1, looks.length - 1) || !numeric(l.patternB, -1, looks.length - 1))) ||
      !key(zones, l.zone) ||
      (surface === 'wall' && l.zone !== 'all') ||
      !key(shapes, l.shape) ||
      !key(curves, l.curve) ||
      !numeric(l.inHigh, 1, 100) ||
      !numeric(l.inLow, 0, l.inHigh - 1) ||
      !numeric(l.low, min, max) ||
      !numeric(l.high, min, max) ||
      !numeric(l.attack, 0, 3000) ||
      !numeric(l.release, 0, 5000) ||
      !numeric(l.threshold, 1, 100) ||
      !numeric(l.reset, 0, l.threshold - 1) ||
      !numeric(l.hold, 10, 3000) ||
      !numeric(l.cooldown, 0, 5000) ||
      !numeric(l.channel, 1, 16) ||
      !numeric(l.number, 0, 127)
    )
      throw Error('Check the settings on route ' + (i + 1) + '.');
    return { ...l };
  });
}

export type Reading = { raw: number; shaped: number; mix: number; value: number; present: boolean };
export class Envelope {
  private at = -1;
  private latched = false;
  private until = -Infinity;
  private ready = -Infinity;
  private previous = 0;
  private wasActive = false;
  readonly reading: Reading = { raw: 0, shaped: 0, mix: 0, value: 0, present: false };
  step(l: Lane, now: number, input?: number, isNote = l.source === 'note'): Reading {
    const r = this.reading;
    const dt = this.at < 0 ? 16 : Math.max(0, now - this.at);
    this.at = now;
    r.present = l.on && Number.isFinite(input);
    r.raw = r.present ? clamp01(input!) : 0;
    const x = clamp01((r.raw * 100 - l.inLow) / (l.inHigh - l.inLow));
    if (x <= l.reset / 100) this.latched = false;
    if (!this.latched && x >= l.threshold / 100) {
      this.latched = true;
      if (now >= this.ready) {
        this.until = now + l.hold;
        this.ready = now + l.cooldown;
      }
    }
    // A MIDI note-off relinquishes its parameter. CC or OSC zero is a real position.
    const active = (r.present && (!isNote || r.raw > 0)) || (l.on && l.shape === 'pulse' && now < this.until);
    let v = l.shape === 'pulse' ? Number(now < this.until) : l.shape === 'gate' ? Number(this.latched) : x;
    if (l.curve === 'slow') v *= v;
    if (l.curve === 'fast') v = Math.sqrt(v);
    if (l.curve === 'soft') v = v * v * (3 - 2 * v);
    const ease = (start: number, end: number, ms: number) => {
      if (!ms) return end;
      const next = end + (start - end) * Math.exp((-3 * dt) / ms);
      return Math.abs(next - end) < 0.0005 ? end : next;
    };
    // A disconnected input releases its influence to the underlying look.
    // A real zero is a value and must still be able to select the low end.
    r.mix = l.on ? ease(r.mix, active ? 1 : 0, active ? l.attack : l.release) : 0;
    if (active)
      this.previous =
        r.mix && this.wasActive ? ease(this.previous, v, v > this.previous ? l.attack : l.release) : v;
    this.wasActive = active || r.mix > 0;
    if (!r.mix) this.previous = 0;
    r.shaped = this.previous;
    r.value = l.low + (l.high - l.low) * r.shaped;
    return r;
  }
}

export type ReadingSet = Array<{ lane: Lane; reading: Reading }>;
/** Last active route wins per target, including a crossfade back to a lower route. */
export function mapped(set: ReadingSet, zone: Zone, target: Target, base: number) {
  let value = base;
  for (const { lane, reading } of set) {
    if (!lane.on || !reading.mix || lane.target !== target || (lane.zone !== 'all' && lane.zone !== zone))
      continue;
    const wanted = target === 'gain' ? (base * reading.value) / 100 : reading.value;
    value += (wanted - value) * reading.mix;
  }
  return value;
}
export function wallPreview(frame: Wall, set: ReadingSet, zone: Zone = 'all'): Wall {
  const hue = mapped(set, zone, 'hue', 0);
  const pair = set.findLast(
    ({ lane, reading }) => lane.target === 'composition' && lane.on && reading.mix > 0,
  );
  let patterns: Partial<Wall> = {};
  if (pair) {
    const { lane, reading } = pair;
    const a = lane.patternA! < 0 ? frame.look : lane.patternA!,
      b = lane.patternB! < 0 ? frame.look : lane.patternB!;
    const amount = reading.value / 100;
    // When touch releases, fade both selected patterns back into the underlying score.
    patterns = { patterns: [a, b], weights: [(1 - amount) * reading.mix, amount * reading.mix] };
  }
  return {
    ...frame,
    ...patterns,
    ink: hue ? shift(frame.ink, hue) : frame.ink,
    flare: hue ? shift(frame.flare, hue) : frame.flare,
    gain: mapped(set, zone, 'gain', frame.gain),
    detail: mapped(set, 'all', 'detail', frame.detail),
    amount: mapped(set, 'all', 'amount', frame.amount),
    mix: mapped(set, 'all', 'mix', frame.mix),
  };
}

// Color rotation preserves the value and chroma of each emitter, even on a white or black cue.
function rotate(src: Uint8Array, out: Uint8Array, deg: number, gain: number) {
  for (let i = 0; i < src.length; i += 3) {
    let r = src[i],
      g = src[i + 1],
      b = src[i + 2];
    const hi = Math.max(r, g, b),
      lo = Math.min(r, g, b),
      d = hi - lo;
    if (deg && d) {
      const h = ((hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d) + deg / 60 + 12) % 6;
      const mid = lo + d * (1 - Math.abs((h % 2) - 1));
      r = h < 1 || h >= 5 ? hi : h < 2 || h >= 4 ? mid : lo;
      g = h >= 1 && h < 3 ? hi : h < 4 ? mid : lo;
      b = h >= 3 && h < 5 ? hi : h < 2 ? lo : mid;
    }
    out[i] = Math.round(r * gain);
    out[i + 1] = Math.round(g * gain);
    out[i + 2] = Math.round(b * gain);
  }
}
export class LightPreview {
  private cache = new Map<string, Uint8Array>();
  apply(show: Show, frame: Frame, set: ReadingSet): Frame {
    if (!set.some(({ reading }) => reading.mix)) return frame;
    const adjustments = new Map(roles.map((z) => [z, [mapped(set, z, 'hue', 0), mapped(set, z, 'gain', 1)]]));
    const rgb = new Map(frame.rgb);
    let aim = frame.aim;
    const optics = set.filter(
      ({ lane, reading }) =>
        lane.on && reading.mix > 0 && ['pan', 'tilt', 'zoom', 'iris', 'frost'].includes(lane.target),
    );

    for (const f of show.fixtures) {
      const source = frame.rgb.get(f.id),
        adjust = adjustments.get(f.group);
      if (!f.enabled || !adjust) continue;
      const pose = frame.aim.get(f.id);
      if (optics.length && pose && isLamp(f)) {
        const next = { ...pose };
        for (const { lane, reading } of optics) {
          if (lane.zone !== 'all' && lane.zone !== f.group) continue;
          const at = (base: number, lo: number, hi: number) =>
            base + (lo + ((hi - lo) * reading.value) / 100 - base) * reading.mix;
          switch (lane.target) {
            case 'pan':
              next.pan = at(next.pan, -panLimit(f), panLimit(f));
              break;
            case 'tilt':
              next.tilt = at(next.tilt, -tiltLimit(f), tiltLimit(f));
              break;
            case 'zoom': {
              const [a, b] = f.personality ? zoomRange(f.personality) : [2, 60];
              next.zoom = at(next.zoom ?? lens(f), a, b);
              break;
            }
            case 'iris':
              next.iris = at(next.iris ?? f.iris ?? 1, 0, 1);
              break;
            case 'frost':
              next.frost = at(next.frost ?? f.frost ?? 0, 0, 1);
              break;
          }
        }
        if (aim === frame.aim) aim = new Map(aim);
        aim.set(f.id, next);
      }
      if (!source) continue;
      const [hue, gain] = adjust;
      if (!hue && gain === 1) continue;
      let copy = this.cache.get(f.id);
      if (copy?.length !== source.length) {
        copy = new Uint8Array(source.length);
        this.cache.set(f.id, copy);
      }
      rotate(source, copy, hue, gain);
      rgb.set(f.id, copy);
    }
    return { ...frame, rgb, aim };
  }
}
