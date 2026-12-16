import type { LabFrames } from './labFrames';
import { callNumber } from './callNumbers';
import { cycleMs } from './rigTiming';
import { buildPatch, type Patch } from './patch';
import { compareMeter } from './labMeter';
import { channelState } from './controlPatch';
import type { Show } from './model';
import { createShow } from './presets';
import { activePhotometry, photometricReading, referencePhotometry } from './photometry';
import { productionNightfall } from './nightfallRig';
import { recordingMap, recordingHash, recordingLength } from './nightfallRecording';
import { rehearseRig, type RigInput } from './virtualRig';
import { compareCapture, type LabCapture } from './labCapture';
import { faultProbe, type LabFault, levelOf, spansOf } from './labFaults';
import { runTouringVectors } from './touringVectors';
import { hasMotor } from './fixtureRates';

export const labRigs = {
  current: 'Current show',
  extended: 'Nightfall · Red Rocks',
  compact: 'Nightfall · Compact tour',
  theatre: 'School theatre',
  strip120: '120-pixel strip',
  wall: '200,000-pixel wall',
};
export type LabRig = keyof typeof labRigs;
export type LabRequest = {
  input: RigInput;
  faults: LabFault[];
  capture?: LabCapture;
  meterCsv?: string;
  markers?: unknown;
};
export function exampleInput(key: Exclude<LabRig, 'current'>): RigInput {
  if (!Object.hasOwn(labRigs, key)) throw Error('Choose an available rehearsal rig.');
  const tour = key === 'extended' || key === 'compact';
  const show = tour ? productionNightfall(key === 'compact', 'redrocks') : createShow(key);
  // Limit this stress fixture to an eight-second transition on a full, unscaled patch.
  if (key === 'wall') {
    show.cues = show.cues.slice(0, 2);
    show.cues[1].time = 4;
    show.duration = 8;
  }
  return { plan: { show, mode: 'timeline', sensitivity: 1, audio: tour ? 'clock' : 'nightfall' } };
}

export function defaultFaults(show: Show, patch: Patch) {
  const unit =
    patch.rows.find((r) => r.fixture.enabled && hasMotor(r.fixture)) ??
    patch.rows.find((r) => r.fixture.enabled);
  if (!unit) return [];
  const frames = Math.ceil(show.duration * 40);
  const start = Math.min(
    frames - 4,
    Math.max(
      1,
      Math.ceil(
        40 *
          (show.cues.find((q) => q.time >= Math.min(30, show.duration * 0.3))?.time ?? show.duration * 0.5),
      ),
    ),
  );
  const n = Math.min(frames - start - 1, 20);
  const base: LabFault = {
    kind: 'hold',
    start,
    duration: n,
    universe: unit.fixture.dmxUniverse,
    fixture: patch.rows.indexOf(unit) + 1,
    channel: unit.fixture.dmxChannel,
    value: 0,
    delay: 4,
  };
  const tests: LabFault[] = [
    base,
    { ...base, kind: 'lost' },
    { ...base, kind: 'offline' },
    { ...base, kind: 'delay' },
  ];
  if (hasMotor(unit.fixture)) tests.push({ ...base, kind: 'stuck', onMotion: true });
  return tests;
}

export function labChannelState(row: Patch['rows'][number], slot: number) {
  const m = row.custom;
  if (!m) return 'mapped';
  return channelState(m.mode.channels[slot], !!(
    m.drives?.has(slot) || m.wheels?.has(slot) ||
    m.optics.some(o => o.slot === slot || o.fine === slot)
  ));
}

export function labCoverage(p: Patch) {
  const banks = new Map<
    string,
    {
      label: string;
      catalog?: string;
      units: number;
      profiled: boolean;
      slots: number;
      unmapped: number;
      held: number;
      mapped: number;
      fixed: number;
      disabled: number;
      calibrated: number;
      motionMeasured: number;
      examples: string[];
      declaredFunctions: number;
    }
  >();
  for (const r of p.rows) {
    const f = r.fixture,
      m = r.custom?.mode;
    const label = m ? [m.manufacturer, m.name, m.mode].join(' · ') : 'Generic · ' + f.profile;
    const key = JSON.stringify([label, m?.catalog, m?.channels]);
    let b = banks.get(key);
    if (!b) {
      const states = m?.channels.map((_, i) => labChannelState(r, i)) ?? [];
      const off = m?.channels.flatMap((c, i) => (states[i] === 'off' ? [i + 1 + ' ' + c.name] : [])) ?? [];
      b = {
        label,
        catalog: m?.catalog,
        units: 0,
        profiled: !!m,
        slots: 0,
        unmapped: off.length,
        fixed: states.filter((s) => s === 'fixed').length,
        held: states.filter((s) => s === 'held').length,
        mapped: 0,
        disabled: 0,
        calibrated: 0,
        motionMeasured: 0,
        examples: off,
        declaredFunctions: m?.fidelity?.channels.reduce((n, c) => n + c.functions.length, 0) ?? 0,
      };
      banks.set(key, b);
    }
    b.units++;
    b.mapped += r.channels - b.fixed - b.held - b.unmapped;
    b.slots += r.channels;
    if (!f.enabled) b.disabled++;
    if (activePhotometry(f)) b.calibrated++;
    if (f.panRate || f.tiltRate) b.motionMeasured++;
  }
  return [...banks.values()];
}

function cueMeter(name: string, time: number) {
  return {
    name,
    time,
    firstMs: -1,
    lateMs: 0,
    mean: 0,
    peak: 0,
    peakMs: -1,
    first100: 0,
    firstCount: 0,
    lit: 0,
    frames: 0,
    exceeded: 0,
    maxMs: 0,
    attack: 0,
    music: 0,
    hash: 2166136261,
    swatch: '#000000',
  };
}
const hex = (value: number) => Math.min(255, Math.round(value)).toString(16).padStart(2, '0');
export type MusicalMarker = {
  time: number;
  scene: 'drop' | 'finale' | 'suspense' | 'breakdown' | 'accent';
  reason: string;
};
export function validateMarkers(value: unknown, duration: number): MusicalMarker[] {
  if (!Array.isArray(value) || !value.length || value.length > 512)
    throw Error('Use a JSON array of 1–512 musical markers.');
  return value.map((m, i) => {
    if (
      !Number.isFinite(m?.time) ||
      m.time <= 0 ||
      m.time >= duration ||
      (i > 0 && m.time <= value[i - 1].time) ||
      !['drop', 'finale', 'suspense', 'breakdown', 'accent'].includes(m.scene) ||
      typeof m.reason !== 'string' ||
      !m.reason.trim() ||
      m.reason.length > 200
    )
      throw Error(
        'Check time, scene and reason for musical marker ' +
          (i + 1) +
          '. Use ascending seconds inside the show.',
      );
    return { time: m.time, scene: m.scene, reason: m.reason };
  });
}
export function musicCheck(show: Show, measured: boolean, levels: Float32Array, markers?: MusicalMarker[]) {
  // Use independent, recording-relative markers. Moving or deleting a cue
  // cannot move the musical reference or remove it from the audit.
  if (!measured && !markers) return [];
  const events =
    markers ??
    recordingMap(false).moments.filter((m) => ['drop', 'finale', 'breakdown', 'suspense'].includes(m.scene));
  return events.map((m) => {
    const t = Math.ceil(m.time * 40);
    const index = show.cues.reduce(
      (best, q, i) => (Math.abs(q.time - m.time) < Math.abs(show.cues[best].time - m.time) ? i : best),
      0,
    );
    const slipMs = Math.round((show.cues[index].time - m.time) * 1000);
    const before = levels.slice(Math.max(0, t - 7), t);
    const after = levels.slice(t, t + 8);
    const mean = (samples: Float32Array) => samples.reduce((a, b) => a + b, 0) / (samples.length || 1);
    const difference = mean(after) - mean(before);
    const rise = m.scene === 'drop' || m.scene === 'finale' || m.scene === 'accent';
    const issue =
      Math.abs(slipMs) > 50
        ? 'No cue within 50 ms'
        : !after.length || !before.length
          ? 'Missing window'
          : rise && Math.max(...after) < 0.015
            ? 'Release stays dark'
            : rise && difference < 0.015
              ? 'Weak intensity lift'
              : m.scene === 'suspense' && difference > 0
                ? 'Suspension brightens'
                : m.scene === 'breakdown' && difference > 0.015
                  ? 'Breakdown brightens'
                  : '';
    return {
      time: m.time,
      scene: m.scene,
      reason: m.reason,
      cue: index + 1,
      slipMs,
      prior: mean(before),
      following: mean(after),
      difference,
      issue,
    };
  });
}

export function runLab(
  { input, faults, capture, meterCsv, markers }: LabRequest,
  progress?: (x: number) => void,
  frames?: LabFrames,
) {
  const { show } = input.plan;
  const custom = markers === undefined ? undefined : validateMarkers(markers, show.duration);
  if (input.plan.mode !== 'timeline') throw Error('The lab requires timeline playback.');
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error(patch.errors[0]);
  const total = Math.ceil(show.duration * 40);
  const active = patch.rows.filter((r) => r.fixture.enabled);
  if (!active.length) throw Error('Enable a fixture before running the test.');
  if (faults.length > 8) throw Error('Use at most eight independent faults per run.');
  const probes = faults.map((f) => faultProbe(show, patch, f, total));
  const observed = capture && compareCapture(capture, total, patch);
  const measured = show.beatSha256 === recordingHash && Math.abs(recordingLength - show.duration) < 0.001;
  const meters = show.cues.map((q) => cueMeter(q.name, q.time));
  const bins = Math.min(720, total);
  const trace = Array.from({ length: bins }, () => ({
    level: 0,
    audio: 0,
    attack: 0,
    cpu: 0,
    disturbance: 0,
  }));
  const levels = new Float32Array(total);
  const units = patch.rows.map((r, i) => ({
    number: i + 1,
    id: r.id,
    name: r.fixture.name,
    group: r.fixture.group,
    enabled: r.fixture.enabled,
    spans: spansOf(r).map(({ u, start, end }) => ({ u, start, end })),
    peak: 0,
    lit: 0,
    first: -1,
    maxStep: 0,
    maxStepMs: 0,
  }));
  const motion = patch.rows.map((r) => (hasMotor(r.fixture) ? { pan: NaN, tilt: NaN } : undefined));
  const firstSlots = new Uint8Array(patch.universes.length * 512);
  const varied = new Uint8Array(firstSlots.length);
  const vectorTests = runTouringVectors();
  const banks = labCoverage(patch);
  const meter = meterCsv === undefined ? undefined : compareMeter(show, meterCsv);
  const result = rehearseRig(
    input,
    progress,
    undefined,
    (tick, index, wire, clean, _patch, ms, music, attack, readyMs) => {
      frames?.capture(tick, index, wire, ms, readyMs);
      const meter = meters[index];
      let totalLevel = 0,
        lit = 0,
        r = 0,
        g = 0,
        b = 0;
      for (let i = 0; i < units.length; i++) {
        const unit = units[i];
        if (!unit.enabled) continue;
        const rgb = clean.rgb.get(unit.id)!;
        const level = levelOf(rgb);
        totalLevel += level;
        if (level > 0) {
          if (unit.first === -1) unit.first = tick * 25;
          unit.lit++;
          lit++;
          unit.peak = Math.max(unit.peak, level);
          // Sample up to 32 cells across each emitter group for a trend swatch.
          const stride = Math.ceil(rgb.length / 96) * 3;
          for (let k = 0; k < rgb.length; k += stride) {
            r += rgb[k];
            g += rgb[k + 1];
            b += rgb[k + 2];
          }
        }
        const prior = motion[i];
        if (prior) {
          const aim = clean.aim.get(unit.id)!;
          const step = Math.max(Math.abs(aim.pan - prior.pan), Math.abs(aim.tilt - prior.tilt));
          if (step > unit.maxStep) {
            unit.maxStep = step;
            unit.maxStepMs = tick * 25;
          }
          prior.pan = aim.pan;
          prior.tilt = aim.tilt;
        }
      }
      const avg = totalLevel / active.length;
      levels[tick] = avg;
      if (!meter.frames) {
        meter.firstMs = tick * 25;
        meter.lateMs = Math.round(meter.firstMs - meter.time * 1000);
      }
      if (meter.frames < 4) {
        meter.first100 += avg;
        meter.firstCount++;
      }
      meter.frames++;
      meter.mean += avg;
      meter.music += music;
      meter.attack = Math.max(meter.attack, attack);
      meter.maxMs = Math.max(meter.maxMs, ms);
      meter.lit = Math.max(meter.lit, lit);
      if (ms > cycleMs) meter.exceeded++;
      if (avg > meter.peak) {
        meter.peak = avg;
        meter.peakMs = tick * 25;
        const mult = 245 / Math.max(1, r, g, b);
        meter.swatch = '#' + hex(r * mult) + hex(g * mult) + hex(b * mult);
      }
      // Include network addresses and contents. Exclude the internal hold mask.
      let hash = meter.hash;
      for (let i = 0; i < patch.universes.length; i++) {
        const off = 10 + i * 514;
        hash = Math.imul(hash ^ patch.universes[i], 16777619);
        for (let j = 0; j < 512; j++) {
          const v = wire[off + j],
            slot = i * 512 + j;
          if (!tick) firstSlots[slot] = v;
          else if (firstSlots[slot] !== v) varied[slot] = 1;
          hash = Math.imul(hash ^ v, 16777619);
        }
      }
      meter.hash = hash >>> 0;
      const t = trace[Math.floor((tick * bins) / total)];
      t.level = Math.max(t.level, avg);
      t.audio = Math.max(t.audio, music);
      t.attack = Math.max(t.attack, attack);
      t.cpu = Math.max(t.cpu, ms);
      for (const probe of probes) {
        const diff = probe.sample(tick, wire, clean);
        if (diff) t.disturbance = Math.max(t.disturbance, diff.count);
      }
      observed?.check(tick, wire);
    },
  );
  const cues = meters.map((m, i) => ({
    ...m,
    call: callNumber(show.cues[i], i),
    mean: m.mean / (m.frames || 1),
    first100: m.first100 / (m.firstCount || 1),
    music: m.music / (m.frames || 1),
    hash: m.hash.toString(16).padStart(8, '0'),
  }));
  const changes = patch.universes.map((u, i) => ({
    universe: u,
    changing: varied.subarray(i * 512, (i + 1) * 512).reduce((a, b) => a + b, 0),
  }));
  const music = musicCheck(show, measured, levels, custom);
  // Reconstruct the exact intensity change for each affected event, including
  // faults that begin just before cue entry and leave a stale look on the beat.
  const failures = probes.map((p) => {
    const { errors, ...summary } = p.finish();
    const impacts = music.flatMap((m) => {
      const t = Math.ceil(m.time * 40);
      const hits = errors.filter((e) => e.tick >= t - 7 && e.tick < t + 8);
      if (!hits.length) return [];
      const before =
        hits.filter((e) => e.tick < t).reduce((n, e) => n + e.delta, 0) / (active.length * Math.min(7, t));
      const after =
        hits.filter((e) => e.tick >= t).reduce((n, e) => n + e.delta, 0) /
        (active.length * Math.max(1, Math.min(8, total - t)));
      return [
        {
          cue: m.cue,
          time: m.time,
          scene: m.scene,
          frames: hits.length,
          healthy: m.difference,
          received: m.difference + after - before,
          shift: after - before,
        },
      ];
    });
    return { ...summary, impacts };
  });
  const reference = active.find((r) => referencePhotometry(r.fixture));
  const referenceLux = reference && referencePhotometry(reference.fixture);
  const lux = referenceLux
    ? [4, 20, 52].map((zoom, i) => ({
        zoom,
        expected: [6906.25, 963, 108.5][i],
        result: photometricReading(referenceLux, zoom, 20)?.lux,
      }))
    : [];
  const evidence = observed?.finish();
  const flags: string[] = [];
  if (
    result.mismatches.length ||
    result.darkErrors ||
    result.positionErrors ||
    result.missingCues ||
    result.opticalByteErrors ||
    result.opticalLevelErrors
  )
    flags.push('Receiver or cue discrepancy');
  if (vectorTests.some((t) => !t.checks || t.mismatches.length)) flags.push('Mode vector mismatch');
  if (lux.some((p) => p.result === undefined || Math.abs(p.result - p.expected) > 0.01))
    flags.push('Reference illuminance mismatch');
  if (failures.some((f) => f.triggered && f.rejoinedMs === null)) flags.push('Receiver failed to rejoin');
  const review: string[] = [];
  if (result.overBudget)
    review.push(result.overBudget + (result.overBudget === 1 ? ' cycle' : ' cycles') + ' over 25 ms');
  if (result.neverLit.length) review.push(result.neverLit.length + ' enabled fixtures stayed dark');
  if (failures.some((f) => !f.triggered)) review.push('No motor travel to test');
  if (failures.some((f) => f.triggered && !f.affected))
    review.push('An injected fault produced no decoded change');
  if (failures.some((f) => f.undecoded)) review.push('Unresolved values during fault');
  if (evidence?.review) review.push('Capture needs review');
  if (meter?.review) review.push('Meter readings outside tolerance');
  if (music.some((m) => m.issue)) review.push('Check musical transitions');
  const unused = banks.reduce((n, b) => n + b.unmapped * b.units, 0);
  if (unused) review.push(unused.toLocaleString('en-US') + ' slots held off');
  return {
    schema: 'open-ambilight/rig-lab-1' as const,
    scope: 'Isolated rehearsal. No physical verification, specialist output or audience safety clearance.',
    result,
    flags,
    review,
    cues,
    failures,
    music,
    markerSource: custom ? 'Imported' : measured ? 'Nightfall' : 'None',
    trace,
    units,
    changes,
    banks,
    slots: patch.channels,
    unused,
    peakMs: result.timing.slowest.atMs,
    worst: result.timing.slowest.totalMs,
    vectorTests,
    lux,
    evidence,
    meter,
  };
}
export type LabReport = ReturnType<typeof runLab>;
