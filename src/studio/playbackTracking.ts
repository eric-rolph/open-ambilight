import { isWheel, type GoboWheel } from './goboSlots';
import type { ClaimStamp, ExecutorFrame, InterruptedMoves } from './executors';
import type { Aim } from './heads';
import { isNative, type NativeLane } from './nativeFrame';
import { lens } from './heads';
import { trackedAxis } from './fixtureAxis';
import { clamp, type Cue, type Fixture } from './model';
import { rowAttributes, type Attribute, type Instruction, type TrackedLook } from './tracking';
import { compilePartClocks, fixtureTiming, progress, waveRank } from './transition';
import { asserted, priorityRank } from './playbackRules';

type Source = { value: NonNullable<Instruction['value']>; index: number; reclaimed?: number };
type Stack = Map<string, Map<Attribute, Source>>;
type Bus = NonNullable<ExecutorFrame['tracking']>;
type Claim = {
  bus: Bus;
  attr: Attribute;
  cell: number;
  stamp: ClaimStamp;
  priorStamp?: ClaimStamp;
  takeoverLevel?: number;
  returning?: boolean;
  excluded?: Set<number>;
  fromWeight?: number;
  source: number;
  reclaimed?: number;
  from?: Source['value'];
  to?: Source['value'];
  frame: ExecutorFrame;
  parts?: ReturnType<typeof compilePartClocks>;
};
const states = new WeakMap<
  Cue[],
  { refs: Pick<Cue, 'tracking' | 'assert' | 'transition'>[]; endpoints: Map<number, Stack> }
>();

function endpoint(steps: Cue[], step: number) {
  let cache = states.get(steps);
  if (
    !cache ||
    cache.refs.length !== steps.length ||
    steps.some((s, i) => {
      const r = cache!.refs[i];
      return s.tracking !== r.tracking || s.assert !== r.assert || s.transition !== r.transition;
    })
  ) {
    cache = {
      refs: steps.map(({ tracking, assert, transition }) => ({ tracking, assert, transition })),
      endpoints: new Map(),
    };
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
    // Keep the move's source for editing and a separate ownership timestamp.
    // A stored Assert has no value of its own and cannot resurrect a release.
    if (steps[i].assert)
      for (const [id, row] of stack)
        for (const [attr, source] of row) if (asserted(steps[i], id, attr)) source.reclaimed = i;
  }
  if (cache.endpoints.size >= 4) cache.endpoints.delete(cache.endpoints.keys().next().value!);
  cache.endpoints.set(step, stack);
  return stack;
}

function compare(a: Claim, b: Claim) {
  return (
    priorityRank(a.bus.x) - priorityRank(b.bus.x) ||
    (a.bus.x.priorityClass === 'htp' || a.bus.x.priorityClass === 'swap' || a.bus.x.priorityClass === 'super'
      ? 0
      : a.bus.x.trackingPriority! - b.bus.x.trackingPriority!) ||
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
        const priorStep = bus.x.assertAll
          ? bus.prior
          : from && 'reclaimed' in from
            ? from.reclaimed
            : undefined;
        const priorStamp = from && (origin?.stamp ?? bus.claim(priorStep ?? from.index, true));
        const reclaimed = to && (bus.x.assertAll ? bus.step : to.reclaimed);
        const claim = to ? bus.claim(reclaimed ?? source, false) : priorStamp!;
        const raised = (attr === 'level' || attr.endsWith(':level')) && bus.raised;
        const effective = (stamp: ClaimStamp) =>
          raised && (raised.at > stamp.at || (raised.at === stamp.at && raised.serial > stamp.serial))
            ? raised
            : stamp;
        list.push({
          bus,
          attr,
          source,
          reclaimed,
          stamp: effective(claim),
          frame,
          parts,
          cell,
          priorStamp: priorStamp && effective(priorStamp),
          returning: !!cell && !!a?.get(attr) && !b?.get(attr) && !!to,
          fromWeight: origin?.weight,
          excluded: attr === 'color' || attr === 'level' ? reserved[attr] : undefined,
          from: from?.value,
          to: to?.value,
        });
      }
    }
  }
  for (const claims of out.values()) {
    // Returning a cell to the blanket can expose an intermediate owner.
    // Fade the outgoing cell over that owner at its old precedence.
    for (const c of claims) {
      if (!c.returning || !c.priorStamp || c.bus.x.priorityClass === 'htp') continue;
      const own = { ...c, stamp: c.priorStamp };
      const field = c.attr.endsWith(':level') ? 'level' : 'color';
      if (
        claims.some(
          (other) =>
            other.bus !== c.bus &&
            (other.attr === c.attr || (other.attr === field && !other.excluded?.has(c.cell))) &&
            compare(other, c) > 0 &&
            compare(own, other) > 0,
        )
      ) {
        c.stamp = c.priorStamp;
        c.to = undefined;
      }
    }
    claims.sort(compare);
    // A newly winning move fades up through the visible lower owner, not
    // from this sequence's previously hidden target.
    const winners = new Map<Attribute, Claim>();
    let split: Claim[] | undefined;
    for (const c of claims) {
      const peakDimmer = c.bus.x.priorityClass === 'htp' && (c.attr === 'level' || c.attr.endsWith(':level'));
      if (!peakDimmer && c.priorStamp && c.to !== undefined) {
        const old = { ...c, stamp: c.priorStamp };
        const other = winners.get(c.attr);
        const parent = c.cell && winners.get(c.attr.endsWith('level') ? 'level' : 'color');
        if (
          (other && compare(other, old) > 0) ||
          (parent && !parent.excluded?.has(c.cell) && compare(parent, old) > 0)
        ) {
          const lower =
            parent && !parent.excluded?.has(c.cell) && (!other || compare(parent, other) > 0)
              ? parent
              : other;
          if (lower && typeof lower.to === 'number') c.takeoverLevel = lower.to;
          c.from = undefined;
          c.fromWeight = 0;
        } else if (c.attr === 'level' || c.attr === 'color') {
          // A broad Assert may take just a few pixels back from another
          // playback. Keep every uncontested pixel on its own old value.
          for (const child of winners.values()) {
            if (
              !child.cell ||
              !child.attr.endsWith(':' + c.attr) ||
              c.excluded!.has(child.cell) ||
              compare(child, old) <= 0
            )
              continue;
            c.excluded!.add(child.cell);
            const local = {
              ...c,
              cell: child.cell,
              attr: child.attr,
              excluded: undefined,
              from: undefined,
              fromWeight: 0,
              takeoverLevel: typeof child.to === 'number' ? child.to : undefined,
            };
            (split ??= []).push(local);
            winners.set(local.attr, local);
          }
        }
      }
      winners.set(c.attr, c);
    }
    if (split) {
      for (const local of split) claims.push(local);
      claims.sort(compare);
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
  // A dedicated intensity master leaves LTP color and motion fully in
  // control until the playback is released. Preserve legacy crossfaders.
  if (c.bus.x.priorityClass && c.attr !== 'level' && !c.attr.endsWith(':level'))
    return clamp(c.frame.envelope ?? 1) * contribution(c, mix);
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
  attr: 'pan' | 'tilt' | 'zoom' | 'gobo' | GoboWheel | NativeLane,
  time: Timing | undefined,
  mix: number,
) {
  if (!time) return mix;
  if (isNative(attr)) return time.detail?.framing ?? time.beam;
  const lane = isWheel(attr) ? 'gobo' : attr;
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
          isWheel(attr) ||
          isNative(attr)
        )
          mix = poseClock(attr, time, mix);
        else {
          const lane =
            attr === 'color' || attr.endsWith(':color')
              ? 'color'
              : Number(c.to ?? 0) >= Number(c.from ?? c.takeoverLevel ?? 0)
                ? 'up'
                : 'down';
          mix = pixelClock(time, lane, Math.max(0, c.cell - 1), f.ledCount);
        }
      }
      const w = contribution(c, mix);
      // Keep even a zero-weight cell when its own blanket would otherwise
      // fill the gap on an interrupted GO during a delay.
      if (!w && !c.cell) continue;
      const t = fraction(c, mix);
      const a = c.from ?? c.to!,
        b = c.to ?? c.from!;
      let value: string | number;
      if (typeof a === 'number') value = numberAt(c, mix);
      else if (attr === 'gobo' || isWheel(attr)) value = t < 0.5 ? a : b;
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
  // HTP compares dimmers per emitter after master scaling. Its other
  // parameters remain independent, latest-wins claims.
  const htp =
    dest && claims.some((c) => c.bus.x.priorityClass === 'htp')
      ? new Float64Array(f.ledCount * 3)
      : undefined;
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
        isWheel(attr) ||
        isNative(attr)
      ) {
        if (lane === 'color' || !preview || !physical) continue;
        const mix = poseClock(attr, time, frame.mix);
        const w = weight(c, mix);
        if (!w) continue;
        for (const aim of [preview, physical]) {
          if (isNative(attr)) {
            const start = aim.native?.[attr] ?? 0;
            aim.native = { ...aim.native, [attr]: start + (numberAt(c, mix) - start) * w };
          } else if (isWheel(attr)) {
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
        const origin = c.from ?? c.takeoverLevel ?? (c.bus.x.priorityClass === 'htp' ? 0 : peak / 255);
        const rising = Number(c.to ?? 0) >= Number(origin);
        const mix = time
          ? pixelClock(time, lane === 'color' ? lane : rising ? 'up' : 'down', k, f.ledCount)
          : frame.mix;
        const w = weight(c, mix);
        if (!w) continue;
        if (!a || !b) {
          const mode = c.bus.x.priorityClass;
          const target = numberAt(c, mix) * 255;
          let level = peak + w * (target - peak);
          if (mode === 'htp' && htp) {
            // Retain the lower look during attack/release only. Track
            // coverage separately so two half-masters don't add together.
            if (!htp[i + 1]) htp[i] = peak;
            const envelope = clamp(frame.envelope ?? 1) * contribution(c, mix);
            htp[i + 1] = Math.max(htp[i + 1], envelope);
            htp[i + 2] = Math.max(htp[i + 2], w * target);
            level = htp[i] * (1 - htp[i + 1]) + htp[i + 2];
          } else if (c.bus.x.hardLtp) {
            const envelope = clamp(frame.envelope ?? 1) * contribution(c, mix);
            level = peak + envelope * (target * clamp(frame.master ?? frame.level) - peak);
          }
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
