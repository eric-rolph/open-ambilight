import type { Patch, PatchRow } from './patch';
import type { Show } from './model';
import type { Frame } from './engine';
import { paintConsole } from './consoleInput';
import { receiveRig } from './virtualRig';
import { rateAxes } from './fixtureRates';
import { accentLabels } from './rigAccents';
import type { Aim } from './heads';

export const faultLabels = {
  hold: 'Hold last universe',
  lost: 'Universe goes dark',
  offline: 'Fixture loses power',
  stuck: 'Frozen motor',
  channel: 'Stuck DMX slot',
  delay: 'Late universe',
};
export type FaultKind = keyof typeof faultLabels;
export type LabFault = {
  kind: FaultKind;
  start: number;
  duration: number;
  universe: number;
  fixture: number;
  channel: number;
  value: number;
  delay: number;
  onMotion?: boolean;
};
export function spansOf(row: PatchRow) {
  const width = row.custom ? row.channels : row.channels / row.fixture.ledCount;
  return row.spans.map((s) => ({
    u: s.universe,
    start: s.channel,
    end: s.channel + s.count * width - 1,
    offset: s.offset,
  }));
}
export function faultScope(patch: Patch, f: LabFault, total: number) {
  if (
    !Object.hasOwn(faultLabels, f.kind) ||
    !Number.isInteger(f.start) ||
    f.start < 1 ||
    f.start >= total ||
    !Number.isInteger(f.duration) ||
    f.duration < 1 ||
    f.duration > 2400 ||
    f.duration + f.start >= total
  )
    throw Error(
      'Leave at least one healthy frame before and after each fault. Use a duration of 25 ms to 60 s.',
    );
  if (
    !Number.isInteger(f.fixture) ||
    !Number.isInteger(f.universe) ||
    !Number.isInteger(f.channel) ||
    f.channel < 1 ||
    f.channel > 512 ||
    !Number.isInteger(f.value) ||
    f.value < 0 ||
    f.value > 255 ||
    !Number.isInteger(f.delay) ||
    f.delay < 1 ||
    f.delay > 200
  )
    throw Error('Check fault target, DMX byte and delay (1–200 frames).');
  const single = f.kind === 'stuck' || f.kind === 'offline';
  const rows = patch.rows.filter(
    (row, i) =>
      row.fixture.enabled &&
      (single
        ? i === f.fixture - 1
        : spansOf(row).some(
            (s) =>
              s.u === f.universe && (f.kind !== 'channel' || (f.channel >= s.start && f.channel <= s.end)),
          )),
  );
  if (!rows.length) throw Error('Select a patched, enabled target. Check fixture, universe and slot.');
  const axes = rateAxes(rows[0].fixture);
  if (f.kind === 'stuck' && !(axes.pan || axes.tilt))
    throw Error('Choose a fixture with mapped pan or tilt for a motor fault.');
  return rows;
}

export const levelOf = (rgb: Uint8Array) => {
  let sum = 0;
  for (let i = 0; i < rgb.length; i += 3) sum += Math.max(rgb[i], rgb[i + 1], rgb[i + 2]);
  return sum / (85 * rgb.length);
};

// Compare decoded controls, not raw DMX deltas. A shutter change can also
// release duration, and aliases on the same chart can decode identically.
function changedAccents(a: Aim, b: Aim, changed: string[]) {
  if (a.panSpin !== b.panSpin) changed.push(accentLabels.panSpin);
  if (a.tiltSpin !== b.tiltSpin) changed.push(accentLabels.tiltSpin);
  if (a.strobe?.mode !== b.strobe?.mode || a.strobe?.rate !== b.strobe?.rate)
    changed.push(accentLabels.strobe);
  if (a.strobe?.duty !== b.strobe?.duty) changed.push(accentLabels.strobeDuration);
  if (a.strobeTube !== b.strobeTube) changed.push(accentLabels.beamDimmer);
}

// Failure is injected into a separate receiver for exactly the affected rows.
// No corrupt frame is returned to the player or exposed to an output transport.
export function faultProbe(show: Show, patch: Patch, spec: LabFault, total: number) {
  const f = { ...spec };
  const rows = faultScope(patch, f, total);
  const subset = { ...patch, rows };
  const frame: Frame = { aim: new Map(), rgb: new Map() };
  const rx = { records: new Map<number, { slots: Uint8Array; expires: number }>() };
  const neutral = { ...show, master: 1, levels: { ...show.levels } };
  for (const r of rows) neutral.levels[r.fixture.group] = 1;
  const at = 10 + 514 * patch.universes.indexOf(f.universe);
  const single = f.kind === 'stuck' || f.kind === 'offline';
  let end = f.start + f.duration;
  let pending = f.kind === 'stuck' && !!f.onMotion;
  const history = new Map<number, Uint8Array>();
  const errors: { tick: number; count: number; delta: number }[] = [];
  const accentSamples = new Map<string, number>();
  const accents: string[] = [];
  const affected = new Map<
    string,
    { fixture: string; firstMs: number; peakColorError: number; aimError: number; accents: string[] }
  >();
  let failureFrames = 0,
    changedSlots = 0,
    first = -1,
    last = -1,
    recovered = -1,
    worstLevel = 0,
    maxAffected = 0,
    undecoded = 0;
  const unresolved = new Map<string, string>();
  let frozen: { pan: number; tilt: number } | undefined;
  return {
    sample(tick: number, wire: Uint8Array, clean: Frame) {
      if (pending) {
        const { pan, tilt } = clean.aim.get(rows[0].id)!;
        if (!frozen || tick + f.duration >= total || (pan === frozen.pan && tilt === frozen.tilt)) {
          frozen = { pan, tilt };
          return;
        }
        pending = false;
        f.start = tick;
        end = tick + f.duration;
      }
      if (tick < f.start - (f.kind === 'delay' ? f.delay : 1) || tick > end) return;
      if (tick === f.start - 1 && f.kind === 'stuck') {
        const { pan, tilt } = clean.aim.get(rows[0].id)!;
        frozen = { pan, tilt };
      }
      if (f.kind === 'delay' || (f.kind === 'hold' && tick === f.start - 1)) {
        history.set(tick, wire.slice(at, at + 512));
        if (f.kind === 'delay') history.delete(tick - f.delay - 1);
      }
      if (tick < f.start) return;
      const fault = tick < end;
      receiveRig(wire, patch, rx);
      if (fault && !single) {
        const port = rx.records.get(f.universe)!;
        const slots = port.slots;
        if (f.kind === 'lost') rx.records.delete(f.universe);
        if (f.kind === 'channel') {
          port.slots = slots.slice();
          port.slots[f.channel - 1] = f.value;
        }
        if (f.kind === 'hold' || f.kind === 'delay')
          port.slots = history.get(f.kind === 'delay' ? tick - f.delay : f.start - 1) ?? new Uint8Array(512);
        for (let i = 0; i < 512; i++)
          if (slots[i] !== (f.kind === 'lost' ? 0 : port.slots[i])) changedSlots++;
      }
      paintConsole(frame, rx, 0, subset, neutral, false, undefined, unresolved);
      if (fault && f.kind === 'offline') frame.rgb.get(rows[0].id)!.fill(0);
      if (fault && f.kind === 'stuck') Object.assign(frame.aim.get(rows[0].id)!, frozen);
      let delta = 0,
        count = 0;
      for (const row of rows) {
        const id = row.id;
        const a = clean.rgb.get(id)!,
          b = frame.rgb.get(id)!;
        const p = clean.aim.get(id)!,
          q = frame.aim.get(id)!;
        let rgb = 0;
        for (let j = 0; j < a.length; j++) rgb = Math.max(rgb, Math.abs(a[j] - b[j]));
        const angle =
          fault && f.kind === 'lost' ? 0 : Math.max(Math.abs(p.pan - q.pan), Math.abs(p.tilt - q.tilt));
        const connected = !fault || (f.kind !== 'lost' && f.kind !== 'offline');
        // No reliable control readback is available for an offline or
        // undecodable unit. Keep counting raw bytes and undecoded frames.
        accents.length = 0;
        if (connected && !unresolved.has(id)) changedAccents(p, q, accents);
        const extra = connected &&
          (p.zoom !== q.zoom ||
            p.frost !== q.frost ||
            p.iris !== q.iris ||
            p.focusDistance !== q.focusDistance ||
            p.prism1 !== q.prism1 ||
            p.prism2 !== q.prism2 ||
            p.indexedGobo !== q.indexedGobo ||
            p.fixedGobo !== q.fixedGobo ||
            p.secondGobo !== q.secondGobo ||
            JSON.stringify(p.native) !== JSON.stringify(q.native) ||
            JSON.stringify(p.framing) !== JSON.stringify(q.framing));
        if (!rgb && !angle && !extra && !accents.length && !unresolved.has(id)) continue;
        count++;
        if (unresolved.has(id)) undecoded++;
        delta += levelOf(b) - levelOf(a);
        const prior = affected.get(id) ?? {
          fixture: row.fixture.name,
          firstMs: tick * 25,
          peakColorError: 0,
          aimError: 0,
          accents: [],
        };
        for (const control of accents) {
          accentSamples.set(control, (accentSamples.get(control) ?? 0) + 1);
          if (!prior.accents.includes(control)) prior.accents.push(control);
        }
        prior.peakColorError = Math.max(prior.peakColorError, rgb);
        prior.aimError = Math.max(prior.aimError, angle);
        affected.set(id, prior);
      }
      if (count) {
        errors.push({ tick, count, delta });
        if (first < 0) first = tick;
        last = tick;
        failureFrames++;
        maxAffected = Math.max(maxAffected, count);
      } else if (!fault) recovered = tick;
      worstLevel = Math.max(worstLevel, Math.abs(delta) / rows.length);
      return { delta, count };
    },
    finish() {
      const target = single
        ? '#' + f.fixture + ' ' + rows[0].fixture.name
        : 'U' + f.universe + (f.kind === 'channel' ? '.' + f.channel + ' = ' + f.value : '');
      return {
        errors,
        fault: f,
        target,
        triggered: !pending,
        exposed: rows.length,
        affected: affected.size,
        maxAffected,
        firstMs: first < 0 ? null : first * 25,
        lastMs: last < 0 ? null : last * 25,
        rejoinedMs: recovered < 0 ? null : recovered * 25,
        failureFrames,
        changedSlots,
        accents: Array.from(accentSamples, ([control, samples]) => ({ control, samples })),
        undecoded,
        worstLevel,
        examples: [...affected.values()].slice(0, 20),
      };
    },
  };
}
