import type { AudioAnalysisFrame, RGB, StageGroupRole } from '../types';
import { ModularConcertEngine } from '../engine/concertRig';
import { hexToRgb } from '../engine/math';
import { computeFixtureLedCoords } from '../engine/stageDesigner';
import { clamp, type Cue, type Layer, type Show, type Fixture } from './model';
import { motionTable, project, samples, type Maps, type Motion } from './motion';
import { blendPose, HeadDrive, rankHeads, targetPose, type Aim } from './heads';

const tau = Math.PI * 2;
type RenderLayer = Motion & {
  layer: Layer;
  mask?: Set<string>;
  lut: Float32Array;
  amount: number;
  local: boolean;
};
export interface Frame {
  fxTime?: number;
  rgb: Map<string, Uint8Array>;
  aim: Map<string, Aim>;
}
export interface Playback {
  fxTime?: number;
  show: Show;
  cue: Cue;
  previous?: Cue;
  mix: number;
  time: number;
  /** Seconds since live recall, independent of the timeline position. */
  cueAge?: number;
  /** Monotonic seconds during playback. Omit for instantaneous focus inspection. */
  motionTime?: number;
  audio: AudioAnalysisFrame;
  blackout: boolean;
  solo?: StageGroupRole;
}

function table(
  l: Layer,
  a: AudioAnalysisFrame,
  t: number,
  age: number,
  lut: Float32Array,
  engine?: ModularConcertEngine,
): RenderLayer {
  const power = l.signal === 'off' ? 1 : clamp(a[l.signal]);
  const amount = l.level * (1 - l.amount * (1 - power));
  const motion = motionTable(l, a, t, age, lut);
  if (motion) return { layer: l, lut, amount, local: false, ...motion };
  const speed = t * l.speed;
  const local = ['pixels', 'pulse', 'spark', 'concert', 'radial', 'sound', 'marquee', 'tracer'].includes(
    l.effect,
  );
  const c = l.colors.map(hexToRgb);
  const concert = engine?.render(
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
    t,
  ).pixels;
  for (let i = 0; i < samples; i++) {
    const u = i / (samples - 1);
    const wave = Math.sin(speed * 1.1 + u * tau);
    let v = clamp(0.5 + (u - 0.5) * (0.6 + l.spread) + 0.11 * wave);
    let light = 1;
    switch (l.effect) {
      case 'curtain': {
        const x = u * (3 + 4 * l.spread) - speed * 0.4;
        light = 0.025 + 0.975 * (0.5 + 0.5 * Math.cos(tau * x)) ** 3;
        v = 0.5 + 0.5 * Math.sin(2.3 * x);
        break;
      }
      case 'blocks': {
        const cell = Math.floor(u * (4 + Math.round(11 * l.spread)));
        const phase = speed * 0.62 + cell;
        const slice = Math.floor(phase);
        v = (slice % 3) * 0.5;
        light = 0.34 + 0.66 * Math.sin(Math.PI * (phase - slice)) ** 2;
        break;
      }
      case 'tracer': {
        const d = Math.abs(2 * u - 1) - (0.5 + 0.5 * Math.cos(speed * 2.1));
        light = Math.exp(-d * d * (52 + 360 * (1 - l.spread)));
        v = clamp(0.5 - d * 3);
        break;
      }
      case 'marquee': {
        const bulb = Math.floor(u * (8 + Math.round(l.spread * 28)));
        const angle = (bulb * tau) / 4 - speed * 2.8;
        light = 0.02 + 0.98 * (0.5 + 0.5 * Math.cos(angle)) ** 3;
        v = (bulb % 3) / 2;
        break;
      }
      case 'blinders':
        light = (0.5 + 0.5 * Math.cos(speed * 2.2 - Math.abs(u - 0.5) * l.spread * 4)) ** 3;
        v = 0.65 * light;
        break;
      case 'solid':
        v = 0;
        break;
      case 'pulse':
        light = 0.5 + 0.5 * Math.cos(speed * 4 + u * tau * l.spread);
        break;
      case 'pixels':
        light =
          0.06 + 0.94 * Math.pow(0.5 + 0.5 * Math.cos(u * tau * 3 - speed * 6), 1 + (1 - l.spread) * 10);
        break;
      case 'spark':
        light = Math.pow(0.5 + 0.5 * Math.sin(i * 67.28 + speed * (2 + (i % 9))), 3 + (1 - l.spread) * 24);
        break;
      case 'radial':
        light =
          0.12 + 0.88 * Math.pow(0.5 + 0.5 * Math.cos((u - 0.5) * tau * (2 + 6 * l.spread) - speed * 4), 4);
        break;
      case 'sweep':
        light = 0.48 + 0.52 * Math.pow(0.5 + 0.5 * Math.sin(speed * 1.4 - u * tau), 1 + (1 - l.spread) * 5);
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
  return { layer: l, lut, amount, local, field: 'stage' };
}

function applies(row: RenderLayer, f: Fixture) {
  return row.mask ? row.mask.has(f.id) : row.layer.target === 'all' || row.layer.target === f.group;
}

function motorPose(f: Fixture, aim: Aim): Aim {
  if (f.optic !== 'batten') return aim;
  const roll = Math.sin((f.rotation * Math.PI) / 180);
  // The same motor turns about the vertical axis after a quarter turn
  // of the entire bar. Its center and sense depend on mounting orientation.
  return Math.abs(roll) > 0.707 ? { ...aim, pan: 0, tilt: clamp(Math.sign(roll) * aim.pan, -90, 90) } : aim;
}
// Only compositing scales with the pixel count. Compute color and movement
// from small lookup tables, reusing one RGB buffer per fixture.
export class ShowEngine {
  readonly frame: Frame = { rgb: new Map(), aim: new Map() };
  private spatial = new Map<string, { geometry: string; maps: Maps }>();
  private tables = new Map<Layer, Float32Array>();
  private outgoing = new WeakMap<Layer, Float32Array>();
  private masks = new WeakMap<string[], Set<string>>();
  private concerts = new Map<Layer, ModularConcertEngine>();
  private ranks = rankHeads([]);
  private drives = new Map<string, HeadDrive>();
  // A separate drive prevents a preview yoke's momentum leaking into a
  // physical cue when exiting, crossfading or muting a houseward look.
  readonly outputAim = new Map<string, Aim>();
  private outputDrives = new Map<string, HeadDrive>();
  private temp = new Uint8Array(0);

  prepare(fixtures: Fixture[], projections?: ReadonlyMap<string, { x: number; y: number }[]>) {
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
        this.spatial.set(f.id, { geometry: 'custom', maps: project(path, false, false) });
      else if (saved?.geometry === geometry) this.spatial.set(f.id, saved);
      else {
        const coords = computeFixtureLedCoords(f, f.ledCount);
        this.spatial.set(f.id, { geometry, maps: project(coords, stripDesk, single) });
      }
      if (this.temp.length < f.ledCount * 3) this.temp = new Uint8Array(f.ledCount * 3);
    }
  }

  private compile(cue: Cue, p: Playback) {
    const age = Math.max(0, cue === p.cue && p.cueAge !== undefined ? p.cueAge : p.time - cue.time);
    return cue.layers
      .filter((l) => l.enabled)
      .reverse()
      .map((l) => {
        // A director may reuse a layer object on both sides of a transition.
        // Keep its outgoing impact envelope separate from a newly triggered wave.
        const cache =
          l.effect === 'impact' && cue !== p.cue && p.cue.layers.includes(l) ? this.outgoing : this.tables;
        if (!cache.has(l)) cache.set(l, new Float32Array(samples * 3));
        if (l.effect === 'concert' && !this.concerts.has(l)) this.concerts.set(l, new ModularConcertEngine());
        const row = table(
          l,
          p.audio,
          p.time,
          age,
          cache.get(l)!,
          l.effect === 'concert' ? this.concerts.get(l) : undefined,
        );
        if (l.mask) {
          if (!this.masks.has(l.mask)) this.masks.set(l.mask, new Set(l.mask));
          row.mask = this.masks.get(l.mask);
        }
        return row;
      });
  }

  render(p: Playback) {
    this.frame.fxTime = p.fxTime ?? p.time;
    const { show, previous, cue, mix, time } = p;
    for (const l of this.tables.keys())
      if (!cue.layers.includes(l) && !previous?.layers.includes(l)) {
        this.tables.delete(l);
        this.concerts.delete(l);
      }
    const layers = this.compile(cue, p);
    const prev = previous && mix < 1 ? this.compile(previous, p) : undefined;
    for (const f of show.fixtures) {
      const rgb = this.frame.rgb.get(f.id)!;
      const intensity =
        p.blackout || !f.enabled || (p.solo && p.solo !== f.group) ? 0 : show.master * show.levels[f.group];
      if (!intensity) {
        rgb.fill(0);
        continue;
      }
      const rank = this.ranks.get(f.id);
      if (rank) {
        const pose = (preview: boolean) => {
          const aim = targetPose(f, show.venue, rank, cue, layers, time, p.audio, preview);
          if (!prev || !previous) return aim;
          const from = targetPose(f, show.venue, rank, previous, prev, time, p.audio, preview);
          return blendPose(f, from, aim, mix);
        };
        this.frame.aim.set(f.id, this.drives.get(f.id)!.update(pose(true), p.motionTime));
        this.outputAim.set(
          f.id,
          this.outputDrives.get(f.id)!.update(motorPose(f, pose(false)), p.motionTime),
        );
      }
      const { maps } = this.spatial.get(f.id)!;
      this.paint(layers, f, rgb, maps);
      if (prev) this.paint(prev, f, this.temp, maps);
      for (let j = 0; j < rgb.length; j++)
        rgb[j] = Math.round(intensity * (prev ? this.temp[j] * (1 - mix) + rgb[j] * mix : rgb[j]));
    }
    return this.frame;
  }
  private paint(layers: RenderLayer[], f: Fixture, out: Uint8Array, maps: Maps) {
    const n = maps.stage.length;
    out.fill(0, 0, n * 3);
    for (const row of layers) {
      if (!applies(row, f)) continue;
      const { layer, lut, local, amount } = row;
      const indices = maps[row.field];
      const step = (samples - 1) / Math.max(1, n - 1);
      const mode = layer.blend;
      for (let i = 0; i < n; i++) {
        const at = local && n > 1 ? Math.round(i * step) * 3 : indices[i];
        for (let k = 0; k < 3; k++) {
          const j = i * 3 + k,
            v = lut[at + k] * amount,
            base = out[j];
          const x =
            mode === 'normal'
              ? base * (1 - amount) + 255 * v
              : mode === 'screen'
                ? base + (255 - base) * v
                : mode === 'add'
                  ? base + 255 * v
                  : base * (1 - amount + v);
          out[j] = Math.min(255, Math.round(x));
        }
      }
    }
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
