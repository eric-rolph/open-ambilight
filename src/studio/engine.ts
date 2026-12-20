import type { AudioAnalysisFrame, RGB, StageGroupRole } from '../types';
import { RecipeRuntime, type Look } from './recipeDesk';
import { SpeedMasters } from './speedMasters';
import { nativeLanes } from './nativeFrame';
import { ModularConcertEngine } from '../engine/concertRig';
import { hexToRgb, hsvToRgb } from '../engine/math';
import { rgbToHsv } from '../driver/postProcess';
import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { computeFixtureLedCoords } from '../engine/stageDesigner';
import { clamp, type Cue, type Layer, type Show, type Fixture } from './model';
import { localEffect, motionTable, project, samples, type Maps, type Motion } from './motion';
import { activeLyrics, tintLyric } from './lyrics';
import { overlayPickup, type Pickup } from './followRoute';
import { blendPose, followAxes, HeadDrive, rankHeads, targetPose, lens, type Aim, type ZoomSample } from './heads';
import { beamDefaults, fitBeam } from './beamControl';
import { equipment, matchedPose, type Equipment } from './equipment';
import { trackedAxis, motorPose, battenSign } from './fixtureAxis';
import { zoomRange } from './touring';
import type { ExecutorFrame } from './executors';
import { mixClaims, playbackClaims } from './playbackTracking';
import { sampleCell, samplePose, type RenderProbe } from './renderProbe';
import { mixExecutor } from './executorMix';
import { applyTracking, BalanceImage, neutralGrade, type CueBalance } from './balance';
import { instruction, trackingAt, type TrackedLook } from './tracking';
import { resolveChoreography, sampleChoreography } from './choreography';
import { arcColors, arcLevel } from './arcLook';
import { arcLayerColors } from './arcColor';
import { hasMatrix, paintPixels, pixelBrush, pixelInput, pixelKind, pixelLooks, pixelMaps, type PixelBrush, type PixelMap, type PixelTarget } from './pixelLook';
import { compilePartClocks, cueDuration, fixtureTiming, transitionPixels, type Transition } from './transition';
import type { Recall } from './cueStack';
import { MarkRuntime } from './markRuntime';
import { focusPathFrame } from './focusPath';
import { isIntensityOnly } from './patch';
import { fixtureSeed, sampleStrobe } from './strobe';

const tau = Math.PI * 2;
type RenderLayer = Motion & {
  layer: Layer;
  pathAim?: ReturnType<typeof focusPathFrame>;
  mask?: Set<string>;
  lut: Float32Array;
  overBlack: Uint8Array;
  blackReady?: boolean;
  additiveExact?: boolean;
  amount: number;
  local: boolean;
};
type Cache = { lut: Float32Array; overBlack: Uint8Array; concert?: ModularConcertEngine };
type Tables = { entries: Cache[]; used: number; stamp: number };
type PixelMaps = Maps & { local: Uint16Array };
type Projection = PixelMaps & { runs?: ReturnType<typeof repeatedSamples> };
type Clock = Pick<Playback, 'cue' | 'previous' | 'time' | 'cueAge'> & { previousAge?: number; stepBeats?: number };
type CompiledLook = { rows: RenderLayer[]; balance?: CueBalance; aperture?: Float32Array;
  tracking?: ReadonlyMap<string, Look>;
  /** Before recipe ownership and live overrides. */
  baseTracking?: ReadonlyMap<string, TrackedLook>;
  times?:import('./transition').RecipeTime[];
  pixels?: Map<PixelTarget, { brush: PixelBrush; maps: Map<string, PixelMap> }> };
type CompiledExecutor = {
  frame: ExecutorFrame;
  layers: CompiledLook;
  prev?: CompiledLook;
  transition?: Transition;
  parts?: ReturnType<typeof compilePartClocks>;
  incoming: number;
  outgoing: number;
};
export interface Frame {
  /** The preview must show actual matrix values instead of the demo shader. */
  matrixImage?: boolean;
  fxTime?: number;
  rgb: Map<string, Uint8Array>;
  aim: Map<string, Aim>;
}
export interface Playback {
  probe?: RenderProbe;
  /** Private operator holds, evaluated after playback ownership and never captured by a GO. */
  programmer?: ReadonlyMap<string, TrackedLook>;
  pickups?: ReadonlyMap<string,Pickup>;
  fxTime?: number;
  /** Live media and uncommitted previews can replace the main desk's output. */
  suppressMarks?: boolean;
  /** Only Live stack or manual GO. Timeline seeks always use the two authored cues. */
  recall?: Recall;
  /** Low priority first. Each executor runs on its own local clock. */
  executors?: readonly ExecutorFrame[];
  show: Show;
  cue: Cue;
  previous?: Cue;
  mix: number;
  time: number;
  /** Scanned/live Director tempo while auditioning an uncommitted score. */
  choreographyBpm?: number;
  /** Seconds since live recall, independent of the timeline position. */
  cueAge?: number;
  previousAge?: number;
  /** Monotonic seconds during playback. Omit for instantaneous focus inspection. */
  motionTime?: number;
  /** Only rate-limited zoom remains clocked during live manual operation with transport stopped. */
  liveZoomTime?: number;
  audio: AudioAnalysisFrame;
  blackout: boolean;
  solo?: StageGroupRole;
}

function table(
  source: Layer,
  a: AudioAnalysisFrame,
  t: number,
  age: number,
  cache: Cache,
  bpm: number,
  pace = 1,
  singleLayer = false,
): RenderLayer {
  const beat = (age * bpm) / 60;
  const score = source.choreography ? resolveChoreography(source, beat * pace) : undefined;
  // Retiming travel must not pause an authored dimmer curve.
  if (score && pace !== 1) {
    const actual = sampleChoreography(source, beat);
    score.level = actual.level;
    // Keep shutter-free beam shaping on the musical beat when movement is retimed.
    if (source.choreography!.keys.some((k) => k.iris !== undefined)) score.layer.iris = actual.iris;
    if (source.choreography!.keys.some((k) => k.frost !== undefined)) score.layer.frost = actual.frost;
  }
  const base = score?.layer ?? source;
  // The legacy single-layer fan uses its own travel calculation. Supplying a
  // default travel field here would switch it onto a different movement path.
  const fan =
    singleLayer &&
    base.effect === 'fan' &&
    !base.movement &&
    base.phase === undefined &&
    base.travel === undefined;
  const l =
    pace === 1
      ? base
      : { ...base, speed: base.speed * pace, travel: fan && pace ? undefined : (base.travel ?? 0.65) * pace };
  const turns = score?.turns;
  const angle = turns === undefined ? undefined : tau * turns;
  const { lut, overBlack, concert: engine } = cache;
  const power = l.signal === 'off' ? 1 : clamp(a[l.signal]);
  const amount = l.level * (1 - l.amount * (1 - power)) * (score?.level ?? 1);
  const motion = motionTable(l, a, t, age * pace, lut, score);
  if (fan && motion?.fan && pace !== 1) {
    motion.fan.pan *= pace;
    motion.fan.tilt *= pace;
  }
  if (motion) return { layer: l, lut, overBlack, amount, local: false, ...motion, turns };
  const speed = t * l.speed;
  const local = localEffect(l.effect);
  if (l.effect === 'solid') {
    // Palette overrides can still replace this constant field with a gradient.
    // Keep the same Float32 rounding before any subsequent blend.
    const [r, g, b] = hexToRgb(l.colors[0]);
    for (let j = 0; j < lut.length; j += 3) {
      lut[j] = r;
      lut[j + 1] = g;
      lut[j + 2] = b;
    }
    return { layer: l, lut, overBlack, amount, local, field: 'stage', turns };
  }
  const c = l.colors.map(hexToRgb);
  const concert = (l.effect === 'concert' ? engine : undefined)?.render(
    samples,
    {
      genre: 'auto',
      palette: 'arctic_beam',
      customPalette: l.colors,
      wash: 'dual_stage',
      phaser: l.phaser,
      accent: 'none',
      symmetry: 'center_wings',
      autoEvolve: false,
      evolveBeats: 16,
      useSectionDirector: false,
      negativeSpaceScaling: false,
      pitchSynesthesia: false,
      motionSpeed: Math.max(0.25, base.speed),
      contrast: l.spread,
    },
    a,
    // The modular phaser also keeps live onset and particle histories.
    // Feed it phrase-local seconds without discarding that ongoing state.
    score ? (score.progress * source.choreography!.beats * 60) / bpm : t * pace,
  ).pixels;
  for (let i = 0; i < samples; i++) {
    const u = i / (samples - 1);
    const wave = Math.sin((angle ?? speed * 1.1) + u * tau);
    let v = clamp(0.5 + (u - 0.5) * (0.6 + l.spread) + 0.11 * wave);
    let light = 1;
    switch (l.effect) {
      case 'curtain': {
        const x = u * (3 + 4 * l.spread) - (turns ?? speed * 0.4);
        light = 0.025 + 0.975 * (0.5 + 0.5 * Math.cos(tau * x)) ** 3;
        v = 0.5 + 0.5 * Math.sin((turns === undefined ? 2.3 : tau) * x);
        break;
      }
      case 'blocks': {
        const cell = Math.floor(u * (4 + Math.round(11 * l.spread)));
        const phase = (turns === undefined ? speed * 0.62 : 3 * turns) + cell;
        const slice = Math.floor(phase);
        v = (slice % 3) * 0.5;
        light = 0.34 + 0.66 * Math.sin(Math.PI * (phase - slice)) ** 2;
        break;
      }
      case 'tracer': {
        const d = Math.abs(2 * u - 1) - (0.5 + 0.5 * Math.cos(angle ?? speed * 2.1));
        light = Math.exp(-d * d * (52 + 360 * (1 - l.spread)));
        v = clamp(0.5 - d * 3);
        break;
      }
      case 'marquee': {
        const bulb = Math.floor(u * (8 + Math.round(l.spread * 28)));
        const step = (bulb * tau) / 4 - (angle ?? speed * 2.8);
        light = 0.02 + 0.98 * (0.5 + 0.5 * Math.cos(step)) ** 3;
        v = (bulb % 3) / 2;
        break;
      }
      case 'blinders':
        light = (0.5 + 0.5 * Math.cos((angle ?? speed * 2.2) - Math.abs(u - 0.5) * l.spread * 4)) ** 3;
        v = 0.65 * light;
        break;
      case 'pulse':
        light = 0.5 + 0.5 * Math.cos((angle ?? speed * 4) + u * tau * l.spread);
        break;
      case 'pixels':
        light =
          0.06 +
          0.94 * Math.pow(0.5 + 0.5 * Math.cos(u * tau * 3 - (angle ?? speed * 6)), 1 + (1 - l.spread) * 10);
        break;
      case 'spark':
        light = Math.pow(
          0.5 + 0.5 * Math.sin(i * 67.28 + (angle ?? speed) * (2 + (i % 9))),
          3 + (1 - l.spread) * 24,
        );
        break;
      case 'radial':
        light =
          0.12 +
          0.88 *
            Math.pow(0.5 + 0.5 * Math.cos((u - 0.5) * tau * (2 + 6 * l.spread) - (angle ?? speed * 4)), 4);
        break;
      case 'sweep':
        light =
          0.48 +
          0.52 * Math.pow(0.5 + 0.5 * Math.sin((angle ?? speed * 1.4) - u * tau), 1 + (1 - l.spread) * 5);
        break;
      case 'sound':
        light = clamp((a.bands5[Math.min(4, Math.floor(u * 5))] - ((u * 5) % 1)) * 8 * l.spread + 0.2);
        break;
      case 'strobe': {
        // Sync hardware-style xenon/LED strobe driven by layer speed (4–20 Hz) and spread (duty)
        const hz = 2 + l.speed * 6;
        const duty = 0.14 + 0.32 * l.spread;
        const phase = (turns !== undefined ? turns * 8 : t * hz) % 1;
        light = phase < duty ? 1 : 0;
        v = phase < duty * 0.5 ? 0 : 0.5;
        break;
      }
      case 'thunder': {
        // High-impact double/triple burst thunder strobe (EDM / Bass / Rock drop punch)
        const cycle = (turns !== undefined ? turns * 4 : t * (1.2 + l.speed * 2.4)) % 1;
        const hit =
          cycle < 0.08 ||
          (cycle >= 0.13 && cycle < 0.21) ||
          (cycle >= 0.26 && cycle < 0.34);
        light = hit ? 1 : 0;
        v = 0;
        break;
      }
      case 'flyout': {
        // Synchronized concert dim+tilt flyout: lights brightly on upward sweep, cuts dark on reset
        const phase = (((turns ?? speed * 0.55) - u * l.spread) % 1 + 1) % 1;
        light = phase < 0.58 ? Math.sin((phase / 0.58) * Math.PI) ** 0.7 : 0;
        v = clamp(phase / 0.58);
        break;
      }
      case 'tiltChase': {
        // Stepped moving-batten / beam tilt ripple wave across the rig
        const wavePos = (u * (2 + 5 * l.spread) - (turns ?? speed * 0.65));
        light = 0.04 + 0.96 * Math.pow(0.5 + 0.5 * Math.cos(tau * wavePos), 2.6);
        v = 0.5 + 0.5 * Math.sin(tau * wavePos * 0.5);
        break;
      }
      case 'tungsten': {
        // Incandescent Molefay / Portman blinder swell with nonlinear warm glow hold
        const swell = Math.pow(0.5 + 0.5 * Math.cos((angle ?? speed * 1.4) - Math.abs(u - 0.5) * l.spread * 3.2), 1.6);
        light = 0.08 + 0.92 * swell;
        v = clamp(1 - swell * 0.75);
        break;
      }
      case 'matrixScan': {
        // Razor-sharp architectural LED tube / pixel-bar scanner (Dom Dolla / Anyma / Prydz)
        const pos = ((turns ?? speed * 0.85) % 1 + 1) % 1;
        const dist = Math.min(Math.abs(u - pos), Math.abs(u - (1 - pos)));
        const width = 0.03 + 0.14 * l.spread;
        light = dist < width ? Math.pow(1 - dist / width, 1.5) : 0.02;
        v = clamp(u);
        break;
      }
    }
    const base = v < 0.5 ? 0 : 1;
    const f = v * 2 - base;
    for (let k = 0; k < 3; k++)
      lut[i * 3 + k] = concert ? concert[i][k] : light * (c[base][k] * (1 - f) + c[base + 1][k] * f);
  }
  return { layer: l, lut, overBlack, amount, local, field: 'stage', turns };
}

function applies(row: RenderLayer, f: Fixture) {
  return row.mask ? row.mask.has(f.id) : row.layer.target === 'all' || row.layer.target === f.group;
}

function finishPalette(row: RenderLayer, rainbow: boolean, time: number, singleStrip: boolean) {
  const { layer: l, lut, turns } = row;
  // A solid has no native gradient. A rainbow pattern normally ignores
  // swatches 2 and 3. Give both a complete color field when overridden.
  if (!rainbow && l.effect !== 'solid' && l.effect !== 'rainbow') return;
  if (singleStrip && l.effect === 'solid') row.local = true;
  const c = l.colors.map(hexToRgb);
  const anchor = rgbToHsv(...c[0])[0];
  const phase = turns ?? time * l.speed * 0.12;
  for (let i = 0, j = 0; i < samples; i++, j += 3) {
    const u = i / (samples - 1);
    if (rainbow) {
      const peak = Math.max(lut[j], lut[j + 1], lut[j + 2]);
      const rgb = hsvToRgb(anchor + u - phase, 0.92, peak);
      lut[j] = rgb[0];
      lut[j + 1] = rgb[1];
      lut[j + 2] = rgb[2];
    } else {
      const solid = l.effect === 'solid';
      const value = solid ? 1 : Math.max(lut[j], lut[j + 1], lut[j + 2]);
      const pos = solid ? u : 0.5 - 0.5 * Math.cos(tau * (u - phase));
      const n = pos < 0.5 ? 0 : 1,
        t = 2 * pos - n;
      for (let k = 0; k < 3; k++) lut[j + k] = value * ((1 - t) * c[n][k] + t * c[n + 1][k]);
    }
  }
}

// A cue's own clock drives its dimmer, including an independently running
// playback step. The balance stage already composites precision gain before
// transitions, capture and mixing, without changing a layer's opacity.
function arcBalance(
  show: Show,
  cue: Cue,
  age: number,
  bpm: number,
  executor: boolean,
  clock: Clock,
): CueBalance | undefined {
  const arc = cue.arc,
    balance = cue.balance;
  if (!arc) return balance;
  let beats = 4;
  if (arc.shape !== 'steady') {
    if (executor) {
      // A linked handle owns both steps of its sequence. When fading from
      // a different sequence, retain that outgoing sequence's own clock.
      const owner = cue !== clock.cue || clock.stepBeats === undefined
        ? show.executors?.find((x) => x.steps.includes(cue))
        : undefined;
      beats = owner && !owner.steps.includes(clock.cue) ? owner.beat : clock.stepBeats ?? owner?.beat ?? 4;
    } else {
      const i = show.cues.indexOf(cue);
      const next = i >= 0 ? show.cues[i + 1] : show.cues.find((q) => q.time > cue.time);
      beats = (((next?.time ?? show.duration) - cue.time) * bpm) / 60;
    }
  }
  const gain = arcLevel(arc, (age * bpm) / 60, beats);
  if (gain === 1) return balance;
  const all = balance?.all ?? neutralGrade;
  return { ...balance, all: { ...all, gain: all.gain * gain } };
}

// One soft-edged aperture per integer width, shared by all strips and cues.
// Use local LED order so a rotated or off-center strip keeps the same center.
const apertures: Float32Array[] = [];
function aperture(width: number) {
  if (width === 100) return;
  return (apertures[width] ??= Float32Array.from({ length: samples }, (_, i) => {
    const distance = Math.abs((2 * i) / (samples - 1) - 1);
    const t = clamp((0.12 + (0.99 * width) / 100 - distance) / 0.11);
    return t * t * (3 - 2 * t);
  }));
}

function arcPose(
  f: Fixture,
  show: Show,
  rank: Parameters<typeof targetPose>[2],
  cue: Cue,
  look: CompiledLook,
  time: number,
  audio: AudioAnalysisFrame,
  preview: boolean,
): Aim {
  const aim = targetPose(f, show.venue, rank, cue, look.rows, time, audio, preview);
  if (cue.arc && f.optic !== 'hybrid' && f.enabled) {
    const { width, motion } = cue.arc;
    if (width < 100) {
      for (let i = 0; i < look.rows.length; i++) {
        const row = look.rows[i];
        if (!row.layer.level || !applies(row, f)) continue;
        const range = f.personality ? zoomRange(f.personality) : undefined;
        const min = range ? Math.min(range[0], range[1]) : 2;
        const max = range ? Math.max(range[0], range[1]) : 60;
        const zoom = clamp(aim.zoom ?? lens(f), min, max);
        aim.zoom = min + (zoom - min) * (width / 100);
        break;
      }
    }
    if (motion < 100 && f.personality && !f.optic) {
      const pan = (f.personality.panRange ?? 360) / 2,
        tilt = (f.personality.tiltRange ?? 180) / 2;
      aim.pan = clamp(aim.pan, -pan, pan);
      aim.tilt = clamp(aim.tilt, -tilt, tilt);
    }
  }
  const track = look.tracking?.get(f.id);
  if (track) applyPose(f, aim, track);
  return aim;
}

function applyPose(f: Fixture, aim: Aim, track: Look) {
  for (const axis of ['pan', 'tilt', 'zoom'] as const)
    if (track[axis] !== undefined) {
      const [key, value] = trackedAxis(f, axis, track[axis]);
      aim[key] = value;
    }
  for (const key of ['iris', 'frost', 'focusDistance'] as const)
    if (track[key] !== undefined) aim[key] = track[key];
  if (track.gobo !== undefined) {
    aim.gobo = track.gobo;
    aim.rotation = 0;
  }
  if (track.fixedGobo !== undefined) aim.fixedGobo = track.fixedGobo;
  if (track.indexedGobo !== undefined) aim.indexedGobo = track.indexedGobo;
  if (track.secondGobo !== undefined) aim.secondGobo = track.secondGobo;
  if (track.prism1 !== undefined) aim.prism1 = track.prism1;
  if (track.prism2 !== undefined) aim.prism2 = track.prism2;
  for (const key of nativeLanes)
    if (track[key] !== undefined) (aim.native ??= {})[key] = track[key];
}

// Adjacent LEDs on a long strip often hit the very same sample in every
// layer. Precompute exact runs once per geometry. The stars field is
// purposely decorrelated, so looks containing stars take the full path.
function repeatedSamples(full: PixelMaps) {
  const n = full.local.length;
  if (n < 16384) return;
  const fields = Object.keys(full) as (keyof PixelMaps)[];
  const changed = new Uint8Array(n);
  for (const key of fields) {
    if (key === 'stars') continue;
    const values = full[key];
    for (let i = 1; i < n; i++) if (values[i] !== values[i - 1]) changed[i] = 1;
  }
  const starts = [0];
  const indices = new Uint16Array(n);
  // Each entry points to an RGB triple. Abandon compression when it cannot
  // fit a 16-bit offset, or when fewer than half the LEDs share a sample.
  const limit = Math.min(21845, n / 2);
  for (let i = 1; i < n; i++) {
    if (changed[i] && starts.push(i) > limit) return;
    indices[i] = 3 * (starts.length - 1);
  }
  const maps = {} as PixelMaps;
  for (const key of fields) maps[key] = Uint16Array.from(starts, (i) => full[key][i]);
  // Keep the compact endpoints separate. The full-sized RGB destination
  // may be overwritten during expansion before a run's final LED is read.
  const front = new Uint8Array(starts.length * 3);
  const back = new Uint8Array(starts.length * 3);
  return { indices, maps, front, back };
}

function projection(...args: Parameters<typeof project>): Projection {
  const maps = project(...args);
  const n = maps.stage.length;
  if (n <= 1) return { ...maps, local: maps.stage };
  const local = new Uint16Array(n);
  const step = (samples - 1) / (n - 1);
  for (let i = 0; i < n; i++) local[i] = Math.round(i * step) * 3;
  const full = { ...maps, local };
  return { ...full, runs: repeatedSamples(full) };
}

// Most rows only blend into an existing image. Only a bottom layer or a
// large additive run needs bytes. The flag belongs to this read, never to
// the reusable table, which may represent a different cue age next tick.
function overBlack(row: RenderLayer) {
  const pixels = row.overBlack;
  if (!row.blackReady) {
    if (row.layer.blend === 'multiply') pixels.fill(0);
    else for (let j = 0; j < pixels.length; j++)
      pixels[j] = Math.min(255, Math.round(255 * (row.lut[j] * row.amount)));
    row.blackReady = true;
  }
  return pixels;
}

function copyLayer(out: Uint8Array, row: RenderLayer, maps: Projection) {
  const indices = row.local ? maps.local : maps[row.field];
  const pixels = overBlack(row);
  for (let i = 0, j = 0; i < indices.length; i++, j += 3) {
    const at = indices[i];
    out[j] = pixels[at];
    out[j + 1] = pixels[at + 1];
    out[j + 2] = pixels[at + 2];
  }
}

function compositeLayer(out: Uint8Array, row: RenderLayer, maps: Projection) {
  const { layer, lut, local, amount } = row;
  const indices = local ? maps.local : maps[row.field];
  // Decode the mode once per layer. Each LED shares an index for all three
  // channels. Retain the existing quantization between successive layers.
  const mode = layer.blend;
  // An additive field is shared by thousands of LEDs. Adding its
  // pre-rounded value to a byte is exact except within an ulp of a half
  // integer. In that case preserve the original order of operations.
  if (mode === 'add' && indices.length >= 2048) {
    if (row.additiveExact === undefined) {
      row.additiveExact = true;
      for (let i = 0; i < lut.length; i++) {
        const x = 255 * (lut[i] * amount);
        if (!(x >= 0) || Math.abs(x - Math.floor(x) - .5) < 1e-12) {
          row.additiveExact = false;
          break;
        }
      }
    }
    if (row.additiveExact) {
      const add = overBlack(row);
      for (let i = 0, j = 0; i < indices.length; i++, j += 3) {
        const at = indices[i];
        out[j] = Math.min(255, out[j] + add[at]);
        out[j + 1] = Math.min(255, out[j + 1] + add[at + 1]);
        out[j + 2] = Math.min(255, out[j + 2] + add[at + 2]);
      }
      return;
    }
  }
  const op = mode === 'normal' ? 0 : mode === 'screen' ? 1 : mode === 'add' ? 2 : 3;
  const keep = 1 - amount;
  for (let i = 0, j = 0; i < indices.length; i++, j += 3) {
    const at = indices[i];
    out[j] = channel(op, out[j], keep, lut[at] * amount);
    out[j + 1] = channel(op, out[j + 1], keep, lut[at + 1] * amount);
    out[j + 2] = channel(op, out[j + 2], keep, lut[at + 2] * amount);
  }
}

function channel(op: number, base: number, keep: number, value: number) {
  const x =
    op === 0
      ? base * keep + 255 * value
      : op === 1
        ? base + (255 - base) * value
        : op === 2
          ? base + 255 * value
          : base * (keep + value);
  return Math.min(255, Math.round(x));
}

// Keep full-resolution loops independent of the fixture and motion dispatch.
// A float accumulator lets a long chain of fractional faders round only once.
function beginMix(dest: Float64Array, rgb: Uint8Array, prev: Uint8Array | undefined, mix: number) {
  if (!prev) return dest.set(rgb);
  for (let j = 0; j < rgb.length; j++) dest[j] = prev[j] * (1 - mix) + rgb[j] * mix;
}

function finishMix(rgb: Uint8Array, source: Float64Array, gain: number) {
  for (let j = 0; j < rgb.length; j++) rgb[j] = Math.min(255, Math.round(gain * source[j]));
}

// With no executors, write the transition and final intensity directly.
// A wall-sized intermediate buffer and a second full pass aren't needed.
function finishGraded(
  rgb: Uint8Array,
  front: BalanceImage,
  back: BalanceImage,
  to: number,
  from: number,
  gain: number,
) {
  if (!to && !from) return rgb.fill(0);
  const first = to ? front : back;
  const src = first.bytes,
    map = first.indices;
  const old = back.bytes,
    oldMap = back.indices;
  const weight = to || from;
  const both = to && from;
  if (!map && (!both || !oldMap)) {
    for (let j = 0; j < rgb.length; j++)
      rgb[j] = Math.min(255, Math.round(gain * (src[j] * weight + (both ? old[j] * from : 0))));
    return;
  }
  for (let i = 0, j = 0; j < rgb.length; i++, j += 3) {
    const a = map ? map[i] : j;
    const b = both && oldMap ? oldMap[i] : j;
    for (let k = 0; k < 3; k++)
      rgb[j + k] = Math.min(255, Math.round(gain * (src[a + k] * weight + (both ? old[b + k] * from : 0))));
  }
}

function finishBase(rgb: Uint8Array, prev: Uint8Array | undefined, mix: number, gain: number,
                    lookup: { gain: number; table: Uint8Array }) {
  if (!prev && rgb.length >= 6144) {
    const { table } = lookup;
    if (gain !== lookup.gain) {
      for (let i = 0; i < 256; i++) table[i] = Math.round(gain * i);
      lookup.gain = gain;
    }
    for (let j = 0; j < rgb.length; j++) rgb[j] = table[rgb[j]];
    return;
  }
  for (let j = 0; j < rgb.length; j++)
    rgb[j] = Math.round(gain * (prev ? prev[j] * (1 - mix) + rgb[j] * mix : rgb[j]));
}

type MainLook = { bytes: Float64Array; preview?: Aim; physical?: Aim };
const linearFade: Transition = {};

// Save pre-fader colors and logical poses only while a GO can be interrupted.
// On an interruption the previous write bank becomes read-only for the whole
// new fade. Repeated GO reuses the two banks regardless of the number of calls.
class RecallMix {
  private write = new Map<string, MainLook>();
  private read = new Map<string, MainLook>();
  private token?: Recall;
  private nativeMatrix = false;
  frozen = false;

  begin(token: Recall | undefined) {
    if (this.token === token) return;
    this.frozen = !!token && token.chain === this.token?.chain;
    if (this.frozen) [this.read, this.write] = [this.write, this.read];
    this.token = token;
  }

  outgoing(id: string) {
    return this.frozen ? this.read.get(id) : undefined;
  }

  // An interrupted GO reads the last submitted main image. Keep that image's
  // matrix pixels visible until the frozen endpoint has faded away.
  matrix(current: boolean) {
    this.nativeMatrix = current || (this.frozen && this.nativeMatrix);
    return this.nativeMatrix;
  }

  capture(f: Fixture) {
    let look = this.write.get(f.id);
    if (!look) {
      look = { bytes: new Float64Array(f.ledCount * 3) };
      this.write.set(f.id, look);
    }
    return look;
  }
}

// Only compositing scales with the pixel count. Compute color and movement
// from small lookup tables, reusing one RGB buffer per fixture.
export class ShowEngine {
  constructor(readonly speedMasters = new SpeedMasters(), private readonly view: 'stage' | 'output' = 'stage') {
    // Output-only engines expose the same damped motor frame to every reader.
    if (view === 'output') this.frame.aim = this.outputAim;
  }
  private recipes = new RecipeRuntime();
  readonly frame: Frame = { rgb: new Map(), aim: new Map() };
  private spatial = new Map<string, { geometry: string; maps: Projection }>();
  private tables = new Map<Layer, Tables>();
  private stamp = 0;
  private masks = new WeakMap<string[], Set<string>>();
  private ranks = rankHeads([]);
  private drives = new Map<string, HeadDrive>();
  // A separate drive prevents a preview yoke's momentum leaking into a
  // physical cue when exiting, crossfading or muting a houseward look.
  readonly outputAim = new Map<string, Aim>();
  private motorView(f: Fixture, motors: Aim, time: number) {
    const sign = battenSign(f);
    const world = sign ? { ...motors, pan: sign * motors.tilt, tilt: f.tilt } : motors;
    return matchedPose(f, world, this.fittings.get(f.id)!, time);
  }
  // Read the already damped motor targets without advancing either drive.
  // Keep the fixed and muted fixtures at their visual mount positions.
  motorPreview(fixtures: Fixture[], time: number): Frame {
    const aim = new Map(this.frame.aim);
    for (const f of fixtures) {
      const motors = this.outputAim.get(f.id);
      if (f.enabled && motors && this.fittings.has(f.id)) aim.set(f.id, this.motorView(f, motors, time));
    }
    return { ...this.frame, aim };
  }
  private readonly intensityOnly = new Set<string>();
  private readonly intensityCells = new Map<string, number[]>();
  private readonly hardwareStrobe = new Set<string>();
  private readonly fittings = new Map<string, Equipment>();
  private outputDrives = new Map<string, HeadDrive>();
  private lastMotorTick?: number;
  private temp = new Uint8Array(0);
  private readonly gainLookup = { gain: NaN, table: new Uint8Array(256) };
  private mixBuffer = new Float64Array(0);
  private stepImage = { bytes: new Float64Array(0) };
  private stacked = new Uint8Array(0);
  private front = new BalanceImage();
  private back = new BalanceImage();
  private recalls = new RecallMix();
  private marks?: MarkRuntime;
  private surfaces = new Map<PixelTarget, Map<string, PixelMap>>();
  private surfaceRig?: Fixture[];
  private routedMatrix = false;
  private projections?: ReadonlyMap<string, { x: number; y: number }[]>;

  get marking() {
    return !!this.marks?.marking;
  }

  invalidateMarks() {
    this.recipes.clear();
    // In-place mask edits affect both the darkness check and the sampled look.
    this.masks = new WeakMap();
    this.marks = undefined;
  }

  /** Reuse a prepared immutable rig only for detached timeline samples.
   * Without motionTime the drives snap to each requested pose. Discard
   * the concert layers' onset, laser and particle state as well as any
   * phase offsets and prepositioning decisions from the previous seek. */
  resetScoreHistory() {
    this.tables.clear();
    this.speedMasters.clear();
    this.invalidateMarks();
    this.recalls = new RecallMix();
  }

  private bindPixels(fixtures: Fixture[]) {
    this.surfaceRig = fixtures;
    this.surfaces.clear();
    this.routedMatrix = fixtures.some(f => f.kind === 'matrix' && f.pixelFeed !== undefined);
  }

  prepare(fixtures: Fixture[], projections?: ReadonlyMap<string, { x: number; y: number }[]>, resetSpeed = true) {
    if (resetSpeed) this.speedMasters.clear();
    this.recipes.clear();
    this.bindPixels(fixtures);
    this.projections = projections;
    this.recalls = new RecallMix();
    this.invalidateMarks();
    const old = this.spatial;
    this.spatial = new Map();
    this.frame.rgb.clear();
    this.frame.aim.clear();
    this.outputAim.clear();
    this.intensityOnly.clear();
    this.intensityCells.clear();
    this.hardwareStrobe.clear();
    this.fittings.clear();
    this.ranks = rankHeads(fixtures);
    for (const id of this.drives.keys()) if (!this.ranks.has(id)) this.drives.delete(id);
    for (const id of this.outputDrives.keys()) if (!this.ranks.has(id)) this.outputDrives.delete(id);
    const stripDesk = fixtures.every((f) => f.kind === 'strip');
    const single = fixtures.length === 1;
    for (const f of fixtures) {
      if (this.ranks.has(f.id)) this.fittings.set(f.id, equipment(f));
      if (f.personality?.channels.some((c) => c.role === 'strobe')) this.hardwareStrobe.add(f.id);
      if (isIntensityOnly(f)) this.intensityOnly.add(f.id);
      else if (f.personality && f.personality.cells > 1) {
        const colorRoles = new Set(['red', 'green', 'blue', 'cyan', 'magenta', 'yellow', 'wheel']);
        const colored = new Set<number>();
        for (const ch of f.personality.channels) {
          if (ch.cell && colorRoles.has(ch.role)) colored.add(ch.cell);
        }
        const mono: number[] = [];
        for (let c = 1; c <= f.personality.cells; c++) {
          if (!colored.has(c)) mono.push(c - 1);
        }
        if (mono.length && mono.length < f.personality.cells) this.intensityCells.set(f.id, mono);
      }
      this.frame.rgb.set(f.id, new Uint8Array(f.ledCount * 3));
      const home = { pan: f.pan, tilt: f.tilt };
      if (this.view === 'stage') this.frame.aim.set(f.id, home);
      this.outputAim.set(f.id, motorPose(f, home));
      if (this.ranks.has(f.id) && !this.outputDrives.has(f.id)) {
        this.outputDrives.set(f.id, new HeadDrive(this.outputAim.get(f.id)!));
        if (this.view === 'stage') this.drives.set(f.id, new HeadDrive(home));
      }
      // Moving one fixture or changing patch data should not re-project a whole video wall.
      const geometry = [f.kind, f.x, f.y, f.width, f.height, f.rotation, f.ledCount, stripDesk, single].join(
        '/',
      );
      const saved = old.get(f.id);
      const path = projections?.get(f.id);
      if (path?.length === f.ledCount)
        this.spatial.set(f.id, { geometry: 'custom', maps: projection(path, false, false) });
      else if (saved?.geometry === geometry) this.spatial.set(f.id, saved);
      else {
        const coords = computeFixtureLedCoords(f, f.ledCount);
        this.spatial.set(f.id, { geometry, maps: projection(coords, stripDesk, single) });
      }
      if (this.temp.length < f.ledCount * 3) this.temp = new Uint8Array(f.ledCount * 3);
    }
  }

  private compile(
    p: Clock,
    audio: AudioAnalysisFrame,
    bpm: number,
    show: Show,
    outgoing = false,
    executor = false,
    bank = this.tables,
  ): CompiledLook {
    const cue = outgoing ? p.previous! : p.cue;
    const age = Math.max(0, (outgoing ? p.previousAge : p.cueAge) ?? p.time - cue.time);
    const arc = cue.arc;
    const colors = arc && arcColors(arc.palette);
    const pace = arc ? arc.motion / 100 : 1;
    const singleStrip = show.fixtures.length === 1 && show.fixtures[0].kind === 'strip';
    const rows = cue.layers
      .filter((l) => l.enabled)
      .reverse()
      .map((l, _i, all) => {
        // Main, outgoing and executor looks can share the same snapshot, each
        // sampled at a different age. Keep one table per simultaneous read.
        let tables = bank.get(l);
        if (!tables) {
          tables = { entries: [], used: 0, stamp: this.stamp };
          bank.set(l, tables);
        } else if (tables.stamp !== this.stamp) {
          tables.used = 0;
          tables.stamp = this.stamp;
        }
        const entry = (tables.entries[tables.used++] ??= {
          lut: new Float32Array(samples * 3),
          overBlack: new Uint8Array(samples * 3),
        });
        if (l.effect === 'concert') entry.concert ??= new ModularConcertEngine();
        const mapped = colors && arcLayerColors(cue, l, colors);
        const source = mapped ? { ...l, colors: mapped } : l;
        const row = table(source, audio, p.time, age, entry, bpm, pace, all.length === 1);
        if (source.focusPath?.active) row.pathAim = focusPathFrame(source.focusPath, age);
        if (mapped) finishPalette(row, arc!.palette === 'rainbow', p.time, singleStrip);
        if (l.mask) {
          if (!this.masks.has(l.mask)) this.masks.set(l.mask, new Set(l.mask));
          row.mask = this.masks.get(l.mask);
        }
        return row;
      });
    let pixels: CompiledLook['pixels'];
    if (cue.pixels) {
      // Use the score grid so consecutive cues on the same surface stay
      // phase aligned. A manual GO advances on its own cue-age clock.
      const beat = (cue.time + age - (show.beatOffset ?? 0)) * bpm / 60;
      pixels = new Map();
      for (const track of pixelLooks(cue)) {
        const { target } = track;
        if (!this.surfaces.has(target)) this.surfaces.set(target, pixelMaps(show.fixtures, target, f => {
          const custom = this.projections?.get(f.id);
          return custom?.length === f.ledCount ? custom : computeFixtureLedCoords(f, f.ledCount);
        }));
        pixels.set(target, { brush: pixelBrush(cue, track, beat, audio), maps: this.surfaces.get(target)! });
      }
    }
    const baseTracking = executor ? undefined : trackingAt(show.cues, cue, age);
    return {
      rows, pixels, baseTracking,
      balance: arcBalance(show, cue, age, bpm, executor, p),
      aperture: arc && aperture(arc.width),
      ...this.recipes.sample(show, cue, age, bpm, this.speedMasters, baseTracking),
    };
  }

  private markFrame(p: Playback, bpm: number, skipped?: number) {
    if (p.suppressMarks) {
      this.marks = undefined;
      return;
    }
    const { show } = p;
    if (!this.marks?.matches(show, bpm)) this.marks = new MarkRuntime(show, bpm);
    // References are sampled only on cue changes. Share a compiled look
    // across heads, isolating future looks from the concert engine's history.
    let looks: Map<string, CompiledLook> | undefined;
    const active = this.marks.begin(
      p,
      (f, index, time, cueAge, live) => {
        const cue = show.cues[index];
        if (!cue) {
          const { pan, tilt, zoom, focusDistance, iris, frost, framing, gobo } = f;
          const home = { pan, tilt, zoom, focusDistance, iris, frost, framing, gobo };
          if (f.personality?.catalog) beamDefaults(f.personality, home);
          return { preview: home, physical: home };
        }
        const key = [index, time, cueAge, live].join('/');
        const audio = live ? p.audio : EMPTY_AUDIO_ANALYSIS;
        let look = looks?.get(key);
        if (!look) {
          look = this.compile({ cue, time, cueAge }, audio, bpm, show, false, false, new Map());
          (looks ??= new Map()).set(key, look);
        }
        const rank = this.ranks.get(f.id)!;
        return {
          preview: arcPose(f, show, rank, cue, look, time, audio, true),
          physical: arcPose(f, show, rank, cue, look, time, audio, false),
        };
      },
      (id) => this.recalls.outgoing(id),
      skipped,
    );
    return active ? this.marks : undefined;
  }

  private compileExecutors(p: Playback, bpm: number, hasTracking: boolean) {
    if (!p.executors?.length || p.blackout || !p.show.master) return;
    const buses: CompiledExecutor[] = [];
    for (const frame of p.executors) {
      if (frame.tracking) continue;
      if (
        !(frame.level > 0) ||
        !Number.isFinite(frame.level) ||
        !Number.isFinite(frame.mix) ||
        !Number.isFinite(frame.time) ||
        !Number.isFinite(frame.cueAge) ||
        (frame.previousAge !== undefined && !Number.isFinite(frame.previousAge))
      )
        continue;
      const level = clamp(frame.level);
      const mix = frame.previous ? clamp(frame.mix) : 1;
      const transition = mix < 1 ? (frame.cue.transition ?? (frame.cue.recipes ? linearFade : undefined)) : undefined;
      const layers:CompiledLook=mix > 0 || transition ? this.compile(frame, p.audio, bpm, p.show, false, true) : { rows: [] };
      if (transition && this.stepImage.bytes.length < this.temp.length)
        this.stepImage.bytes = new Float64Array(this.temp.length);
      buses.push({
        frame,
        transition,
        parts: transition && compilePartClocks(transition, mix, frame.cue.fade,layers.times,cueDuration(frame.cue)),
        layers,
        prev: frame.previous && mix < 1 ? this.compile(frame, p.audio, bpm, p.show, true, true) : undefined,
        // A timed step needs both full images, even for snap keys on GO.
        incoming: transition ? level : level * mix,
        outgoing: transition ? level : level * (1 - mix),
      });
    }
    if (!buses.length && !hasTracking) return;
    if (this.stacked.length < this.temp.length) this.stacked = new Uint8Array(this.temp.length);
    return buses;
  }

  render(p: Playback) {
    this.frame.fxTime = p.fxTime ?? p.time;
    const { show, cue, mix, time } = p;
    // A skipped fixture (blackout, solo or zero master) must not bank travel
    // for its next lit frame. A replayed timestamp cannot grant travel twice.
    const now = p.motionTime ?? p.liveZoomTime;
    const lastTick = this.lastMotorTick;
    const zoomSeconds = now === undefined || lastTick === undefined ? undefined : clamp(now - lastTick, 0, 0.1);
    this.lastMotorTick = now === undefined ? undefined : Math.max(now, lastTick ?? now);
    // Same-patch set changes keep the drive state but can reassign a pixel feed.
    if (show.fixtures !== this.surfaceRig) this.bindPixels(show.fixtures);
    this.stamp++;
    const bpm =
      p.choreographyBpm && Number.isFinite(p.choreographyBpm) && p.choreographyBpm > 0
        ? p.choreographyBpm
        : show.bpm;
    const layers = this.compile(p, p.audio, bpm, show);
    const fading = p.previous && mix < 1;
    const recall = fading ? p.recall : undefined;
    this.recalls.begin(recall);
    // Two recalls can arrive inside one display interval. If no frame of
    // this chain was submitted, continue from its original cue and clock.
    const skipped =
      recall?.interrupted && !this.recalls.frozen && recall.origin !== undefined
        ? show.cues[recall.origin]
        : undefined;
    const previous = skipped ?? p.previous;
    const outgoing = skipped ? { ...p, previous, previousAge: recall!.originAge + (p.cueAge ?? 0) } : p;
    const prev =
      fading && !this.recalls.frozen ? this.compile(outgoing, p.audio, bpm, show, true) : undefined;
    const trackedMatrix = !!(layers.tracking || prev?.tracking) && show.fixtures.some(f =>
      f.kind === 'matrix' && (layers.tracking?.has(f.id) || prev?.tracking?.has(f.id)));
    this.frame.matrixImage = this.recalls.matrix(
      this.routedMatrix || trackedMatrix || hasMatrix(cue) || !!(fading && hasMatrix(previous)),
    );
    const transition = fading ? (cue.transition ?? (recall || layers.times?.length ? linearFade : undefined)) : undefined;
    const parts = transition && compilePartClocks(transition, mix, cue.fade,layers.times,cueDuration(cue));
    // A prepositioned path holds the incoming yoke at its arrival phase
    // until the base fade ends. Light, gobo and zoom keep their own clocks.
    const cueAge = p.cueAge ?? Math.max(0, time - cue.time);
    const landAt = transition?.landPosition ? time + Math.max(0, cue.fade - cueAge) : time;
    const arrival = landAt > time && cue.tracking ? trackingAt(show.cues, cue, cue.fade) : layers.baseTracking;
    const landing =
      landAt > time && (arrival !== layers.baseTracking || layers.rows.some((row) => row.pathAim))
        ? {
            ...layers,
            tracking: arrival === layers.baseTracking
              ? layers.tracking
              : this.recipes.sample(show, cue, cueAge, bpm, this.speedMasters, arrival).tracking,
            rows: layers.rows.map((row) =>
              row.pathAim ? { ...row, pathAim: focusPathFrame(row.layer.focusPath!, cue.fade) } : row,
            ),
          }
        : layers;
    const words = show.lyrics?.length ? activeLyrics(show.lyrics, p.fxTime ?? p.time) : undefined;
    const claims = !p.blackout && show.master && p.executors?.some(frame => frame.tracking)
      ? playbackClaims(p.executors) : undefined;
    const buses = this.compileExecutors(p, bpm, !!claims?.size);
    if (claims?.size && show.fixtures.some(f => f.kind === 'matrix' && claims.has(f.id)))
      this.frame.matrixImage = true;
    if (buses?.some(({frame}) => hasMatrix(frame.cue) || (frame.mix < 1 && hasMatrix(frame.previous))))
      this.frame.matrixImage = true;
    if(buses?.some(b=>(b.layers.tracking||b.prev?.tracking)&&show.fixtures.some(f=>f.kind==='matrix'&&(b.layers.tracking?.has(f.id)||b.prev?.tracking?.has(f.id)))))this.frame.matrixImage=true;
    const marks = this.markFrame(p, bpm, skipped && recall?.origin);
    // A detached encoder has no 3D viewer. Only share the logical pose
    // when there are no independent overlays, marks or recall buffers.
    // Pan/tilt flyouts and spin simulation must never feed the output drive.
    const stage = this.view === 'stage';
    const singlePose = !stage && !marks && !recall && !buses && !claims?.size &&
      !p.programmer && !p.pickups && !p.probe;
    // A recorded live look is now part of the cue. Only transient overlays
    // take precedence over the mark on their respective fixture masks.
    const overlay = marks?.overlay(cue);
    const prevOverlay = marks && prev && previous && marks.overlay(previous);
    const graded = layers.balance || prev?.balance || layers.aperture || prev?.aperture ||
      layers.tracking || prev?.tracking;
    // Reuse room for the largest fixture, regardless of bus count or rig size.
    if ((buses || (transition && !recall)) && this.mixBuffer.length < this.temp.length)
      this.mixBuffer = new Float64Array(this.temp.length);
    for (const [l, entry] of this.tables) if (entry.stamp !== this.stamp) this.tables.delete(l);
    const count = show.fixtures.length;
    for (let ordinal = 0; ordinal < count; ordinal++) {
      const f = show.fixtures[ordinal];
      const rgb = this.frame.rgb.get(f.id)!;
      const probe = p.probe?.fixture === f.id ? p.probe : undefined;
      const manual = p.programmer?.get(f.id);
      if (manual && f.kind === 'matrix') this.frame.matrixImage = true;
      const intensity =
        p.blackout || !f.enabled || (p.solo && p.solo !== f.group) ? 0 : show.master * show.levels[f.group];
      if (!intensity && !recall) {
        rgb.fill(0);
        continue;
      }
      const rank = this.ranks.get(f.id);
      const held = recall && this.recalls.outgoing(f.id);
      const capture = recall && this.recalls.capture(f);
      const timing = transition && fixtureTiming(transition, mix, f, ordinal, count, parts);
      let overridden = !!(
        (overlay && layers.rows.some((row) => row.layer.liveOverlay && applies(row, f))) ||
        (prevOverlay && prev.rows.some((row) => row.layer.liveOverlay && applies(row, f)))
      );
      let preview: Aim | undefined, physical: Aim | undefined;
      // Skip the visual pass on detached output. Keep the two passes distinct
      // when an operator, recall buffer or stage can observe either pose.
      if (rank) for (let pass = singlePose ? 1 : 0; pass < 2; pass++) {
        const visual = pass === 0;
        const aim = arcPose(f, show, rank, cue, layers, time, p.audio, visual);
        if (landAt > time && timing?.row?.position) {
          const target = arcPose(f, show, rank, cue, landing, landAt, p.audio, visual);
          aim.pan = target.pan;
          aim.tilt = target.tilt;
        }
        const from = held
          ? visual
            ? held.preview
            : held.physical
          : prev && previous && arcPose(f, show, rank, previous, prev, time, p.audio, visual);
        if (from && marks && !held && !overridden) marks.depart(ordinal, from, visual);
        const pose = from ? blendPose(f, from, aim, timing?.position ?? mix, timing?.beam, timing?.detail) : aim;
        if (visual) preview = pose;
        else physical = pose;
      }
      if (singlePose) preview = physical;
      let motionOverride = false;
      const { maps } = this.spatial.get(f.id)!;
      const dest = this.mixBuffer;
      if (timing) {
        const to = this.paint(layers, f, rgb, maps, this.front);
        const from = held ?? (this.paint(prev!, f, this.temp, maps, this.back) ? this.back : undefined);
        transitionPixels(capture?.bytes ?? dest, f.ledCount, to ? this.front : undefined, from, timing, 0, probe?.fade);
        if (probe) probe.timing = {position:timing.position,beam:timing.beam,detail:timing.detail};
        if (capture) {
          capture.preview = preview;
          capture.physical = physical;
          if (!intensity) {
            rgb.fill(0);
            continue;
          }
          // Playback overlays can change independently or release on the GO.
          if (buses) dest.set(capture.bytes);
        }
      } else if (graded) {
        // Apply both grades to complete looks before the cue transition.
        // Missing layers fade to black on the main bus, unlike a transparent
        // playback. Both scratch images can be reused as soon as this is mixed.
        const weight = prev ? mix : 1;
        const to = weight && this.paint(layers, f, rgb, maps, this.front) ? weight : 0;
        const from = prev && this.paint(prev, f, this.temp, maps, this.back) ? 1 - mix : 0;
        if (buses) {
          if (to + from < 1) dest.fill(0, 0, rgb.length);
          if (to || from) mixExecutor(dest, rgb.length, 'replace', this.front, this.back, to, from);
        } else {
          if (probe) {
            const i = (probe.cell-1)*3;
            const a = this.front.indices?.[probe.cell-1] ?? i, b = this.back.indices?.[probe.cell-1] ?? i;
            probe.main = [0,1,2].map(k => (to ? this.front.bytes[a+k]*to : 0) + (from ? this.back.bytes[b+k]*from : 0));
          }
          finishGraded(rgb, this.front, this.back, to, from, intensity);
        }
      } else {
        if (!this.paint(layers, f, rgb, maps)) rgb.fill(0);
        if (prev && !this.paint(prev, f, this.temp, maps)) this.temp.fill(0, 0, rgb.length);
        if (buses) beginMix(dest, rgb, prev ? this.temp : undefined, mix);
        else if (probe) {
          const back = prev && sampleCell(this.temp, probe.cell, 1-mix);
          probe.main = sampleCell(rgb, probe.cell, prev ? mix : 1).map((x,i)=>x+(back?.[i]??0));
        }
      }
      if (probe) {
        if (timing || buses) probe.main = sampleCell(!buses && capture ? capture.bytes : dest,probe.cell);
        probe.mainPose = samplePose(physical);
      }
      if (buses) {
        for (const { frame, layers, prev, incoming, outgoing, transition, parts } of buses) {
          const to = incoming && this.paint(layers, f, this.stacked, maps, this.front) ? incoming : 0;
          const from = outgoing && prev && this.paint(prev, f, this.temp, maps, this.back) ? outgoing : 0;
          if (!to && !from) continue;
          overridden = true;
          const step = transition && fixtureTiming(transition, clamp(frame.mix), f, ordinal, count, parts);
          if (step) {
            // Outside a step's mask, fade back to the lower bus. Multiplying
            // by white and adding or taking HTP with black are transparent.
            const through = frame.blend === 'replace' ? dest : frame.blend === 'multiply' ? 255 : 0;
            transitionPixels(
              this.stepImage.bytes,
              f.ledCount,
              to ? this.front : undefined,
              from ? this.back : undefined,
              step,
              through,
            );
            mixExecutor(dest, rgb.length, frame.blend, this.stepImage, this.back, incoming, 0);
          } else mixExecutor(dest, rgb.length, frame.blend, this.front, this.back, to, from);
          if (frame.motion && rank && preview && physical) {
            motionOverride = true;
            // Resolve both paths against their own lower-priority targets.
            // The final motor drive runs once, after all motion faders.
            const move = (base: Aim, visual: boolean) => {
              const a = from
                ? arcPose(f, show, rank, frame.previous!, prev!, frame.time, p.audio, visual)
                : undefined;
              const b = to
                ? arcPose(f, show, rank, frame.cue, layers, frame.time, p.audio, visual)
                : undefined;
              if (step) {
                if (a && b) {
                  const target = blendPose(f, a, b, step.position, step.beam, step.detail);
                  return incoming === 1 ? target : blendPose(f, base, target, incoming);
                }
                return blendPose(f, base, (a ?? b)!, step.position, step.beam, step.detail, incoming, !b);
              }
              const target = a && b ? blendPose(f, a, b, frame.mix) : (a ?? b)!;
              return to + from === 1 ? target : blendPose(f, base, target, to + from);
            };
            preview = move(preview, true);
            physical = move(physical, false);
          }
          if (probe) probe.layers.push({
            slot:frame.handle, step:frame.step===undefined?undefined:frame.step+1,
            mode:frame.blend, mix:frame.mix, level:frame.level, motion:frame.motion,
            rgb:sampleCell(dest,probe.cell), pose:frame.motion ? samplePose(physical) : undefined,
          });
        }
      }
      const owners = claims?.get(f.id);
      if (owners?.length) {
        // Do not write back into the interrupted-recall buffers.
        if (preview) preview = { ...preview };
        if (physical) physical = { ...physical };
        mixClaims(owners, f, ordinal, count, dest, undefined, undefined, layers.tracking?.get(f.id), probe);
        if (probe) probe.claimed = sampleCell(dest,probe.cell);
      }
      if (timing || buses) finishMix(rgb, !buses && capture ? capture.bytes : dest, intensity);
      else if (!graded && (prev || intensity !== 1)) {
        finishBase(rgb, prev ? this.temp : undefined, mix, intensity, this.gainLookup);
      }
      const ink = words?.[f.group];
      if (probe) {
        probe.gain = sampleCell(rgb,probe.cell);
        probe.lyrics = !!ink;
        probe.programmer = !!manual;
      }
      if (ink) tintLyric(ink, f, rgb, count === 1);
      // All buses have finished using the accumulator. Keep the held image
      // outside the main recall buffers, including on interrupted fades.
      if (manual && (manual.level !== undefined || manual.color || manual.cells?.size)) {
        if (this.mixBuffer.length < rgb.length) this.mixBuffer = new Float64Array(rgb.length);
        this.mixBuffer.set(rgb);
        applyTracking(this.mixBuffer, rgb.length, manual, intensity);
        finishMix(rgb, this.mixBuffer, 1);
      }
      // Intensity-only fixtures cannot display the RGB tint of a cue.
      // Show each cell's transmitted peak value in the preview as well.
      if (this.intensityOnly.has(f.id)) {
        for (let k = 0; k < rgb.length; k += 3)
          rgb[k] = rgb[k + 1] = rgb[k + 2] = Math.max(rgb[k], rgb[k + 1], rgb[k + 2]);
      } else {
        const mono = this.intensityCells.get(f.id);
        if (mono) {
          for (const cell of mono) {
            const k = cell * 3;
            rgb[k] = rgb[k + 1] = rgb[k + 2] = Math.max(rgb[k], rgb[k + 1], rgb[k + 2]);
          }
        }
      }
      // Software strobe gating for fixtures without a dedicated DMX strobe channel.
      // Fixtures with hardware strobe channels carry aim.strobe to DMX and gate in GPU preview.
      const activeStrobe = preview?.strobe ?? f.strobe;
      if (activeStrobe && activeStrobe.mode !== 'open' && activeStrobe.rate > 0 && !this.hardwareStrobe.has(f.id)) {
        const gate = sampleStrobe(activeStrobe, time, fixtureSeed(f.id));
        if (gate <= 0) rgb.fill(0);
        else if (gate < 1) {
          for (let k = 0; k < rgb.length; k++) rgb[k] = Math.round(rgb[k] * gate);
        }
      }
      if (preview && physical) {
        marks?.apply(ordinal, f, rgb, preview, physical, overridden);
        if (probe && marks) probe.marked = samplePose(physical);
        if (owners?.length) mixClaims(owners, f, ordinal, count, undefined, preview, physical, undefined, probe);
        if (manual && Object.keys(manual).some((k) => k !== 'color' && k !== 'level' && k !== 'cells')) {
          // Preserve both the recall and the mark's last pose, including
          // independently programmed framing blades nested under native.
          preview = { ...preview, native: preview.native && { ...preview.native } };
          physical = { ...physical, native: physical.native && { ...physical.native } };
          applyPose(f, preview, manual);
          applyPose(f, physical, manual);
        }
        const pickup = p.pickups?.get(f.id);
        if (pickup) {
          // Keep the underlying recalled look intact for a clean operator release.
          preview = { ...preview };
          physical = { ...physical };
          overlayPickup(f,pickup,rgb,preview,physical);
        }
        if (f.personality) {
          if (stage) fitBeam(f.personality, preview);
          fitBeam(f.personality, physical);
        }
        if (stage && (show.equipmentPreview || f.matchedPreview))
          preview = matchedPose(f, preview, this.fittings.get(f.id)!, time);
        const goal = motorPose(f, physical);
        if (p.probe?.zoomTargets) p.probe.zoomTargets[ordinal] = goal.zoom ?? NaN;
        // Follow only axes whose final motor targets still match the
        // keyframes. A color override cannot make a walking target lag.
        // A rotated batten's tilt drives world pan.
        const base = cue.tracking && !fading && !pickup && layers.baseTracking?.get(f.id);
        let zoom: ZoomSample | undefined;
        if (base) {
          const pan = goal.pan === base.pan ? instruction(cue, f.id, 'pan')?.keys : undefined;
          const tilt = goal.tilt === base.tilt ? instruction(cue, f.id, 'tilt')?.keys : undefined;
          if (pan || tilt) {
            if (stage) {
              if (battenSign(f)) followAxes(preview, tilt);
              else followAxes(preview, pan, tilt);
            }
            followAxes(goal, pan, tilt);
          }
          // An operator or executor can take ownership at the exact same
          // angle. Releasing it must start a new run of the recorded move.
          if (
            base.zoom !== undefined &&
            goal.zoom === base.zoom &&
            manual?.zoom === undefined &&
            !motionOverride &&
            !owners?.some((c) => c.attr === 'zoom')
          ) {
            const keys = instruction(cue, f.id, 'zoom')?.keys;
            const range = keys && this.fittings.get(f.id)?.range;
            if (keys && range && base.zoom >= range[0] && base.zoom <= range[1])
              zoom = { keys, age: cueAge, target: base.zoom, span: range[1] - range[0] };
          }
        }
        // Only validated modes with known endpoints accept a fixture rate.
        // Apply it after every source has had its turn, including a release.
        const rate = f.zoomRate;
        const range = rate !== undefined && this.fittings.get(f.id)?.range;
        const lensTravel = range && rate !== undefined
          ? { range, step: zoomSeconds === undefined ? undefined : rate * zoomSeconds }
          : undefined;
        if (probe) {
          probe.goal = samplePose(goal);
          probe.pickup = !!pickup;
        }
        const motors = this.outputDrives.get(f.id)!.update(goal, p.motionTime, zoom, lensTravel, singlePose);
        this.outputAim.set(f.id, motors);
        if (stage) {
          const visual = this.drives.get(f.id)!.update(
            preview,
            p.motionTime,
            preview.zoom === goal.zoom ? zoom : undefined,
            lensTravel,
          );
          // Inspect the output drive AFTER damping. Never send the audience flyout
          // back to the drive or apply a second round of preview smoothing to it.
          this.frame.aim.set(f.id, show.outputAimPreview ? this.motorView(f, motors, time) : visual);
        }
      }
    }
    return this.frame;
  }
  private paint(look: CompiledLook, f: Fixture, out: Uint8Array, maps: Projection, image?: BalanceImage) {
    const { rows: layers, balance, aperture } = look;
    const tracked = look.tracking?.get(f.id);
    // A group override wins regardless of command or file order. Removing
    // it reveals the continuous parent image at the same beat and position.
    let track;
    const bank = look.pixels && pixelInput(f);
    if (look.pixels && bank) {
      const local = look.pixels.get(bank);
      track = local?.maps.has(f.id) ? local : look.pixels.get(pixelKind(bank));
    }
    const surface = track?.maps.get(f.id);
    let bottom: RenderLayer | undefined;
    let stacked = !!surface;
    const runs = !surface && !tracked?.cells && image && maps.runs && !layers.some((row) => row.field === 'stars') ? maps.runs : undefined;
    const projected = runs?.maps ?? maps;
    if (runs) out = image === this.front ? runs.front : runs.back;
    if (surface) paintPixels(out, surface, track!.brush);
    for (const row of layers) {
      if (surface && !row.layer.liveOverlay) continue;
      if (!applies(row, f)) continue;
      if (!stacked) {
        if (!bottom) { bottom = row; continue; }
        copyLayer(out, bottom, projected);
        stacked = true;
      }
      compositeLayer(out, row, projected);
    }
    const crop = aperture && f.kind === 'strip' && f.ledCount > 1;
    if (!stacked) {
      if (!bottom) {
        if (!image || (tracked?.level === undefined && !tracked?.cells)) return false;
        // An explicit level can light a fixture outside all layer masks.
        out.fill(0, 0, f.ledCount * 3);
        image.set(f, out, runs?.indices, undefined, tracked);
        return true;
      }
      if (image && !crop) {
        image.set(f, overBlack(bottom), bottom.local ? maps.local : maps[bottom.field], balance, tracked);
        return true;
      }
      copyLayer(out, bottom, projected);
    }
    if (crop) {
      const index = projected.local;
      // Even short bars have no central emitter. Keep the closest pair
      // inside the iris instead of accidentally extinguishing the bar.
      const middle = (f.ledCount - 1) / 2;
      for (let i = 0, j = 0; i < index.length; i++, j += 3) {
        const gain = !runs && Math.abs(i - middle) <= 0.5 ? 1 : aperture[index[i] / 3];
        out[j] = Math.round(out[j] * gain);
        out[j + 1] = Math.round(out[j + 1] * gain);
        out[j + 2] = Math.round(out[j + 2] * gain);
      }
    }
    if (image) image.set(f, out, runs?.indices, balance, tracked);
    return true;
  }
}

export function toStrip(frame: Frame, fixtures: Fixture[], count: number): RGB[] {
  const total = fixtures.reduce((sum, f) => sum + f.ledCount, 0);
  if (!total) return Array.from({ length: count }, () => [0, 0, 0]);
  let fi = 0,
    start = 0;
  return Array.from({ length: count }, (_, i) => {
    const index = Math.floor(((i + 0.5) * total) / count);
    while (index >= start + fixtures[fi].ledCount) start += fixtures[fi++].ledCount;
    const colors = frame.rgb.get(fixtures[fi].id)!;
    const j = (index - start) * 3;
    return [colors[j] / 255, colors[j + 1] / 255, colors[j + 2] / 255];
  });
}
