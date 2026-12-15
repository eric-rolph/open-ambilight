import type { ClaimStamp, ExecutorFrame } from './executors';
import type { Aim } from './heads';
import { lens } from './heads';
import { clamp, type Cue, type Fixture } from './model';
import { rowAttributes, type Attribute, type Instruction, type TrackedLook } from './tracking';
import { compilePartClocks, fixtureTiming, progress, waveRank } from './transition';

type Source = { value: NonNullable<Instruction['value']>; index: number };
type Stack = Map<string, Map<Attribute, Source>>;
type Bus = NonNullable<ExecutorFrame['tracking']>;
type Claim = {
  bus: Bus;
  attr: Attribute;
  cell: number;
  stamp: ClaimStamp;
  source: number;
  from?: Source['value'];
  to?: Source['value'];
  frame: ExecutorFrame;
  parts?: ReturnType<typeof compilePartClocks>;
};
const states = new WeakMap<Cue[], { refs: Cue['tracking'][]; endpoints: Map<number, Stack> }>();

function endpoint(steps: Cue[], step: number) {
  let cache = states.get(steps);
  if (!cache || cache.refs.length !== steps.length || steps.some((s,i) => s.tracking !== cache!.refs[i])) {
    cache = { refs: steps.map(s => s.tracking), endpoints: new Map() };
    states.set(steps, cache);
  }
  const found = cache.endpoints.get(step);
  if (found) return found;
  const stack: Stack = new Map();
  for (let i = 0; i <= step; i++) {
    for (const [id, row] of Object.entries(steps[i].tracking ?? {})) {
      let attrs = stack.get(id);
      if (!attrs) stack.set(id, attrs = new Map());
      for (const attr of rowAttributes(row)) {
        const op = row[attr]!;
        if (op.value === null) attrs.delete(attr);
        else {
          const held = attrs.get(attr);
          // A block is an editing boundary, not a fresh claim of a carried value.
          if (op.kind !== 'block' || held?.value !== op.value) attrs.set(attr, { value: op.value, index: i });
        }
      }
      if (!attrs.size) stack.delete(id);
    }
  }
  if (cache.endpoints.size >= 4) cache.endpoints.delete(cache.endpoints.keys().next().value!);
  cache.endpoints.set(step, stack);
  return stack;
}

function compare(a: Claim, b: Claim) {
  return a.bus.x.trackingPriority! - b.bus.x.trackingPriority! ||
    Math.round((a.stamp.at - b.stamp.at) * 1e7) || a.stamp.serial - b.stamp.serial ||
    a.bus.x.slot - b.bus.x.slot || a.cell - b.cell;
}

/** Shared by the output mixer and the live ownership inspector. Last is on top.
 * An instruction on just one side of a fade crossfades with the lower stack. */
export function playbackClaims(frames: readonly ExecutorFrame[]) {
  const out = new Map<string, Claim[]>();
  for (const frame of frames) {
    const bus = frame.tracking;
    if (!bus || !Number.isFinite(frame.level) || frame.level <= 0 || !Number.isFinite(frame.mix)) continue;
    const curr = endpoint(bus.x.steps, bus.step);
    const prev = frame.mix < 1 && bus.prior !== undefined ? endpoint(bus.x.steps, bus.prior) : undefined;
    const plan = frame.mix < 1 && frame.cue.transition;
    const parts = plan ? compilePartClocks(plan, frame.mix, frame.cue.fade) : undefined;
    for (const id of new Set([...curr.keys(), ...(prev?.keys() ?? [])])) {
      let list = out.get(id);
      if (!list) out.set(id, list = []);
      const a = prev?.get(id), b = curr.get(id);
      for (const attr of new Set([...(a?.keys() ?? []), ...(b?.keys() ?? [])])) {
        const from = a?.get(attr), to = b?.get(attr);
        const source = (to ?? from!).index;
        list.push({ bus, attr, source, stamp: bus.claim(source, !to), frame, parts,
          cell: attr.startsWith('cell:') ? Number(attr.split(':')[1]) : 0,
          from: from?.value, to: to?.value });
      }
    }
  }
  for (const claims of out.values()) claims.sort(compare);
  return out;
}

type Timing = ReturnType<typeof fixtureTiming>;
function pixelClock(t: Timing, lane: 'up' | 'down' | 'color', pixel: number, count: number) {
  const part = t.row?.[lane], own = t.individual?.[lane];
  const at = part?.at ?? (own ? t.mix : t.local);
  const window = own ?? part?.window ?? t.plan[lane];
  if (!t.pixels || own || at < 0 || at >= 1) return progress(window, at, part?.tolerance);
  const u = pixel / (count - 1);
  return progress(window, (at - t.stagger * waveRank(t.order, u, u)) / (1 - t.stagger),
    part ? part.tolerance / (1 - t.stagger) : undefined);
}

function weight(c: Claim, mix: number) {
  const fade = c.from === undefined ? mix : c.to === undefined ? 1 - mix : 1;
  return clamp(c.frame.level) * fade;
}
function numberAt(c: Claim, mix: number) {
  const a = Number(c.from ?? c.to);
  return a + (Number(c.to ?? c.from) - a) * mix;
}
function color(s: string) {
  const hex = Number.parseInt(s.slice(1), 16);
  const r = hex >> 16, g = (hex >> 8) & 255, b = hex & 255;
  const peak = Math.max(r, g, b) || 1;
  return [r / peak, g / peak, b / peak];
}

/** Resolve dimmers before chromaticity so a color-only bus cannot light a pixel,
 * and a separate level owner can reveal the same hue even over black. */
export function mixClaims(
  claims: Claim[], f: Fixture, ordinal: number, count: number, dest: Float64Array,
  preview?: Aim, physical?: Aim, base?: TrackedLook,
) {
  const clocks = new Map<ExecutorFrame, Timing>();
  for (const c of claims) {
    const { frame } = c;
    if (frame.mix < 1 && frame.cue.transition && !clocks.has(frame))
      clocks.set(frame, fixtureTiming(frame.cue.transition, frame.mix, f, ordinal, count, c.parts));
  }
  for (const lane of ['level', 'color'] as const) for (const c of claims) {
    const { attr, frame, cell } = c;
    const time = clocks.get(frame);
    if (attr === 'pan' || attr === 'tilt' || attr === 'zoom' || attr === 'gobo') {
      if (lane === 'color' || !preview || !physical) continue;
      const mix = time?.detail?.[attr] ?? (time ? (attr === 'pan' || attr === 'tilt' ? time.position : time.beam) : frame.mix);
      const w = weight(c, mix);
      if (!w) continue;
      for (const aim of [preview, physical]) {
        if (attr === 'gobo') {
          if (w >= 0.5) {
            aim.gobo = (mix < 0.5 ? c.from ?? c.to : c.to ?? c.from) as Aim['gobo'];
            aim.rotation = 0;
          }
        } else {
          const start = aim[attr] ?? lens(f);
          aim[attr] = start + (numberAt(c, mix) - start) * w;
        }
      }
      continue;
    }
    if (attr !== lane && !attr.endsWith(':' + lane)) continue;
    const a = lane === 'color' ? color(String(c.from ?? c.to)) : undefined;
    const b = lane === 'color' ? color(String(c.to ?? c.from)) : undefined;
    const end = cell || f.ledCount;
    for (let k = cell ? cell - 1 : 0; k < end; k++) {
      const i = k * 3;
      const peak = Math.max(dest[i], dest[i+1], dest[i+2]);
      const rising = Number(c.to ?? 0) * 255 >= (c.from === undefined ? peak : Number(c.from) * 255);
      const mix = time ? pixelClock(time, lane === 'color' ? lane : rising ? 'up' : 'down', k, f.ledCount) : frame.mix;
      const w = weight(c, mix);
      if (!w) continue;
      if (!a || !b) {
        const level = peak + w * (numberAt(c, mix) * 255 - peak);
        if (peak) for (let j = i; j < i + 3; j++) dest[j] *= level / peak;
        else {
          const stored = base?.cells?.get(k+1)?.color ?? base?.color;
          const ratios = stored && color(stored);
          for (let j = 0; j < 3; j++) dest[i+j] = level * (ratios ? ratios[j] : 1);
        }
      } else if (peak) {
        for (let j = 0; j < 3; j++) dest[i+j] += w * (peak * (a[j] + mix * (b[j] - a[j])) - dest[i+j]);
        const scale = peak / Math.max(dest[i], dest[i+1], dest[i+2]);
        for (let j = i; j < i + 3; j++) dest[j] *= scale;
      }
    }
  }
}
