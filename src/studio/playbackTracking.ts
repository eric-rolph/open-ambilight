import type { ClaimStamp, ExecutorFrame, InterruptedMoves } from './executors';
import type { Aim } from './heads';
import { isNative, type NativeLane } from './nativeFrame';
import { lens } from './heads';
import { trackedAxis } from './fixtureAxis';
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
  priorStamp?: ClaimStamp;
  excluded?: Set<number>;
  fromWeight?: number;
  source: number;
  from?: Source['value'];
  to?: Source['value'];
  frame: ExecutorFrame;
  parts?: ReturnType<typeof compilePartClocks>;
};
const states = new WeakMap<Cue[], { refs: Cue['tracking'][]; endpoints: Map<number, Stack> }>();

function endpoint(steps: Cue[], step: number) {
  let cache = states.get(steps);
  if (!cache || cache.refs.length !== steps.length || steps.some((s, i) => s.tracking !== cache!.refs[i])) {
    cache = { refs: steps.map((s) => s.tracking), endpoints: new Map() };
    states.set(steps, cache);
  }
  const found = cache.endpoints.get(step);
  if (found) return found;
  const stack: Stack = new Map();
  for (let i = 0; i <= step; i++) {
    for (const [id, row] of Object.entries(steps[i].tracking ?? {})) {
      let attrs = stack.get(id);
      if (!attrs) stack.set(id, (attrs = new Map()));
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
  return (
    a.bus.x.trackingPriority! - b.bus.x.trackingPriority! ||
    Math.round((a.stamp.at - b.stamp.at) * 1e7) ||
    a.stamp.serial - b.stamp.serial ||
    a.bus.x.slot - b.bus.x.slot ||
    a.cell - b.cell
  );
}

/** Shared by the output mixer and the live ownership inspector. Last is on top.
 * An instruction on just one side of a fade crossfades with the lower stack. */
export function playbackClaims(frames: readonly ExecutorFrame[]) {
  const out = new Map<string, Claim[]>();
  for (const frame of frames) {
    const bus = frame.tracking;
    if (!bus || !Number.isFinite(frame.level) || frame.level <= 0 || !Number.isFinite(frame.mix)) continue;
    const curr = endpoint(bus.x.steps, bus.step);
    const prev =
      frame.mix < 1 && bus.prior !== undefined
        ? (bus.origins ?? endpoint(bus.x.steps, bus.prior))
        : undefined;
    const plan = frame.mix < 1 && frame.cue.transition;
    const parts = plan ? compilePartClocks(plan, frame.mix, frame.cue.fade) : undefined;
    for (const id of new Set([...curr.keys(), ...(prev?.keys() ?? [])])) {
      let list = out.get(id);
      if (!list) out.set(id, (list = []));
      const a = prev?.get(id),
        b = curr.get(id);
      const reserved = { level: new Set<number>(), color: new Set<number>() };
      for (const attr of new Set([...(a?.keys() ?? []), ...(b?.keys() ?? [])])) {
        const cell = attr.startsWith('cell:') ? Number(attr.split(':')[1]) : 0;
        const field = attr.endsWith('level') ? 'level' : 'color';
        if (cell) reserved[field].add(cell);
        // Resolve a local override against the fixture's own value on the
        // opposite endpoint. Exclude it from that bus's blanket dimmer.
        const from = a?.get(attr) ?? (cell ? a?.get(field) : undefined);
        const to = b?.get(attr) ?? (cell ? b?.get(field) : undefined);
        const origin =
          bus.origins?.get(id)?.get(attr) ?? (cell ? bus.origins?.get(id)?.get(field) : undefined);
        const source = (to ?? from!).index;
        const priorStamp = from && (origin?.stamp ?? bus.claim(from.index, true));
        list.push({
          bus,
          attr,
          source,
          stamp: to ? bus.claim(source, false) : priorStamp!,
          frame,
          parts,
          cell,
          priorStamp,
          fromWeight: origin?.weight,
          excluded: attr === 'color' || attr === 'level' ? reserved[attr] : undefined,
          from: from?.value,
          to: to?.value,
        });
      }
    }
  }
  for (const claims of out.values()) {
    claims.sort(compare);
    // A newly winning move fades up through the visible lower owner, not
    // from this sequence's previously hidden target.
    const winners = new Map<Attribute, Claim>();
    for (const c of claims) {
      if (c.priorStamp && c.to !== undefined) {
        const old = { ...c, stamp: c.priorStamp };
        const other = winners.get(c.attr);
        const parent = c.cell && winners.get(c.attr.endsWith('level') ? 'level' : 'color');
        if (
          (other && compare(other, old) > 0) ||
          (parent && !parent.excluded?.has(c.cell) && compare(parent, old) > 0)
        ) {
          c.from = undefined;
          c.fromWeight = 0;
        }
      }
      winners.set(c.attr, c);
    }
  }
  return out;
}

type Timing = ReturnType<typeof fixtureTiming>;
function pixelClock(t: Timing, lane: 'up' | 'down' | 'color', pixel: number, count: number) {
  const part = t.row?.[lane],
    own = t.individual?.[lane];
  const at = part?.at ?? (own ? t.mix : t.local);
  const window = own ?? part?.window ?? t.plan[lane];
  if (!t.pixels || own || at < 0 || at >= 1) return progress(window, at, part?.tolerance);
  const u = pixel / (count - 1);
  return progress(
    window,
    (at - t.stagger * waveRank(t.order, u, u)) / (1 - t.stagger),
    part ? part.tolerance / (1 - t.stagger) : undefined,
  );
}

function contribution(c: Claim, mix: number) {
  return (c.from === undefined ? 0 : (c.fromWeight ?? 1) * (1 - mix)) + (c.to === undefined ? 0 : mix);
}
function weight(c: Claim, mix: number) {
  return clamp(c.frame.level) * contribution(c, mix);
}
function fraction(c: Claim, mix: number) {
  return c.fromWeight === undefined || c.to === undefined ? mix : mix / (contribution(c, mix) || 1);
}
function numberAt(c: Claim, mix: number) {
  const a = Number(c.from ?? c.to);
  return a + (Number(c.to ?? c.from) - a) * fraction(c, mix);
}
function color(s: string) {
  const hex = Number.parseInt(s.slice(1), 16);
  const r = hex >> 16,
    g = (hex >> 8) & 255,
    b = hex & 255;
  const peak = Math.max(r, g, b) || 1;
  return [r / peak, g / peak, b / peak];
}

function poseClock(
  attr: 'pan' | 'tilt' | 'zoom' | 'gobo' | 'fixedGobo' | 'indexedGobo' | NativeLane,
  time: Timing | undefined,
  mix: number,
) {
  if (!time) return mix;
  if (isNative(attr)) return time.detail?.framing ?? time.beam;
  const lane = attr === 'fixedGobo' || attr === 'indexedGobo' ? 'gobo' : attr;
  return time.detail?.[lane] ?? (lane === 'pan' || lane === 'tilt' ? time.position : time.beam);
}

/** Freeze a partial manual GO once, including how much of the underlying
 * playback is still visible. Repeated GO cannot build a chain of old frames. */
export function captureMoves(frames: ExecutorFrame[], id: string, rig: Fixture[] = []): InterruptedMoves {
  const result: InterruptedMoves = new Map();
  const indices = new Map(rig.map((f, i) => [f.id, i]));
  for (const [key, claims] of playbackClaims(frames))
    for (const c of claims) {
      if (c.bus.x.id !== id) continue;
      let mix = c.frame.mix;
      const { attr, frame } = c;
      if (frame.cue.transition) {
        const ordinal = indices.get(key) ?? 0;
        const f = indices.has(key)
          ? rig[ordinal]
          : ({ id: key, group: 'center', kind: 'spot', ledCount: 1, x: 0.5 } as const);
        const time = fixtureTiming(frame.cue.transition, mix, f, ordinal, rig.length || 1, c.parts);
        if (
          attr === 'pan' ||
          attr === 'tilt' ||
          attr === 'zoom' ||
          attr === 'gobo' ||
          attr === 'fixedGobo' ||
          attr === 'indexedGobo' || isNative(attr)
        )
          mix = poseClock(attr, time, mix);
        else {
          const lane =
            attr === 'color' || attr.endsWith(':color')
              ? 'color'
              : Number(c.to ?? 0) >= Number(c.from ?? 0)
                ? 'up'
                : 'down';
          mix = pixelClock(time, lane, Math.max(0, c.cell - 1), f.ledCount);
        }
      }
      const w = contribution(c, mix);
      if (!w) continue;
      const t = fraction(c, mix);
      const a = c.from ?? c.to!,
        b = c.to ?? c.from!;
      let value: string | number;
      if (typeof a === 'number') value = numberAt(c, mix);
      else if (attr === 'gobo' || attr === 'fixedGobo' || attr === 'indexedGobo') value = t < 0.5 ? a : b;
      else {
        const rhs = color(String(b));
        const rgb = color(a).map((v, i) => v + (rhs[i] - v) * t);
        const peak = Math.max(...rgb);
        value =
          '#' +
          rgb
            .map((v) =>
              Math.round((v * 255) / peak)
                .toString(16)
                .padStart(2, '0'),
            )
            .join('');
      }
      let row = result.get(key);
      if (!row) result.set(key, (row = new Map()));
      row.set(c.attr, { value, weight: w, stamp: c.stamp, index: c.source });
    }
  return result;
}

/** Resolve dimmers before chromaticity so a color-only bus cannot light a pixel,
 * and a separate level owner can reveal the same hue even over black. */
export function mixClaims(
  claims: Claim[],
  f: Fixture,
  ordinal: number,
  count: number,
  dest?: Float64Array,
  preview?: Aim,
  physical?: Aim,
  base?: TrackedLook,
) {
  const clocks = new Map<ExecutorFrame, Timing>();
  for (const c of claims) {
    const { frame } = c;
    if (frame.mix < 1 && frame.cue.transition && !clocks.has(frame))
      clocks.set(frame, fixtureTiming(frame.cue.transition, frame.mix, f, ordinal, count, c.parts));
  }
  for (const lane of ['level', 'color'] as const)
    for (const c of claims) {
      const { attr, frame, cell } = c;
      const time = clocks.get(frame);
      if (
        attr === 'pan' ||
        attr === 'tilt' ||
        attr === 'zoom' ||
        attr === 'gobo' ||
        attr === 'fixedGobo' ||
        attr === 'indexedGobo' || isNative(attr)
      ) {
        if (lane === 'color' || !preview || !physical) continue;
        const mix = poseClock(attr, time, frame.mix);
        const w = weight(c, mix);
        if (!w) continue;
        for (const aim of [preview, physical]) {
          if (isNative(attr)) {
            const start = aim.native?.[attr] ?? 0;
            aim.native = { ...aim.native, [attr]: start + (numberAt(c, mix) - start) * w };
          } else if (attr === 'fixedGobo' || attr === 'indexedGobo') {
            if (w >= 0.5) aim[attr] = String(fraction(c, mix) < 0.5 ? (c.from ?? c.to) : (c.to ?? c.from));
          } else if (attr === 'gobo') {
            if (w >= 0.5) {
              aim.gobo = (fraction(c, mix) < 0.5 ? (c.from ?? c.to) : (c.to ?? c.from)) as Aim['gobo'];
              aim.rotation = 0;
            }
          } else {
            const [key, target] = trackedAxis(f, attr, numberAt(c, mix));
            const start = aim[key] ?? lens(f);
            aim[key] = start + (target - start) * w;
          }
        }
        continue;
      }
      if (!dest || (attr !== lane && !attr.endsWith(':' + lane))) continue;
      const a = lane === 'color' ? color(String(c.from ?? c.to)) : undefined;
      const b = lane === 'color' ? color(String(c.to ?? c.from)) : undefined;
      const end = cell || f.ledCount;
      for (let k = cell ? cell - 1 : 0; k < end; k++) {
        if (c.excluded?.has(k + 1)) continue;
        const i = k * 3;
        const peak = Math.max(dest[i], dest[i + 1], dest[i + 2]);
        const rising = Number(c.to ?? 0) * 255 >= (c.from === undefined ? peak : Number(c.from) * 255);
        const mix = time
          ? pixelClock(time, lane === 'color' ? lane : rising ? 'up' : 'down', k, f.ledCount)
          : frame.mix;
        const w = weight(c, mix);
        if (!w) continue;
        if (!a || !b) {
          const level = peak + w * (numberAt(c, mix) * 255 - peak);
          if (peak) for (let j = i; j < i + 3; j++) dest[j] *= level / peak;
          else {
            const stored = base?.cells?.get(k + 1)?.color ?? base?.color;
            const ratios = stored && color(stored);
            for (let j = 0; j < 3; j++) dest[i + j] = level * (ratios ? ratios[j] : 1);
          }
        } else if (peak) {
          const t = fraction(c, mix);
          for (let j = 0; j < 3; j++) dest[i + j] += w * (peak * (a[j] + t * (b[j] - a[j])) - dest[i + j]);
          const scale = peak / Math.max(dest[i], dest[i + 1], dest[i + 2]);
          for (let j = i; j < i + 3; j++) dest[j] *= scale;
        }
      }
    }
}
