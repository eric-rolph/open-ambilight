import { DemoWallSource, demoTrack } from '../walls/demo';
import { Display, type Frame as WallFrame } from '../walls/display';
import { computeFixtureLedCoords } from '../engine/stageDesigner';
import type { AudioAnalysisFrame } from '../types';
import type { Frame } from './engine';
import type { Viewpoint } from './gpu/camera';
import { defaults, type Settings } from './gpu/quality';
import { Renderer, type LightReference } from './gpu/renderer';
import { isLamp } from './heads';
import type { Show } from './model';
import { projectWall } from './projectWall';
import { matrixIndex } from './stage';

type Side = { renderer: Renderer; prepared?: Show; display?: Display };
export type CadStageSource = 'fixture pixels' | 'demo wall' | 'demo + fixtures' | 'matrix program' |
  'project wall' | 'project + matrix' | 'project + demo' | 'project + fixtures';
type WallPair = {
  original?: WallFrame;
  proposed?: WallFrame;
  source: CadStageSource | 'demo + matrix';
  leftShow?: Show;
  rightShow?: Show;
};

type WallSample = ReturnType<DemoWallSource['sample']>;
function projectSources(left: WallSample, right: WallSample, a: Frame, b: Frame): WallPair['source'] {
  if (left?.project && right?.project) return 'project wall';
  const matrix = (left?.frame.rgb || a.matrixImage) || (right?.frame.rgb || b.matrixImage);
  if (!left?.project && !right?.project) {
    if (!matrix) return 'demo + fixtures';
    return left?.frame.rgb && right?.frame.rgb ? 'matrix program' : 'demo + matrix';
  }
  if (matrix) return 'project + matrix';
  return left && right ? 'project + demo' : 'project + fixtures';
}

// Validate the shared plot once per immutable pair of snapshots. The frame
// sampler additionally checks active cues, panel bounds and complete RGB data.
function matchedWall(before: Show, after: Show) {
  const track = demoTrack(before);
  if (!track || track !== demoTrack(after) || before.bpm !== after.bpm) return false;
  const left = before.fixtures.filter(f => f.kind === 'matrix');
  const right = after.fixtures.filter(f => f.kind === 'matrix');
  if (left.length !== 128 || right.length !== 128) return false;
  return left.every((f, i) => {
    const g = right[i];
    return f.id === g.id && f.x === g.x && f.y === g.y && f.depth === g.depth &&
      [f, g].every(tile => {
        if (tile.profile !== 'rgb') return false;
        const p = tile.personality;
        if (!p) return true;
        return p.cells === 64 && p.channels.length === 192 &&
          p.channels.every((c, j) => c.cell === Math.floor(j / 3) + 1 && c.role === ['red', 'green', 'blue'][j % 3]);
      });
  });
}

// Some changes (for example a rebalanced group or a cue layer mask) can
// change the matrix without selecting a dedicated pixel track. Never put
// identical graphics over different fixture output.
function matrixDiffers(show: Show, a: Frame, b: Frame) {
  for (const tile of show.fixtures) {
    if (tile.kind !== 'matrix') continue;
    const left = a.rgb.get(tile.id), right = b.rgb.get(tile.id);
    if (!left || !right || left.length !== right.length) return true;
    for (let j = 0; j < left.length; j++) if (left[j] !== right[j]) return true;
  }
  return false;
}

function wallFrame(source: DemoWallSource, show: Show, frame: Frame, at: number, native: boolean) {
  // Only matched local patterns or the actual frame pixels. No added flash
  // layer, media edit, interaction processing or effects overrides.
  return source.sample(show, at, false, undefined, { ...frame, matrixImage: native }, undefined, true)?.frame;
}

// A sampler per side keeps one native raster from overwriting the other
// before the two uploads. Both the CAD comparison and the single-context
// still renderer must decide whether to use a demo wall as a pair.
export class PairedWalls {
  private readonly left = new DemoWallSource();
  private readonly right = new DemoWallSource();
  private before?: Show;
  private after?: Show;
  private matched = false;

  // A saved score is an explicit decision on each side. Audition it even
  // when the other side is a custom rig with only the ordinary LEDs. An
  // automatic demo overlay still requires matching plots on both sides.
  show(before: Show, after: Show, a: Frame, b: Frame, at: number, music?: AudioAnalysisFrame): WallPair | undefined {
    if (projectWall(before) || projectWall(after)) {
      const left = this.left.sample(before, at, false, undefined, a, undefined, false, music);
      const right = this.right.sample(after, at, false, undefined, b, undefined, false, music);
      if (!left && !right) return;
      return {
        original: left?.frame,
        proposed: right?.frame,
        source: projectSources(left, right, a, b),
        leftShow: this.left.renderShow(before),
        rightShow: this.right.renderShow(after),
      };
    }
    const arena = before.fixtures.length === 48 && after.fixtures.length === 48 &&
      demoTrack(before) === 'recording' && demoTrack(after) === 'recording' && before.bpm === after.bpm;
    if (!arena && !matchedWall(before, after)) return;
    const original = this.left.sample(before, at, false, undefined, a, undefined, !arena)?.frame;
    const proposed = this.right.sample(after, at, false, undefined, b, undefined, !arena)?.frame;
    if (!original || !proposed) return;
    const source = original.rgb && proposed.rgb ? 'matrix program' as const
      : original.rgb || proposed.rgb ? 'demo + matrix' as const : 'demo wall' as const;
    return { original, proposed, source };
  }

  sample(before: Show, after: Show, a: Frame, b: Frame, at: number, forcePixels = false,
    music?: AudioAnalysisFrame): WallPair | undefined {
    if (!forcePixels && (projectWall(before) || projectWall(after))) {
      // CAD inspection favors patch fidelity. Don't hide a change in the
      // real matrix bytes behind two similar procedural surfaces.
      if (!a.matrixImage && !b.matrixImage && !matrixDiffers(before, a, b) && !matrixDiffers(after, a, b))
        return this.show(before, after, a, b, at, music);
      forcePixels = true;
    }
    if (this.before !== before || this.after !== after) {
      this.matched = matchedWall(before, after);
      this.before = before;
      this.after = after;
    }
    if (!this.matched) return;
    const native = forcePixels || a.matrixImage || b.matrixImage || matrixDiffers(before, a, b);
    const original = wallFrame(this.left, before, a, at, native);
    const proposed = wallFrame(this.right, after, b, at, native);
    if (!original || !proposed) return;
    const source: CadStageSource = native ? 'matrix program' : 'demo wall';
    return { original, proposed, source };
  }
}

const settings: Settings = { ...defaults, quality: 'high' };
const contextLost = '3D comparison lost its graphics context.';

function prepare(side: Side, show: Show) {
  // Audition snapshots are immutable. Updating a proposal replaces that
  // snapshot even when the returned fixture IDs are unchanged.
  if (show === side.prepared) return;
  prepareStage(side.renderer, show);
  side.prepared = show;
}

export function prepareStage(renderer: Renderer, show: Show) {
  const coords = new Map<string, { x: number; y: number }[]>();
  const matrix = new Map<string, Uint32Array>();
  for (const f of show.fixtures) {
    const points = computeFixtureLedCoords(f);
    coords.set(f.id, points);
    if (f.kind === 'matrix' && points.length < f.ledCount)
      matrix.set(f.id, matrixIndex(f, points.length));
  }
  renderer.prepare(show.fixtures, coords, matrix);
}

/** Two isolated GPU views consume the same sampled frames as the plots.
 * No live media, desk state, autonomous cameras or output connections. */
export class CadStageRenderer {
  private readonly sides: Side[] = [];
  private reference?: LightReference;
  private readonly walls = new PairedWalls();
  private readonly lost = () => {
    if (!this.sides.length) return;
    this.destroy();
    this.onLost(contextLost);
  };

  constructor(left: HTMLCanvasElement, right: HTMLCanvasElement, private readonly onLost: (reason: string) => void) {
    if (left === right) throw Error('3D comparison needs two separate canvases.');
    try {
      for (const canvas of [left, right]) {
        const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
        if (!gl) throw Error('3D comparison needs WebGL 2 on both views.');
        try {
          this.sides.push({ renderer: new Renderer(gl) });
        } catch (error) {
          gl.getExtension('WEBGL_lose_context')?.loseContext();
          throw error;
        }
        canvas.addEventListener('webglcontextlost', this.lost);
      }
    } catch (error) {
      this.destroy();
      throw error;
    }
  }

  draw(before: Show, after: Show, a: Frame, b: Frame, pose: Viewpoint, at: number, haze: boolean,
    effects = true, demoWall: boolean | 'show' | 'patch' | 'art' = false,
    music?: AudioAnalysisFrame): CadStageSource | 'demo + matrix' {
    const [left, right] = this.sides;
    if (!left || !right || left.renderer.gl.isContextLost() || right.renderer.gl.isContextLost())
      throw Error(contextLost);
    if (!Number.isFinite(at) || at < 0) throw Error('Choose a valid time for the 3D comparison.');
    const v = before.venue, w = after.venue;
    if (v.width !== w.width || v.depth !== w.depth || v.height !== w.height ||
        (pose.house && (v.backdrop !== 'rock' || w.backdrop !== 'rock')))
      throw Error('Align both venues before comparing the same camera position.');

    // The current rig is the exposure reference. A new muted spare must not
    // dim the other fixtures or change the audience spill by changing a divisor.
    if (left.prepared !== before) {
      this.reference = { fixtures: before.fixtures.length, lamps: before.fixtures.filter(isLamp).length };
    }
    prepare(left, before);
    prepare(right, after);
    // No resolution adaptation or independent animation clocks. A disabled
    // FX clock still needs a nonzero draw timestamp for deterministic haze.
    const now = Math.max(0.001, at * 1000);
    const fxTime = effects && a.fxTime !== -1 && b.fxTime !== -1 ? at : -1;
    // Frame review compares each authored screen, while CAD inspection can
    // require both views to use the actual fixture raster.
    const review = demoWall === 'show' || demoWall === 'patch';
    const wallPair = !demoWall || fxTime < 0 ? undefined : demoWall === 'show' || demoWall === 'art'
      ? this.walls.show(before, after, a, b, at, music)
      : this.walls.sample(before, after, a, b, at, demoWall === 'patch', music);
    const render = (side: Side, show: Show, frame: Frame, wall?: WallFrame) => {
      const sampled = frame.fxTime === fxTime ? frame : { ...frame, fxTime };
      side.renderer.draw(show, sampled, !show.master, pose, settings, 640, review ? 360 : 400, 1, haze, now,
        wall ? (gl, camera, w, h) => {
          const display = side.display ??= new Display(gl, true);
          display.draw(wall, camera, w, h, show.venue, show.fixtures.length === 48);
        } : undefined, this.reference);
    };
    render(left, wallPair?.leftShow ?? before, a, wallPair?.original);
    render(right, wallPair?.rightShow ?? after, b, wallPair?.proposed);
    if (left.renderer.lightScale !== right.renderer.lightScale)
      throw Error('Both 3D views need the same color range for comparison.');
    return wallPair?.source ?? 'fixture pixels';
  }

  destroy() {
    for (const { renderer, display } of this.sides.splice(0)) {
      const gl = renderer.gl;
      gl.canvas.removeEventListener('webglcontextlost', this.lost);
      if (gl.isContextLost()) continue;
      display?.destroy();
      renderer.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }
}
