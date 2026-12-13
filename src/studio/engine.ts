import type { AudioAnalysisFrame, RGB, StageGroupRole } from '../types';
import { ModularConcertEngine } from '../engine/concertRig';
import { hexToRgb } from '../engine/math';
import { computeFixtureLedCoords } from '../engine/stageDesigner';
import { clamp, type Cue, type Layer, type Show, type Fixture } from './model';
import { motionTable, project, samples, type Maps, type Motion } from './motion';
import { blendPose, HeadDrive, rankHeads, targetPose, type Aim } from './heads';
import type { ExecutorFrame } from './executors';
import { mixExecutor } from './executorMix';
import { BalanceImage, type CueBalance } from './balance';
import { resolveChoreography } from './choreography';
import { fixtureTiming, transitionPixels, type Transition } from './transition';
import type { Recall } from './cueStack';

const tau = Math.PI * 2;
type RenderLayer = Motion & {
  layer: Layer;
  mask?: Set<string>;
  lut: Float32Array;
  overBlack: Uint8Array;
  amount: number;
  local: boolean;
};
type Cache = { lut: Float32Array; overBlack: Uint8Array; concert?: ModularConcertEngine };
type Tables = { entries: Cache[]; used: number; stamp: number };
type PixelMaps = Maps & { local: Uint16Array };
type Projection = PixelMaps & { runs?: ReturnType<typeof repeatedSamples> };
type Clock = Pick<Playback, 'cue' | 'previous' | 'time' | 'cueAge'> & { previousAge?: number };
type CompiledExecutor = {
  frame: ExecutorFrame;
  layers: RenderLayer[];
  prev?: RenderLayer[];
  transition?: Transition;
  incoming: number;
  outgoing: number;
};
export interface Frame {
  fxTime?: number;
  rgb: Map<string, Uint8Array>;
  aim: Map<string, Aim>;
}
export interface Playback {
  fxTime?: number;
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
): RenderLayer {
  const score = source.choreography ? resolveChoreography(source, (age * bpm) / 60) : undefined;
  const l = score?.layer ?? source;
  const turns = score?.turns;
  const angle = turns === undefined ? undefined : tau * turns;
  const { lut, overBlack, concert: engine } = cache;
  const power = l.signal === 'off' ? 1 : clamp(a[l.signal]);
  const amount = l.level * (1 - l.amount * (1 - power)) * (score?.level ?? 1);
  const motion = motionTable(l, a, t, age, lut, score);
  if (motion) return { layer: l, lut, overBlack, amount, local: false, ...motion, turns };
  const speed = t * l.speed;
  const local = ['pixels', 'pulse', 'spark', 'concert', 'radial', 'sound', 'marquee', 'tracer'].includes(
    l.effect,
  );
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
      motionSpeed: Math.max(0.25, l.speed),
      contrast: l.spread,
    },
    a,
    // The modular phaser also keeps live onset and particle histories.
    // Feed it phrase-local seconds without discarding that ongoing state.
    score ? (score.progress * source.choreography!.beats * 60) / bpm : t,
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
      case 'solid':
        v = 0;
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

function copyLayer(out: Uint8Array, row: RenderLayer, maps: Projection) {
  const indices = row.local ? maps.local : maps[row.field];
  const pixels = row.overBlack;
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

function finishBase(rgb: Uint8Array, prev: Uint8Array | undefined, mix: number, gain: number) {
  for (let j = 0; j < rgb.length; j++)
    rgb[j] = Math.round(gain * (prev ? prev[j] * (1 - mix) + rgb[j] * mix : rgb[j]));
}

function motorPose(f: Fixture, aim: Aim): Aim {
  if (f.optic !== 'batten') return aim;
  const roll = Math.sin((f.rotation * Math.PI) / 180);
  // The same motor turns about the vertical axis after a quarter turn
  // of the entire bar. Its center and sense depend on mounting orientation.
  return Math.abs(roll) > 0.707 ? { ...aim, pan: 0, tilt: clamp(Math.sign(roll) * aim.pan, -90, 90) } : aim;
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
  private outputDrives = new Map<string, HeadDrive>();
  private temp = new Uint8Array(0);
  private mixBuffer = new Float64Array(0);
  private stepImage = { bytes: new Float64Array(0) };
  private stacked = new Uint8Array(0);
  private front = new BalanceImage();
  private back = new BalanceImage();
  private recalls = new RecallMix();

  prepare(fixtures: Fixture[], projections?: ReadonlyMap<string, { x: number; y: number }[]>) {
    this.recalls = new RecallMix();
    const old = this.spatial;
    this.spatial = new Map();
    this.frame.rgb.clear();
    this.frame.aim.clear();
    this.outputAim.clear();
    this.ranks = rankHeads(fixtures);
    for (const id of this.drives.keys()) if (!this.ranks.has(id)) this.drives.delete(id);
    for (const id of this.outputDrives.keys()) if (!this.ranks.has(id)) this.outputDrives.delete(id);
    const stripDesk = fixtures.every((f) => f.kind === 'strip');
    const single = fixtures.length === 1;
    for (const f of fixtures) {
      this.frame.rgb.set(f.id, new Uint8Array(f.ledCount * 3));
      this.frame.aim.set(f.id, { pan: f.pan, tilt: f.tilt });
      this.outputAim.set(f.id, motorPose(f, this.frame.aim.get(f.id)!));
      if (this.ranks.has(f.id) && !this.drives.has(f.id)) {
        this.outputDrives.set(f.id, new HeadDrive(this.outputAim.get(f.id)!));
        this.drives.set(f.id, new HeadDrive(this.frame.aim.get(f.id)!));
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

  private compile(p: Clock, audio: AudioAnalysisFrame, bpm: number, outgoing = false) {
    const cue = outgoing ? p.previous! : p.cue;
    const age = Math.max(0, (outgoing ? p.previousAge : p.cueAge) ?? p.time - cue.time);
    return cue.layers
      .filter((l) => l.enabled)
      .reverse()
      .map((l) => {
        // Main, outgoing and executor looks can share the same snapshot, each
        // sampled at a different age. Keep one table per simultaneous read.
        let tables = this.tables.get(l);
        if (!tables) {
          tables = { entries: [], used: 0, stamp: this.stamp };
          this.tables.set(l, tables);
        } else if (tables.stamp !== this.stamp) {
          tables.used = 0;
          tables.stamp = this.stamp;
        }
        const entry = (tables.entries[tables.used++] ??= {
          lut: new Float32Array(samples * 3),
          overBlack: new Uint8Array(samples * 3),
        });
        if (l.effect === 'concert') entry.concert ??= new ModularConcertEngine();
        const row = table(l, audio, p.time, age, entry, bpm);
        // Every blend except Multiply has the same result over a black
        // background. Quantize it once per sample instead of once per LED.
        if (l.blend === 'multiply') row.overBlack.fill(0);
        else
          for (let j = 0; j < row.overBlack.length; j++)
            row.overBlack[j] = Math.min(255, Math.round(255 * (row.lut[j] * row.amount)));
        if (l.mask) {
          if (!this.masks.has(l.mask)) this.masks.set(l.mask, new Set(l.mask));
          row.mask = this.masks.get(l.mask);
        }
        return row;
      });
  }

  private compileExecutors(p: Playback, bpm: number) {
    if (!p.executors?.length || p.blackout || !p.show.master) return;
    const buses: CompiledExecutor[] = [];
    for (const frame of p.executors) {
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
      const transition = mix < 1 ? frame.cue.transition : undefined;
      if (transition && this.stepImage.bytes.length < this.temp.length)
        this.stepImage.bytes = new Float64Array(this.temp.length);
      buses.push({
        frame,
        transition,
        layers: mix > 0 || transition ? this.compile(frame, p.audio, bpm) : [],
        prev: frame.previous && mix < 1 ? this.compile(frame, p.audio, bpm, true) : undefined,
        // A timed step needs both full images, even for snap keys on GO.
        incoming: transition ? level : level * mix,
        outgoing: transition ? level : level * (1 - mix),
      });
    }
    if (!buses.length) return;
    if (this.stacked.length < this.temp.length) this.stacked = new Uint8Array(this.temp.length);
    return buses;
  }

  render(p: Playback) {
    this.frame.fxTime = p.fxTime ?? p.time;
    const { show, cue, mix, time } = p;
    this.stamp++;
    const bpm =
      p.choreographyBpm && Number.isFinite(p.choreographyBpm) && p.choreographyBpm > 0
        ? p.choreographyBpm
        : show.bpm;
    const layers = this.compile(p, p.audio, bpm);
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
    const prev = fading && !this.recalls.frozen ? this.compile(outgoing, p.audio, bpm, true) : undefined;
    const transition = fading ? (cue.transition ?? (recall ? linearFade : undefined)) : undefined;
    const buses = this.compileExecutors(p, bpm);
    const graded = cue.balance || (prev && previous?.balance);
    // Reuse room for the largest fixture, regardless of bus count or rig size.
    if ((buses || (transition && !recall)) && this.mixBuffer.length < this.temp.length)
      this.mixBuffer = new Float64Array(this.temp.length);
    for (const [l, entry] of this.tables) if (entry.stamp !== this.stamp) this.tables.delete(l);
    const count = show.fixtures.length;
    for (let ordinal = 0; ordinal < count; ordinal++) {
      const f = show.fixtures[ordinal];
      const rgb = this.frame.rgb.get(f.id)!;
      const intensity =
        p.blackout || !f.enabled || (p.solo && p.solo !== f.group) ? 0 : show.master * show.levels[f.group];
      if (!intensity && !recall) {
        rgb.fill(0);
        continue;
      }
      const rank = this.ranks.get(f.id);
      const held = recall && this.recalls.outgoing(f.id);
      const capture = recall && this.recalls.capture(f);
      const timing = transition && fixtureTiming(transition, mix, f, ordinal, count);
      const pose = (preview: boolean) => {
        if (!rank) return;
        const aim = targetPose(f, show.venue, rank, cue, layers, time, p.audio, preview);
        const from = held
          ? preview
            ? held.preview
            : held.physical
          : prev && previous && targetPose(f, show.venue, rank, previous, prev, time, p.audio, preview);
        if (!from) return aim;
        return blendPose(f, from, aim, timing?.position ?? mix, timing?.beam);
      };
      let preview = pose(true),
        physical = pose(false);
      const { maps } = this.spatial.get(f.id)!;
      const dest = this.mixBuffer;
      if (timing) {
        const to = this.paint(layers, f, rgb, maps, this.front, cue.balance);
        const from =
          held ??
          (this.paint(prev!, f, this.temp, maps, this.back, previous!.balance) ? this.back : undefined);
        transitionPixels(capture?.bytes ?? dest, f.ledCount, to ? this.front : undefined, from, timing);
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
        const to = weight && this.paint(layers, f, rgb, maps, this.front, cue.balance) ? weight : 0;
        const from = prev && this.paint(prev, f, this.temp, maps, this.back, previous?.balance) ? 1 - mix : 0;
        if (buses) {
          if (to + from < 1) dest.fill(0, 0, rgb.length);
          if (to || from) mixExecutor(dest, rgb.length, 'replace', this.front, this.back, to, from);
        } else finishGraded(rgb, this.front, this.back, to, from, intensity);
      } else {
        if (!this.paint(layers, f, rgb, maps)) rgb.fill(0);
        if (prev && !this.paint(prev, f, this.temp, maps)) this.temp.fill(0, 0, rgb.length);
        if (buses) beginMix(dest, rgb, prev ? this.temp : undefined, mix);
      }
      if (buses) {
        for (const { frame, layers, prev, incoming, outgoing, transition } of buses) {
          const to =
            incoming && this.paint(layers, f, this.stacked, maps, this.front, frame.cue.balance)
              ? incoming
              : 0;
          const from =
            outgoing && prev && this.paint(prev, f, this.temp, maps, this.back, frame.previous?.balance)
              ? outgoing
              : 0;
          if (!to && !from) continue;
          const step = transition && fixtureTiming(transition, clamp(frame.mix), f, ordinal, count);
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
            // Resolve both paths against their own lower-priority targets.
            // The final motor drive runs once, after all motion faders.
            const move = (base: Aim, visual: boolean) => {
              const a = from
                ? targetPose(f, show.venue, rank, frame.previous!, prev!, frame.time, p.audio, visual)
                : undefined;
              const b = to
                ? targetPose(f, show.venue, rank, frame.cue, layers, frame.time, p.audio, visual)
                : undefined;
              if (step) {
                if (a && b) {
                  const target = blendPose(f, a, b, step.position, step.beam);
                  return incoming === 1 ? target : blendPose(f, base, target, incoming);
                }
                return blendPose(
                  f,
                  base,
                  (a ?? b)!,
                  incoming * (b ? step.position : 1 - step.position),
                  incoming * (b ? step.beam : 1 - step.beam),
                );
              }
              const target = a && b ? blendPose(f, a, b, frame.mix) : (a ?? b)!;
              return to + from === 1 ? target : blendPose(f, base, target, to + from);
            };
            preview = move(preview, true);
            physical = move(physical, false);
          }
        }
      }
      if (timing || buses) finishMix(rgb, !buses && capture ? capture.bytes : dest, intensity);
      else if (!graded && (prev || intensity !== 1)) {
        finishBase(rgb, prev ? this.temp : undefined, mix, intensity);
      }
      if (preview && physical) {
        this.frame.aim.set(f.id, this.drives.get(f.id)!.update(preview, p.motionTime));
        this.outputAim.set(f.id, this.outputDrives.get(f.id)!.update(motorPose(f, physical), p.motionTime));
      }
    }
    return this.frame;
  }
  private paint(
    layers: RenderLayer[],
    f: Fixture,
    out: Uint8Array,
    maps: Projection,
    image?: BalanceImage,
    balance?: CueBalance,
  ) {
    let bottom: RenderLayer | undefined;
    let stacked = false;
    const runs = image && maps.runs && !layers.some((row) => row.field === 'stars') ? maps.runs : undefined;
    const projected = runs?.maps ?? maps;
    if (runs) out = image === this.front ? runs.front : runs.back;
    for (const row of layers) {
      if (!applies(row, f)) continue;
      if (!bottom) {
        bottom = row;
        continue;
      }
      if (!stacked) {
        copyLayer(out, bottom, projected);
        stacked = true;
      }
      compositeLayer(out, row, projected);
    }
    if (!bottom) return false;
    if (image) {
      image.set(
        f,
        stacked ? out : bottom.overBlack,
        stacked ? runs?.indices : bottom.local ? maps.local : maps[bottom.field],
        balance,
      );
    } else if (!stacked) copyLayer(out, bottom, maps);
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
