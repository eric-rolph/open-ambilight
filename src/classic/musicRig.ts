import type { AppSettings, RGB, ProjectedFixture as StageFixture } from '../types';
import { computeFixtureLedCoords, type RenderedStageFixture } from '../engine/stageDesigner';
import { ShowEngine, toStrip, type Frame, type Playback } from '../studio/engine';
import { type Cue, type Fixture, type Show, validateRig } from '../studio/model';
import { fixture, legacyRig } from '../studio/presets';

type Settings = Pick<AppSettings, 'stageLayout' | 'ledCount'>;
export interface MusicOutput {
  pixels: RGB[];
  rendered: RenderedStageFixture[];
  show: Show;
  frame: Frame;
}
const matchFixture = (f: StageFixture, g: StageFixture) =>
  f.id === g.id &&
  f.projection === g.projection &&
  f.mount === g.mount &&
  f.group === g.group &&
  f.kind === g.kind &&
  f.enabled === g.enabled &&
  f.width === g.width &&
  f.height === g.height &&
  f.rotation === g.rotation &&
  f.x === g.x &&
  f.y === g.y &&
  f.ledCount === g.ledCount &&
  f.name === g.name &&
  f.outputTarget === g.outputTarget;

// A score travels between the strip and Designer without replacing the user's patch.
// A named mask never widens to include unrelated fixtures in Designer.
export function forRig(cue: Cue, fixtures: Fixture[], stage: boolean): Cue {
  const roles = new Set(fixtures.map((f) => f.group));
  const ids = new Set(fixtures.map((f) => f.id));
  const layers = cue.layers.map((layer) => {
    if (!stage) return { ...layer, target: 'all' as const, mask: layer.mask?.length === 0 ? [] : undefined };
    if (layer.mask) return { ...layer, mask: layer.mask.filter((id) => ids.has(id)) };
    if (layer.target !== 'all' && !roles.has(layer.target)) return { ...layer, target: 'all' as const };
    return layer;
  });
  return {
    ...cue,
    layers,
    focus: Object.fromEntries(Object.entries(cue.focus).filter(([id]) => ids.has(id))),
  };
}

export class MusicRig {
  readonly show: Show = {
    format: 'open-ambilight/6',
    name: 'Classic',
    duration: 120,
    bpm: 128,
    venue: { width: 22, height: 10, depth: 9 },
    scenic: true,
    fixtures: [],
    cues: [],
    master: 1,
    levels: { truss: 1, wings: 1, center: 1, floor: 1, rim: 1, ambient: 1 },
  };
  private engine = new ShowEngine();
  private stage = false;
  private count = 0;
  private originals: StageFixture[] = [];
  private primary: Fixture[] = [];
  private preview: RenderedStageFixture[] = [];
  private projected = new WeakMap<Cue, Cue>();
  private output: RGB[] = [];
  private runs: { from: number; to: number; bytes: Uint8Array }[] = [];
  private indices = new Uint32Array(0);

  sync(settings: Settings, stage: boolean) {
    const count = settings.ledCount;
    const list: StageFixture[] = settings.stageLayout.fixtures;
    if (
      this.count === count &&
      this.stage === stage &&
      (!stage ||
        (this.originals.length === list.length && list.every((f, i) => matchFixture(f, this.originals[i]))))
    )
      return false;
    if (!Number.isInteger(count) || count < 1 || count > 250000) throw Error('Check the Classic strip length.');
    const fixtures = stage
      ? legacyRig(list)
      : [
          fixture('strip', 'center', 0.5, 0.5, 0.5, {
            id: 'classic-strip',
            name: 'Classic strip',
            ledCount: count,
            width: 1,
          }),
        ];
    // In a large scene an edge or cable may be thinner than Studio's normalized
    // minimum. Preserve the original Designer geometry and clamp only the projection.
    for (const f of fixtures) {
      f.rotation = ((f.rotation + 540) % 360) - 180;
      f.width = Math.max(0.001, f.width);
      f.height = Math.max(0.001, f.height);
    }
    const projections = new Map<string, { x: number; y: number }[]>();
    if (stage)
      fixtures.forEach((f, i) => {
        const { projection, mount } = list[i];
        if (projection) projections.set(f.id, projection);
        if (mount) {
          f.depth = mount.depth;
          if (f.kind === 'strip' && mount.optic) f.optic = mount.optic;
          if (f.kind === 'moving_head' || f.kind === 'spot' || f.optic) {
            f.pan = ((mount.pan + 540) % 360) - 180;
            const tilt = f.group === 'floor' ? 180 - mount.tilt : mount.tilt;
            f.tilt = Math.max(-90, Math.min(90, ((tilt + 540) % 360) - 180));
            f.zoom = Math.max(2, Math.min(60, mount.zoom));
          }
        }
      });
    validateRig(fixtures);
    this.engine.prepare(fixtures, projections);
    this.count = count;
    this.stage = stage;
    this.originals = stage ? list.map((f) => ({ ...f })) : [];
    this.show.fixtures = fixtures;
    this.show.scenic = stage;
    this.primary = fixtures.filter((f) => f.outputTarget === 'primary');
    this.preview = stage
      ? fixtures.map((f, i) => ({
          fixture: list[i],
          coords: computeFixtureLedCoords(f),
          pixels: [],
          beamAngleRad: 0,
        }))
      : [];
    this.projected = new WeakMap();
    this.prepareStrip();
    return true;
  }

  // ShowEngine retains its typed arrays until the patch changes. Precompute
  // resampling indices for large strips and reuse the normalized RGB storage.
  private prepareStrip() {
    this.runs = [];
    this.indices = new Uint32Array(0);
    this.output = [];
    if (this.count < 1024) return;
    this.output = Array.from({ length: this.count }, (): RGB => [0, 0, 0]);
    this.indices = new Uint32Array(this.count);
    const n = this.primary.reduce((s, f) => s + f.ledCount, 0);
    let start = 0,
      pixel = 0;
    for (const f of this.primary) {
      const from = pixel;
      while (pixel < this.count) {
        const led = Math.floor(((pixel + 0.5) * n) / this.count) - start;
        if (led >= f.ledCount) break;
        this.indices[pixel++] = 3 * led;
      }
      if (pixel > from) this.runs.push({ from, to: pixel, bytes: this.engine.frame.rgb.get(f.id)! });
      start += f.ledCount;
    }
  }
  private sample(frame: Frame) {
    if (!this.output.length) return toStrip(frame, this.primary, this.count);
    for (const { from, to, bytes } of this.runs) {
      for (let i = from; i < to; i++) {
        const j = this.indices[i],
          p = this.output[i];
        p[0] = bytes[j] / 255;
        p[1] = bytes[j + 1] / 255;
        p[2] = bytes[j + 2] / 255;
      }
    }
    return this.output;
  }
  private map(cue: Cue) {
    if (!this.projected.has(cue)) this.projected.set(cue, forRig(cue, this.show.fixtures, this.stage));
    return this.projected.get(cue)!;
  }

  render(play: Omit<Playback, 'show'>): MusicOutput {
    const frame = this.engine.render({
      ...play,
      show: this.show,
      cue: this.map(play.cue),
      previous: play.previous && this.map(play.previous),
    });
    for (const row of this.preview) {
      const bytes = frame.rgb.get(row.fixture.id)!;
      const count = row.coords.length;
      for (let i = 0; i < count; i++) {
        const j = 3 * Math.floor(((i + 0.5) * (bytes.length / 3)) / count);
        const pixel = (row.pixels[i] ??= [0, 0, 0]);
        pixel[0] = bytes[j] / 255;
        pixel[1] = bytes[j + 1] / 255;
        pixel[2] = bytes[j + 2] / 255;
      }
      const pose = frame.aim.get(row.fixture.id);
      row.beamAngleRad = ((row.fixture.rotation + 90 + (pose?.pan ?? 0)) * Math.PI) / 180;
    }
    return { show: this.show, frame, pixels: this.sample(frame), rendered: this.preview };
  }
}
