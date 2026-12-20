import { paintConsole, prepareReceiver } from './consoleInput';
import { beamControls } from './beamControl';
import { holdChannel } from './patch';
import { splitWheel, wheelMotion, wheelWord } from './goboSlots';
import type { Fixture } from './model';
import { zoomRange } from './touring';
import type { Frame } from './engine';
import { encodeDmx, type Patch } from './patch';
import { PlayerCore } from './playerCore';
import { playerSignal } from './playerRenderer';
import type { PlayerPlan } from './playerPackage';
import { matchesNightfallRecording, recordingAnalysis } from './nightfallRecording';
import { prepareTimeline } from './prepareTimeline';
import { accentProbes, accentTotals, checkAccents, type AccentError } from './rigAccents';
import { cycleMs, rigHz, RigTiming } from './rigTiming';
export { rigHz };
type Receiver = NonNullable<Parameters<typeof paintConsole>[1]>;
export type RigInput = {
  plan: PlayerPlan;
  bins?: Uint8Array;
  prepare?: boolean;
  /** Offline Nightfall analysis on the timeline clock, without a portable spectrum. */
  measured?: boolean;
};
export type RigReport = ReturnType<typeof rehearseRig>;
/** Borrowed buffers from the clean receiver, valid only during this callback. */
export type RigObserver = (tick:number, cue:number, wire:Uint8Array, decoded:Frame, patch:Patch, cpuMs:number, music:number, attack:number, readyMs:number) => void;

type Optic = {
  key: 'focusDistance' | 'iris' | 'frost';
  coarse: number;
  fine?: number;
  stops?: number[];
  start: number;
  steps: number;
  from: number;
  to: number;
  fallback: number;
};

// Work from the fixture's channel list and patch address, independently of
// the encoder's span offsets, fine-byte table and quantization functions.
function mappedOptics(f: Fixture): Optic[] {
  const mode = f.personality;
  if (!mode || !f.enabled) return [];
  const out: Optic[] = [];
  const base = f.dmxChannel - 1;
  const focus = mode.channels.findIndex(c => c.role === 'focus');
  if (focus >= 0) {
    const fine = mode.channels.findIndex(c => c.role === 'focusFine');
    out.push({
      key: 'focusDistance', coarse: base + focus, fine: fine >= 0 ? base + fine : undefined,
      start: 0, steps: fine >= 0 ? 65535 : 255, from: 0, to: 1, fallback: mode.catalog ? 0.5 : 0,
    });
  }
  const irisFine = mode.channels.findIndex(c => c.name === 'Iris fine' && c.role === 'optic');
  for (const { key, slot, range, stops } of beamControls(mode)) {
    if (key === 'iris' && irisFine >= 0) {
      // Independently verify the full stationary interval and byte order.
      const steps = 192 * 256 - 1;
      out.push({ key, coarse: base + slot, fine: base + irisFine, start: 0, steps, from: 1, to: 0,
        fallback: 1 - (mode.channels[slot].value ?? 0) * 256 / steps });
    } else if (stops) {
      const steps = stops.length - 1;
      const position = stops.indexOf(mode.channels[slot].value ?? 0);
      if (position < 0) throw Error('Unmapped stationary ' + key + ' on ' + f.name);
      out.push({ key, coarse: base + slot, stops, start: 0, steps, from: 0, to: 1, fallback: position / steps });
    } else if (range) {
      const [start, end, from, to] = range;
      out.push({ key, coarse: base + slot, start, steps: end - start, from, to, fallback: key === 'iris' ? 1 : 0 });
    }
  }
  return out;
}

function opticStats(probe: Optic) {
  return { key: probe.key, samples: 0, defaults: 0, byteErrors: 0, levelErrors: 0, maxLevelError: 0 };
}

function checkOptic(
  probe: Optic, stats: ReturnType<typeof opticStats>, slots: Uint8Array,
  target: number | undefined, received: number | undefined,
) {
  stats.samples++;
  if (target === undefined) stats.defaults++;
  const { start, steps, from, to, stops, coarse, fine } = probe;
  // Reversed physical intervals and partial travel are valid. Only the
  // in-range portion of a request can be attained by this profile.
  const unit = Math.max(0, Math.min(1, ((target ?? probe.fallback) - from) / (to - from)));
  const index = Math.round(start + unit * steps);
  const raw = fine === undefined ? slots[coarse] : slots[coarse] * 256 + slots[fine];
  if (raw !== (stops ? stops[index] : index)) stats.byteErrors++;
  const level = from + unit * (to - from);
  const tolerance = Math.abs(to - from) / (2 * steps) + 1e-12;
  if (received === undefined || !Number.isFinite(received)) stats.levelErrors++;
  else {
    const error = Math.abs(level - received);
    stats.maxLevelError = Math.max(stats.maxLevelError, error);
    if (error > tolerance) stats.levelErrors++;
  }
  return !!(stats.byteErrors || stats.levelErrors);
}

// Reconstruct the console receiver's input from wire records. Never use the
// encoder's slot offsets to decide what the receiver should see.
export function receiveRig(data: Uint8Array, patch: Patch, rx: Receiver) {
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  const bad = 'Damaged DMX directory or universe records.';
  const magic = data.length >= 8 && view.getUint32(0);
  if ((magic !== 0x4f414431 && magic !== 0x4f414432) ||
      view.getUint16(4) !== patch.universes.length || data.length < 8 + 514 * patch.universes.length) throw Error(bad);
  let cursor = 8;
  for (const u of patch.universes) {
    if (view.getUint16(cursor) !== u) throw Error(bad);
    const prior = rx.records.get(u);
    if (prior) {
      // The encoder normally reuses its buffer. Blackouts and external
      // captures can swap it, or point at another offset in the same buffer.
      const slots = prior.slots;
      if (slots.buffer !== data.buffer || slots.byteOffset !== data.byteOffset + cursor + 2 || slots.length !== 512)
        prior.slots = data.subarray(cursor + 2, cursor + 514);
    } else rx.records.set(u, { slots: data.subarray(cursor + 2, cursor + 514), expires: Infinity });
    cursor += 514;
  }
}

// Keep this hot loop separate from the cue and optics checks. On a large wall
// the first frame alone compares 600,000 bytes. Check every one, even in black.
function comparePixels(src: Uint8Array, dst: Uint8Array, dimmer: boolean) {
  const intensity = dimmer ? Math.max(src[0], src[1], src[2]) : 0;
  let delta = 0, peak = 0;
  for (let k = 0; k < src.length; k++) {
    const received = dst[k];
    peak = Math.max(peak, received);
    delta = Math.max(delta, Math.abs(received - (dimmer ? intensity : src[k])));
  }
  return { delta, peak };
}

export function rehearseRig(
  { plan, bins = new Uint8Array(), prepare = false, measured = false }: RigInput,
  progress?: (fraction: number) => void,
  capture?: (data: Uint8Array, tick: number) => void,
  observe?: RigObserver,
) {
  const setup = performance.now();
  const { show } = plan;
  const linked = matchesNightfallRecording(show);
  if (typeof measured !== 'boolean' || (measured && (!linked || plan.audio !== 'clock' || bins.length)))
    throw Error('Measured Nightfall rehearsal requires a matching show on the timeline clock without spectrum data.');
  // The hash identifies a score. The caller selects its source. Portable
  // recordings still go through the player's spectrum validation.
  const signalForRun = () => measured ? (t: number) => recordingAnalysis(t, plan.sensitivity) : playerSignal(plan, bins);
  const preparationFrames = prepare
    ? prepareTimeline(show, rigHz, () => new PlayerCore(show, 'timeline', signalForRun(), 'output')) : 0;
  const signal = signalForRun();
  let music = 0, attack = 0;
  const player = new PlayerCore(show, 'timeline', observe ? t => {
    const sample = signal(t);
    music = sample.overall;
    attack = sample.kickOnset;
    return sample;
  } : signal, 'output');
  const patch = player.patch;
  const receiver: Receiver = { protocol: 'Art-Net', start: 0, records: new Map() };
  const returned = prepareReceiver(patch);
  // Levels already include the faders. Apply unity when decoding the wire image.
  const neutral = { ...show, master: 1, levels: { ...show.levels } };
  for (const f of show.fixtures) neutral.levels[f.group] = 1;
  const frames = Math.ceil(show.duration * rigHz);
  const cues = show.cues.map(c => ({ name: c.name, time: c.time, peakLit: 0, samples: 0, blackout: false }));
  const axes = patch.rows.map(({ fixture, custom }) => {
    const roles = new Set(custom?.mode.channels.map(ch => ch.role));
    const roll = Math.sin(fixture.rotation * Math.PI / 180);
    const vertical = fixture.optic === 'batten' && !roles.has('pan') && Math.abs(roll) > 0.707;
    const tolerance = (range: number, fine: boolean) => range / (fine ? 131070 : 255) + 1e-6;
    const zoom = custom && roles.has('zoom') ? zoomRange(custom.mode) : undefined;
    return {
      optics: mappedOptics(fixture), accents: accentProbes(fixture),
      zoom: zoom && {
        min: Math.min(...zoom), max: Math.max(...zoom),
        tolerance: tolerance(Math.abs(zoom[1]-zoom[0]), roles.has('zoomFine')),
      },
      pan: custom ? roles.has('pan') && tolerance(custom.mode.panRange, roles.has('panFine')) : fixture.profile === 'head' && 0.004,
      tilt: custom ? roles.has('tilt') && tolerance(custom.mode.tiltRange, roles.has('tiltFine')) : fixture.profile === 'head' && 0.004,
      sign: vertical ? Math.sign(roll) : 0,
    };
  });
  const stats = patch.rows.map(({ id, fixture }, i) => ({
    id, name: fixture.name, universe: fixture.dmxUniverse, address: fixture.dmxChannel,
    optics: axes[i].optics.map(opticStats), accent: undefined as AccentError | undefined,
    maxColorError: 0, maxAngleError: 0, maxZoomError: 0, wheelErrors: 0, firstMismatch: -1, firstLit: -1,
  }));
  let wire: Uint8Array<ArrayBuffer> | undefined, dark: Uint8Array<ArrayBuffer> | undefined;
  let priorCue = -1, darkErrors = 0, positionErrors = 0, maxLit = 0, affectedSlots = 0, lost = 0;
  let wheelSamples = 0, zoomSamples = 0;
  const accents = accentTotals();
  const timing = new RigTiming(frames, cues.length);
  const held = new Map<number, Uint8Array>();
  const begin = performance.now();
  player.command('go', 0);
  for (let tick = 0; tick < frames; tick++) {
    const start = performance.now();
    const frame = player.tick(tick * cycleMs);
    const index = player.status().cue - 1, cue = cues[index];
    if (!cue) throw Error('The player left the cue list.');
    for (const aim of frame.aim.values())
      if (!Number.isFinite(aim.pan) || !Number.isFinite(aim.tilt) || !Number.isFinite(aim.zoom ?? 0) ||
          !Number.isFinite(aim.focusDistance ?? 0) || !Number.isFinite(aim.iris ?? 1) || !Number.isFinite(aim.frost ?? 0))
        throw Error('Invalid motor target in cue ' + (index + 1));
    const rendered = performance.now();
    wire = encodeDmx(patch, frame.rgb, false, frame.aim, wire);
    const encoded = performance.now();
    receiveRig(wire, patch, receiver);
    paintConsole(returned, receiver, 0, patch, neutral);
    const decoded = performance.now();
    let lit = 0;
    for (let i = 0; i < patch.rows.length; i++) {
      const { fixture: f, id, custom } = patch.rows[i];
      const src = frame.rgb.get(id), dst = returned.rgb.get(id)!;
      const s = stats[i];
      if (!src || src.length !== dst.length) throw Error('Missing fixture buffer for ' + f.name);
      const { delta, peak } = comparePixels(src, dst, !custom && f.profile === 'dimmer');
      if (peak > 0) {
        lit++;
        if (s.firstLit < 0) s.firstLit = tick / rigHz;
      }
      s.maxColorError = Math.max(s.maxColorError, delta);
      const { pan, tilt, sign } = axes[i];
      let aimMismatch = false;
      if ((pan || tilt) && f.enabled) {
        const intended = frame.aim.get(id) ?? f, actual = returned.aim.get(id)!;
        const panError = pan ? Math.abs(intended.pan - actual.pan) : 0;
        const tiltError = tilt ? Math.abs(intended.tilt - (sign ? sign * actual.pan : actual.tilt)) : 0;
        s.maxAngleError = Math.max(s.maxAngleError, panError, tiltError);
        aimMismatch = panError > (pan || 0) || tiltError > (tilt || 0);
      }
      const intended = frame.aim.get(id), actual = returned.aim.get(id);
      const probes = axes[i].accents;
      if (probes.length) {
        s.accent = checkAccents(probes, accents, tick, receiver.records.get(f.dmxUniverse)!.slots,
          intended, actual, f.enabled && src.some(Boolean), false, s.accent);
        if (s.accent) aimMismatch = true;
      }
      const optics = axes[i].optics;
      if (optics.length) {
        const slots = receiver.records.get(f.dmxUniverse)!.slots;
        for (let j = 0; j < optics.length; j++) {
          const probe = optics[j];
          if (checkOptic(probe, s.optics[j], slots, (intended ?? f)[probe.key], actual?.[probe.key]))
            aimMismatch = true;
        }
      }
      const zoom = axes[i].zoom;
      if (f.enabled && intended?.zoom !== undefined && zoom) {
        zoomSamples++;
        const expected = Math.max(zoom.min, Math.min(zoom.max, intended.zoom));
        const error = Math.abs(expected - (actual?.zoom ?? -1));
        s.maxZoomError = Math.max(s.maxZoomError, error);
        aimMismatch ||= error > zoom.tolerance;
      }
      if (f.enabled && custom?.wheels && intended) for (const wheel of custom.wheels.values()) {
        let target = intended[wheel.key];
        if (target === undefined) continue;
        if (wheel.banked) {
          const motion = wheelMotion(target);
          if (motion && motion.kind !== 'index' && !src.some(Boolean)) target = splitWheel(target);
        } else if (target.endsWith('@index0')) target = splitWheel(target);
        if (wheel.drive && !wheel.banked && wheel.key !== 'indexedGobo' && !src.some(Boolean)) {
          target = target.includes(':macro') ? custom.mode.catalog + ':0' : splitWheel(target);
        }
        wheelSamples++;
        const read = actual?.[wheel.key];
        if (read === target) continue;
        // Two adjacent percentages may encode the same 8-bit drive value.
        const a = wheelMotion(target);
        const b = read && wheelMotion(read);
        if (wheel.drive === 1 && a && b && read && splitWheel(read) === splitWheel(target)
            && (wheelWord(a) >> 8) === (wheelWord(b) >> 8)) continue;
        s.wheelErrors++;
      }
      if ((delta > 2 || aimMismatch || s.wheelErrors) && s.firstMismatch < 0) s.firstMismatch = tick / rigHz;
    }
    const ms = timing.sample(tick, index, start, rendered, encoded, decoded, performance.now());
    observe?.(tick, index, wire, returned, patch, ms, music, attack, encoded - start);
    cue.peakLit = Math.max(cue.peakLit, lit);
    maxLit = Math.max(maxLit, lit);
    // Independent fault scenario. Hold the final good frame for three
    // samples at each change and measure how much stale data it would show.
    const drop = index > 0 && cue.samples < 3 && held.size > 0;
    if (drop) lost++;
    for (const [u, { slots }] of receiver.records) {
      let last = held.get(u);
      if (!last) held.set(u, last = new Uint8Array(512));
      if (drop) {
        for (let j = 0; j < 512; j++) if (slots[j] !== last[j]) affectedSlots++;
      } else last.set(slots);
    }
    cue.samples++;
    capture?.(wire, tick);
    // Probe during a look, rather than testing only an already-dark first frame.
    if (index !== priorCue || (!cue.blackout && lit)) {
      dark = encodeDmx(patch, frame.rgb, true, frame.aim, dark);
      receiveRig(dark, patch, receiver);
      paintConsole(returned, receiver, 0, patch, neutral);
      for (let i = 0; i < patch.rows.length; i++) {
        const row = patch.rows[i];
        if (axes[i].accents.length) {
          const s = stats[i];
          s.accent = checkAccents(axes[i].accents, accents, tick, receiver.records.get(s.universe)!.slots,
            undefined, returned.aim.get(row.id), false, true, s.accent);
          if (s.accent && s.firstMismatch < 0) s.firstMismatch = tick / rigHz;
        }
        if (returned.rgb.get(row.id)!.some(x => x !== 0)) darkErrors++;
        if (row.custom) {
          const offset = row.spans[0].offset;
          row.custom.mode.channels.forEach((_, j) => {
            if (holdChannel(row.custom!, j) && wire![offset+j] !== dark![offset+j])
              positionErrors++;
          });
        } else if (row.fixture.profile === 'head') {
          const offset = row.spans[0].offset;
          for (let k = offset; k < offset + 4; k++) if (wire[k] !== dark[k]) positionErrors++;
        }
      }
      cue.blackout = lit > 0;
    }
    priorCue = index;
    if (tick % 40 === 0) progress?.((tick + 1) / frames);
  }
  const elapsedMs = performance.now() - begin;
  const mismatches = stats.filter(s => s.firstMismatch >= 0);
  const samples = { focusDistance: 0, iris: 0, frost: 0 };
  const defaults = { focusDistance: 0, iris: 0, frost: 0 };
  let opticalByteErrors = 0, opticalLevelErrors = 0;
  for (const fixture of stats) for (const optic of fixture.optics) {
    samples[optic.key] += optic.samples;
    defaults[optic.key] += optic.defaults;
    opticalByteErrors += optic.byteErrors;
    opticalLevelErrors += optic.levelErrors;
  }
  const universes = patch.universes.length;
  return {
    name: show.name, frames, hz: rigHz, duration: show.duration, universes, fixtures: stats.length,
    signal: measured || (linked && plan.audio === 'recording') ? 'Nightfall measured' : plan.audio,
    customModes: patch.rows.filter(r => r.custom).length,
    packetsPerSecond: universes * rigHz, setupMs: begin - setup, preparationFrames, elapsedMs, ...timing.finish(),
    maxLit, darkErrors, positionErrors, wheelSamples, zoomSamples, blackoutsUnderLight: cues.filter(c => c.blackout).length,
    focusSamples: samples.focusDistance, irisSamples: samples.iris, frostSamples: samples.frost,
    focusDefaults: defaults.focusDistance, irisDefaults: defaults.iris, frostDefaults: defaults.frost,
    opticalByteErrors, opticalLevelErrors, accents,
    lostFrames: lost, staleSlotSamples: affectedSlots, mismatches,
    neverLit: stats.filter((s, i) => patch.rows[i].fixture.enabled && s.firstLit < 0),
    missingCues: cues.filter(c => !c.samples).length, cues,
  };
}
