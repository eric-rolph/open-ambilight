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
import { finishClaims, type ClaimRecord, type ClaimTrace, type ClaimValue } from './claimTrace';

type Source = { value: NonNullable<Instruction['value']>; index: number; reclaimed?: number };
type Stack = Map<string, Map<Attribute, Source>>;
type Bus = NonNullable<ExecutorFrame['tracking']>;
type PixelOrigins = { weights: Float64Array; values: Float64Array };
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
  pixels?: PixelOrigins;
  rgb?: number[];
  source: number;
  reclaimed?: number;
  from?: Source['value'];
  to?: Source['value'];
  frame: ExecutorFrame;
  parts?: ReturnType<typeof compilePartClocks>;
};
const states = new WeakMap<
  readonly Cue[],
  { refs: Pick<Cue, 'tracking' | 'assert' | 'transition'>[]; endpoints: Map<number, Stack> }
>();

function endpoint(steps: readonly Cue[], step: number) {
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

/** The same claim used at playback, before faders or live actions. A stored
 * block can point back to a move and an Assert on different steps. */
export function playbackOrigin(steps: readonly Cue[], step: number, id: string, attr: Attribute): Readonly<Source> | undefined {
  if (!Number.isInteger(step) || !steps[step]) return;
  return endpoint(steps, step).get(id)?.get(attr);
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
        const origin = from &&
          (bus.origins?.get(id)?.get(attr) ?? (cell ? bus.origins?.get(id)?.get(field) : undefined));
        const source = (to ?? from!).index;
        const priorStep = bus.x.assertAll
          ? bus.prior
          : from && 'reclaimed' in from
            ? from.reclaimed
            : undefined;
        const priorStamp = from &&
          (origin?.stamp ?? bus.claim(priorStep ?? from.index, true, id, cell && !a?.has(attr) ? field : attr));
        const reclaimed = to && (bus.x.assertAll ? bus.step : to.reclaimed);
        const claim = to
          ? bus.claim(reclaimed ?? source, false, id, cell && !b?.has(attr) ? field : attr)
          : priorStamp!;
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
          pixels: origin?.pixels,
          rgb: origin?.rgb,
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
      if (!c.returning || !c.priorStamp || (c.bus.x.priorityClass === 'htp' && c.attr.endsWith(':level')))
        continue;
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
    // Only index exceptional cells. A newer fixture claim may leave a hole
    // for an older cell, or for a blanket from yet another playback.
    const cells = { level: new Map<number, Claim | undefined>(), color: new Map<number, Claim | undefined>() };
    function takeOver(c: Claim, lower: Claim) {
      c.takeoverLevel = typeof lower.to === 'number' ? lower.to : undefined;
      c.from = undefined;
      c.pixels = undefined;
      c.rgb = undefined;
      c.fromWeight = 0;
    }
    let split: Claim[] | undefined;
    for (const c of claims) {
      const peakDimmer = c.bus.x.priorityClass === 'htp' && (c.attr === 'level' || c.attr.endsWith(':level'));
      const old = !peakDimmer && c.priorStamp && c.to !== undefined && { ...c, stamp: c.priorStamp };
      const field = c.attr.endsWith('level') ? 'level' : 'color';
      const sparse = cells[field];
      const other = c.cell
        ? (sparse.has(c.cell) ? sparse.get(c.cell) : winners.get(field))
        : winners.get(c.attr);
      const taking = old && other && compare(other, old) > 0;
      if (c.cell) sparse.set(c.cell, c);
      else if (c.excluded) {
        for (const cell of c.excluded) if (!sparse.has(cell)) sparse.set(cell, other);
        for (const [cell, lower] of sparse) {
          if (c.excluded.has(cell)) continue;
          const localTake = old && lower && compare(lower, old) > 0;
          if (!old || (!!taking === !!localTake && (!localTake || lower === other))) {
            sparse.set(cell, c);
            continue;
          }
          c.excluded.add(cell);
          const local: Claim = { ...c, cell, attr: `cell:${cell}:${field}`, excluded: undefined };
          if (localTake) takeOver(local, lower!);
          (split ??= []).push(local);
          sparse.set(cell, local);
        }
      }
      if (taking) takeOver(c, other!);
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

function contribution(c: Claim, mix: number, k = 0) {
  const prior = c.pixels?.weights[k] ?? c.fromWeight ?? 1;
  return (c.from === undefined ? 0 : prior * (1 - mix)) + (c.to === undefined ? 0 : mix);
}
function weight(c: Claim, mix: number, k = 0) {
  // A dedicated intensity master leaves LTP color and motion fully in
  // control until the playback is released. Preserve legacy crossfaders.
  if (c.bus.x.priorityClass && c.attr !== 'level' && !c.attr.endsWith(':level'))
    return clamp(c.frame.envelope ?? 1) * contribution(c, mix, k);
  return clamp(c.frame.level) * contribution(c, mix, k);
}
function fraction(c: Claim, mix: number, k = 0) {
  return c.fromWeight === undefined || c.to === undefined ? mix : mix / (contribution(c, mix, k) || 1);
}
function numberAt(c: Claim, mix: number, k = 0) {
  const a = c.pixels?.values[k] ?? Number(c.from ?? c.to);
  return a + (Number(c.to ?? a) - a) * fraction(c, mix, k);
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
  attr: 'pan' | 'tilt' | 'zoom' | 'iris' | 'frost' | 'gobo' | GoboWheel | NativeLane,
  time: Timing | undefined,
  mix: number,
) {
  if (!time) return mix;
  if (isNative(attr)) return time.detail?.framing ?? time.beam;
  const lane = isWheel(attr) ? 'gobo' : attr;
  return time.detail?.[lane] ?? (lane === 'pan' || lane === 'tilt' ? time.position : time.beam);
}

// A spatial fade has no single outgoing level or color. Keep one compact
// snapshot per blanket, indexed by emitter, even if the next step introduces
// a local override. Color values stay in linear mixing space until output.
function capturePixels(c: Claim, time: Timing | undefined, count: number, hue: boolean): PixelOrigins {
  const weights = new Float64Array(count);
  const values = new Float64Array(count * (hue ? 3 : 1));
  const a = hue && (c.rgb ?? color(String(c.from ?? c.to)));
  const b = hue && color(String(c.to ?? c.from));
  for (let k = 0; k < count; k++) {
    const before = c.pixels?.values[k] ?? c.from ?? c.takeoverLevel ?? 0;
    const lane = hue ? 'color' : Number(c.to ?? 0) >= Number(before) ? 'up' : 'down';
    const mix = time ? pixelClock(time, lane, k, count) : c.frame.mix;
    weights[k] = contribution(c, mix, k);
    if (!a || !b) values[k] = numberAt(c, mix, k);
    else {
      const t = fraction(c, mix, k);
      for (let j = 0; j < 3; j++) {
        const left = c.pixels?.values[3 * k + j] ?? a[j];
        values[3 * k + j] = left + ((c.to === undefined ? left : b[j]) - left) * t;
      }
    }
  }
  return { weights, values };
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
      let pixels: PixelOrigins | undefined;
      const k = Math.max(0, c.cell - 1);
      if (frame.cue.transition || c.pixels) {
        const ordinal = indices.get(key) ?? 0;
        const f = indices.has(key)
          ? rig[ordinal]
          : ({ id: key, group: 'center', kind: 'spot', ledCount: 1, x: 0.5 } as const);
        const time = frame.cue.transition &&
          fixtureTiming(frame.cue.transition, mix, f, ordinal, rig.length || 1, c.parts);
        if (
          attr === 'pan' ||
          attr === 'tilt' ||
          attr === 'zoom' || attr === 'iris' || attr === 'frost' ||
          attr === 'gobo' ||
          isWheel(attr) ||
          isNative(attr)
        )
          mix = poseClock(attr, time, mix);
        else if (!c.cell && (time?.pixels || c.pixels)) {
          pixels = capturePixels(c, time, f.ledCount, attr === 'color');
        } else if (time) {
          const lane =
            attr === 'color' || attr.endsWith(':color')
              ? 'color'
              : Number(c.to ?? 0) >= Number(c.pixels?.values[k] ?? c.from ?? c.takeoverLevel ?? 0)
                ? 'up'
                : 'down';
          mix = pixelClock(time, lane, k, f.ledCount);
        }
      }
      // A wheel has a detent, never a partially owned slot. Retaining a
      // fractional weight advances the next snap before its halfway mark.
      const discrete = attr === 'gobo' || isWheel(attr);
      const w = discrete ? Number(weight(c, mix) >= 0.5) : contribution(c, mix, k);
      // Keep even a zero-weight cell when its own blanket would otherwise
      // fill the gap on an interrupted GO during a delay.
      if (!w && !c.cell && !pixels) continue;
      const t = fraction(c, mix, k);
      const a = c.from ?? c.to!,
        b = c.to ?? c.from!;
      let value: string | number;
      let rgb: number[] | undefined;
      if (typeof a === 'number') value = numberAt(c, mix, k);
      else if (discrete) value = t < 0.5 ? a : b;
      else {
        const rhs = color(String(b));
        // Keep the unnormalized floating-point mix alongside the inspector
        // swatch. Normalization before a soft crossfader can flash white.
        rgb = (c.rgb ?? color(a)).map((v, i) => {
          const left = c.pixels?.values[k * 3 + i] ?? v;
          return left + ((c.to === undefined ? left : rhs[i]) - left) * t;
        });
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
      row.set(c.attr, { value, weight: w, stamp: c.stamp, index: c.source, pixels, rgb });
    }
  return result;
}

function pixelValue(dest: Float64Array, i: number, lane:'level'|'color') {
  return lane === 'level' ? Math.max(dest[i],dest[i+1],dest[i+2])/255 : [dest[i],dest[i+1],dest[i+2]];
}

function poseValue(aim:Aim, f:Fixture, attr:'pan'|'tilt'|'zoom'|'iris'|'frost'|'gobo'|GoboWheel|NativeLane) {
  if (isNative(attr)) return aim.native?.[attr] ?? 0;
  if (isWheel(attr) || attr === 'gobo') return aim[attr] ?? null;
  if (attr === 'iris' || attr === 'frost') return aim[attr] ?? (attr === 'iris' ? 1 : 0);
  const [axis,sign] = trackedAxis(f,attr,1);
  // Undo the batten's world-axis mapping to report in the programmed axis.
  return sign * (aim[axis] ?? lens(f));
}

function observe(trace: ClaimTrace, id: string, c: Claim, lane: Attribute,
  mix: number, w:number, before: ClaimValue, k=0, excluded=false) {
  const { bus, attr, frame, stamp } = c;
  const level = lane === 'level';
  const mode = level && bus.x.priorityClass === 'htp' ? 'htp' : level && bus.x.hardLtp ? 'hard' :
    attr === 'gobo' || isWheel(attr) ? 'snap' : 'ltp';
  const envelope = clamp(frame.envelope ?? 1);
  const weight = !w ? 0 : mode === 'snap' ? Number(w >= .5) :
    mode === 'hard' || mode === 'htp' ? envelope * contribution(c,mix,k) : w;
  const inactive = !weight || (lane === 'color' && Array.isArray(before) && !before.some(Boolean));
  // A cell may be returning to the blanket with an intervening owner.
  // In that case the release belongs to the original cell at its old time.
  const outgoing = c.returning && c.to === undefined && bus.prior !== undefined;
  const held = bus.origins?.get(id);
  const prior = (key:Attribute) => bus.origins ? held?.get(key) : playbackOrigin(bus.x.steps,bus.prior!,id,key);
  const previous = c.from !== undefined && bus.prior !== undefined ? prior(attr) ?? prior(lane) : undefined;
  const index = outgoing && previous ? previous.index : c.source;
  const row = bus.x.steps[index]?.tracking?.[id];
  const sourceAttr = row?.[attr]?.value != null && (!c.returning || outgoing) ? attr : lane;
  const origin = row?.[sourceAttr];
  const frozen = c.pixels ? (level ? c.pixels.values[k] : Array.from(c.pixels.values.subarray(k*3,k*3+3)))
    : c.rgb?.slice();
  const result: ClaimRecord = {
    attr, lane, sourceAttr, slot:bus.x.slot, step:bus.step+1, sourceStep:index+1,
    ...(previous && {fromStep:previous.index+1}),
    ...(frame.phase && {phase:frame.phase}),
    ...(frozen!==undefined && {frozen}),
    ...(c.reclaimed!==undefined && !outgoing && {assertStep:c.reclaimed+1}),
    ...(stamp.action && {action:stamp.action}),
    ...(origin && {owner:origin.owner,kind:origin.kind,protected:!!origin.protected}),
    priority:bus.x.trackingPriority!, priorityClass:bus.x.priorityClass ?? 'normal', mode,
    at:stamp.at, serial:stamp.serial, mix, weight, envelope, master:clamp(frame.master ?? frame.level),
    ...(mode==='htp' && {bid:0}),
    ...(c.from!==undefined && {from:c.from}), ...(c.to!==undefined && {to:c.to}),
    before, after:before, status: excluded ? 'excluded' : inactive ? 'inactive' : 'winner',
    reason:excluded ? 'Separate claim for cell ' + trace.cell :
      !w ? (c.to===undefined ? 'Released' : 'No weight at this point in the fade') :
      !weight ? 'Below wheel snap threshold' : inactive ? 'No level to color' : '',
  };
  trace.claims.push(result);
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
  trace?: ClaimTrace,
) {
  const first = trace?.claims.length;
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
        attr === 'zoom' || attr === 'iris' || attr === 'frost' ||
        attr === 'gobo' ||
        isWheel(attr) ||
        isNative(attr)
      ) {
        if (lane === 'color' || !preview || !physical) continue;
        const mix = poseClock(attr, time, frame.mix);
        const w = weight(c, mix);
        const record = trace && observe(trace, f.id, c, attr, mix, w, poseValue(physical, f, attr));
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
          } else if (attr === 'iris' || attr === 'frost') {
            const start = aim[attr] ?? (attr === 'iris' ? 1 : 0);
            aim[attr] = start + (numberAt(c, mix) - start) * w;
          } else {
            const [key, target] = trackedAxis(f, attr, numberAt(c, mix));
            const start = aim[key] ?? lens(f);
            aim[key] = start + (target - start) * w;
          }
        }
        if (record) record.after = poseValue(physical, f, attr);
        continue;
      }
      if (!dest || (attr !== lane && !attr.endsWith(':' + lane))) continue;
      const a = lane === 'color' ? (c.rgb ?? color(String(c.from ?? c.to))) : undefined;
      const b = lane === 'color' ? color(String(c.to ?? c.from)) : undefined;
      const end = cell || f.ledCount;
      if (trace && c.excluded?.has(trace.cell)) {
        const k = trace.cell - 1;
        observe(trace, f.id, c, lane, frame.mix, 0, pixelValue(dest, k*3, lane), k, true);
      }
      for (let k = cell ? cell - 1 : 0; k < end; k++) {
        if (c.excluded?.has(k + 1)) continue;
        const i = k * 3;
        const peak = Math.max(dest[i], dest[i + 1], dest[i + 2]);
        const origin =
          c.pixels?.values[k] ?? c.from ?? c.takeoverLevel ?? (c.bus.x.priorityClass === 'htp' ? 0 : peak / 255);
        const rising = Number(c.to ?? 0) >= Number(origin);
        const mix = time
          ? pixelClock(time, lane === 'color' ? lane : rising ? 'up' : 'down', k, f.ledCount)
          : frame.mix;
        const w = weight(c, mix, k);
        const record = trace && trace.cell === k+1 &&
          observe(trace, f.id, c, lane, mix, w, pixelValue(dest, i, lane), k);
        if (!w) continue;
        if (!a || !b) {
          const mode = c.bus.x.priorityClass;
          const target = numberAt(c, mix, k) * 255;
          let level = peak + w * (target - peak);
          if (mode === 'htp' && htp) {
            // Retain the lower look during attack/release only. Track
            // coverage separately so two half-masters don't add together.
            if (!htp[i + 1]) htp[i] = peak;
            const envelope = clamp(frame.envelope ?? 1) * contribution(c, mix, k);
            htp[i + 1] = Math.max(htp[i + 1], envelope);
            htp[i + 2] = Math.max(htp[i + 2], w * target);
            if (record) record.bid = w * target / 255;
            level = htp[i] * (1 - htp[i + 1]) + htp[i + 2];
          } else if (c.bus.x.hardLtp) {
            const envelope = clamp(frame.envelope ?? 1) * contribution(c, mix, k);
            level = peak + envelope * (target * clamp(frame.master ?? frame.level) - peak);
          }
          if (peak) for (let j = i; j < i + 3; j++) dest[j] *= level / peak;
          else {
            const stored = base?.cells?.get(k + 1)?.color ?? base?.color;
            const ratios = stored && color(stored);
            for (let j = 0; j < 3; j++) dest[i + j] = level * (ratios ? ratios[j] : 1);
          }
        } else if (peak) {
          const t = fraction(c, mix, k);
          for (let j = 0; j < 3; j++) {
            const left = c.pixels?.values[i + j] ?? a[j];
            const target = c.to === undefined ? left : left + t * (b[j] - left);
            dest[i + j] += w * (peak * target - dest[i + j]);
          }
          const scale = peak / Math.max(dest[i], dest[i + 1], dest[i + 2]);
          for (let j = i; j < i + 3; j++) dest[j] *= scale;
        }
        if (record) record.after = pixelValue(dest, i, lane);
      }
    }
  if (trace) finishClaims(trace.claims, first!);
}
