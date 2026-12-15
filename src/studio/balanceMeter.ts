import { balanceZones, inZone, type BalanceZone } from './balance';
import { ShowEngine } from './engine';
import { isolatedBackground, isolatedExecutor } from './executorRuntime';
import type { Show } from './model';
import { Nightfall, NIGHTFALL_LENGTH } from './nightfall';
import type { Probe } from './tourAudit';

/** Cue and step are zero-based. A playback slot is its displayed number. */
export type BalanceLook = { cue: number; slot?: number; step?: number };
export type ZoneMeter = {
  count: number;
  pixels: number;
  lit: number;
  peak: number;
  mean: number;
  level: number;
  share: number;
  color: string;
  clip: number;
};
export type BalanceMeter = { zones: Record<BalanceZone, ZoneMeter>; fixtures: ZoneMeter[] };

const offsets = [0.03, 0.38, 0.82];
const zones = Object.keys(balanceZones) as BalanceZone[];

function locate(show: Show, look: BalanceLook) {
  if (look.slot !== undefined) {
    const executor = show.executors?.find((x) => x.slot === look.slot);
    const step = look.step ?? 0;
    if (!executor || !Number.isInteger(step) || !executor.steps[step])
      throw Error('Choose an existing playback slot and step.');
    return { cue: executor.steps[step], executor, step, start: 0, length: Math.min(4, show.duration) };
  }
  const cue = show.cues[look.cue];
  if (!Number.isInteger(look.cue) || !cue || look.step !== undefined)
    throw Error('Choose an existing cue or playback step.');
  const end = show.cues[look.cue + 1]?.time ?? show.duration;
  return { cue, executor: undefined, step: 0, start: cue.time, length: end - cue.time };
}

/** Enabled layers addressing enabled fixtures. Higher layers or closed faders
 * may still hide their output. An explicit mask always wins, even if empty. */
export function contributingLayers(show: Show, look: BalanceLook, zone: BalanceZone): number[] {
  const { cue } = locate(show, look);
  const ids = new Set<string>();
  const groups = new Set<string>();
  for (const f of show.fixtures) {
    if (!f.enabled || !inZone(f, zone)) continue;
    ids.add(f.id);
    groups.add(f.group);
  }
  if (!ids.size) return [];
  return cue.layers.flatMap((layer, i) => {
    if (!layer.enabled) return [];
    const targets = layer.mask
      ? layer.mask.some((id) => ids.has(id))
      : layer.target === 'all' || groups.has(layer.target);
    return targets ? [i] : [];
  });
}

function totals(pixels = 0) {
  return { count: pixels ? 1 : 0, pixels, lit: 0, peak: 0, sum: 0, level: 0, full: 0, r: 0, g: 0, b: 0 };
}
type Totals = ReturnType<typeof totals>;

function accumulate(t: Totals, bytes: Uint8Array) {
  for (let i = 0; i < bytes.length; i += 3) {
    const r = bytes[i],
      g = bytes[i + 1],
      b = bytes[i + 2];
    const v = Math.max(r, g, b);
    t.r += r;
    t.g += g;
    t.b += b;
    t.sum += v;
    if (v > t.peak) t.peak = v;
    if (v === 255) t.full++;
  }
}

function summarize(t: Totals, total: number): ZoneMeter {
  const samples = t.pixels * offsets.length;
  const peak = Math.max(t.r, t.g, t.b, 1);
  const hex = (v: number) =>
    Math.round((v * 255) / peak)
      .toString(16)
      .padStart(2, '0');
  return {
    count: t.count,
    pixels: t.pixels,
    lit: t.lit,
    peak: t.peak / 255,
    mean: samples ? t.sum / (255 * samples) : 0,
    level: t.count ? t.level / t.count : 0,
    share: total ? t.sum / total : 0,
    color: '#' + hex(t.r) + hex(t.g) + hex(t.b),
    clip: samples ? t.full / samples : 0,
  };
}

// Keep one engine's geometry projections warm for interactive edits, including
// large matrices. A new set of layer identities resets animation and mask caches.
let idleEngine: ShowEngine | undefined;

/** Match tourAudit's isolated three-sample render, including disabled fixtures
 * as dark pixels. Accumulate each pixel once, then combine overlapping zones. */
export function measureLook(show: Show, look: BalanceLook, music?: Probe): BalanceMeter {
  const { cue, executor, step, start, length } = locate(show, look);
  const active = { ...cue, layers: cue.layers.map((l) => ({ ...l, mask: l.mask?.slice() })) };
  const base = executor ? isolatedBackground(cue) : active;
  const song = music ? undefined : new Nightfall(Math.round(show.bpm));
  const engine = idleEngine ?? new ShowEngine();
  idleEngine = undefined;
  engine.prepare(show.fixtures);
  const readings = show.fixtures.map((f) => totals(f.ledCount));
  for (const offset of offsets) {
    const time = start + length * offset;
    const frame = engine.render({
      show,
      cue: base,
      mix: 1,
      time,
      cueAge: time - start,
      blackout: false,
      executors: executor
        ? [{ ...isolatedExecutor(executor, show.bpm, time, step + 1), cue: active }]
        : undefined,
      audio: music ? music(time) : song!.analysis((time * NIGHTFALL_LENGTH) / show.duration, 1),
    });
    for (const [i, f] of show.fixtures.entries()) accumulate(readings[i], frame.rgb.get(f.id)!);
  }
  idleEngine = engine;
  const bins = Object.fromEntries(zones.map((z) => [z, totals()])) as Record<BalanceZone, Totals>;
  for (const [i, t] of readings.entries()) {
    t.lit = t.peak > 2 ? 1 : 0;
    t.level = t.sum / (255 * t.pixels * offsets.length);
    for (const z of zones) {
      if (!inZone(show.fixtures[i], z)) continue;
      const bin = bins[z];
      bin.count++;
      bin.pixels += t.pixels;
      bin.lit += t.lit;
      bin.peak = Math.max(bin.peak, t.peak);
      bin.sum += t.sum;
      bin.full += t.full;
      bin.level += t.level;
      bin.r += t.r;
      bin.g += t.g;
      bin.b += t.b;
    }
  }
  const meter = (t: Totals) => summarize(t, bins.all.sum);
  return {
    zones: Object.fromEntries(zones.map((z) => [z, meter(bins[z])])) as Record<BalanceZone, ZoneMeter>,
    fixtures: readings.map(meter),
  };
}
