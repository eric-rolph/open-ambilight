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
  rgb: Map<string, Uint8Array>;
  aim: Map<string, Aim>;
}
export interface Playback {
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
  const local = ['pixels', 'pulse', 'spark', 'concert', 'radial', 'sound'].includes(l.effect);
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
      case 'solid':
        v = 0;
        break;
      case 'pulse':
        light = 0.5 + 0.5 * Math.cos(speed * 4 + u * tau * l.spread);
        break;
      case 'pixels':
        light = 0.06 + 0.94 * Math.pow(0.5 + 0.5 * Math.cos(u * tau * 3 - speed * 6), 1 + (1 - l.spread) * 10);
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

// Reuse one RGB buffer per fixture. Trig and the concert engine run on small lookup tables,
// independent of pixel count. Only the compositing pass scales with the number of pixels.
export class ShowEngine {
  readonly frame: Frame = { rgb: new Map(), aim: new Map() };
  private spatial = new Map<string, { geometry: string; maps: Maps }>();
  private tables = new Map<Layer, Float32Array>();
  private outgoing = new WeakMap<Layer, Float32Array>();
  private masks = new WeakMap<string[], Set<string>>();
  private concerts = new Map<Layer, ModularConcertEngine>();
  private ranks = rankHeads([]);
  private drives = new Map<string, HeadDrive>();
  private temp = new Uint8Array(0);

  prepare(fixtures: Fixture[], projections?:ReadonlyMap<string,{x:number;y:number}[]>) {
    const old = this.spatial;
    this.spatial = new Map();
    this.frame.rgb.clear();
    this.frame.aim.clear();
    this.ranks = rankHeads(fixtures);
    for (const id of this.drives.keys()) if (!this.ranks.has(id)) this.drives.delete(id);
    const stripDesk = fixtures.every((f) => f.kind === 'strip');
    const single = fixtures.length === 1;
    for (const f of fixtures) {
      this.frame.rgb.set(f.id, new Uint8Array(f.ledCount * 3));
      this.frame.aim.set(f.id, { pan: f.pan, tilt: f.tilt });
      if (this.ranks.has(f.id) && !this.drives.has(f.id)) {
        this.drives.set(f.id, new HeadDrive(this.frame.aim.get(f.id)!));
      }
      // Moving one fixture or changing patch data should not re-project a whole video wall.
      const geometry = [f.kind, f.x, f.y, f.width, f.height, f.rotation, f.ledCount, stripDesk, single].join(
        '/',
      );
      const saved = old.get(f.id);
      const path=projections?.get(f.id);
      if(path?.length===f.ledCount)this.spatial.set(f.id,{geometry:'custom',maps:project(path,false,false)});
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
        let aim = targetPose(f, show.venue, rank, cue, layers, time, p.audio);
        if (prev && previous) {
          const from = targetPose(f, show.venue, rank, previous, prev, time, p.audio);
          aim = blendPose(f, from, aim, mix);
        }
        this.frame.aim.set(f.id, this.drives.get(f.id)!.update(aim, p.motionTime));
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
