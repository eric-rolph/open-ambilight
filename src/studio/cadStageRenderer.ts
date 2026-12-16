import { DemoWallSource, demoTrack } from '../walls/demo';
import { Display, type Frame as WallFrame } from '../walls/display';
import { computeFixtureLedCoords } from '../engine/stageDesigner';
import type { Frame } from './engine';
import type { Viewpoint } from './gpu/camera';
import { defaults, type Settings } from './gpu/quality';
import { Renderer, type LightReference } from './gpu/renderer';
import { isLamp } from './heads';
import type { Show } from './model';
import { matrixIndex } from './stage';

type Side = { renderer: Renderer; prepared?: Show; wall?: DemoWallSource; display?: Display };
export type CadStageSource = 'fixture pixels' | 'demo wall' | 'matrix program';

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

function wallFrame(side: Side, show: Show, frame: Frame, at: number, native: boolean) {
  const source = side.wall ??= new DemoWallSource();
  // Only matched local patterns or the actual frame pixels. No added flash
  // layer, media edit, interaction processing or effects overrides.
  return source.sample(show, at, false, undefined, { ...frame, matrixImage: native }, undefined, true)?.frame;
}
const settings: Settings = { ...defaults, quality: 'high' };
const contextLost = '3D comparison lost its graphics context.';

function prepare(side: Side, show: Show) {
  // Audition snapshots are immutable. Updating a proposal replaces that
  // snapshot even when the returned fixture IDs are unchanged.
  if (show === side.prepared) return;
  const coords = new Map<string, { x: number; y: number }[]>();
  const matrix = new Map<string, Uint32Array>();
  for (const f of show.fixtures) {
    const points = computeFixtureLedCoords(f);
    coords.set(f.id, points);
    if (f.kind === 'matrix' && points.length < f.ledCount)
      matrix.set(f.id, matrixIndex(f, points.length));
  }
  side.renderer.prepare(show.fixtures, coords, matrix);
  side.prepared = show;
}

/** Two isolated GPU views consume the same sampled frames as the plots.
 * No live media, desk state, autonomous cameras or output connections. */
export class CadStageRenderer {
  private readonly sides: Side[] = [];
  private reference?: LightReference;
  private wallMatch?: boolean;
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
    effects = true, demoWall = false): CadStageSource {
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
    if (left.prepared !== before || right.prepared !== after) this.wallMatch = undefined;
    prepare(left, before);
    prepare(right, after);
    // No resolution adaptation or independent animation clocks. A disabled
    // FX clock still needs a nonzero draw timestamp for deterministic haze.
    const now = Math.max(0.001, at * 1000);
    const fxTime = effects && a.fxTime !== -1 && b.fxTime !== -1 ? at : -1;
    let source: CadStageSource = 'fixture pixels';
    let original: WallFrame | undefined, proposed: WallFrame | undefined;
    if (demoWall && fxTime >= 0 && (this.wallMatch ??= matchedWall(before, after))) {
      // An edit on either side changes both views to actual desk RGB.
      const native = a.matrixImage || b.matrixImage || matrixDiffers(before, a, b);
      original = wallFrame(left, before, a, at, native);
      proposed = wallFrame(right, after, b, at, native);
      if (original && proposed) source = native ? 'matrix program' : 'demo wall';
      else original = proposed = undefined;
    }
    const render = (side: Side, show: Show, frame: Frame, wall?: WallFrame) => {
      const sampled = frame.fxTime === fxTime ? frame : { ...frame, fxTime };
      side.renderer.draw(show, sampled, !show.master, pose, settings, 640, 400, 1, haze, now,
        wall ? (gl, camera, w, h) => {
          const display = side.display ??= new Display(gl, true);
          display.draw(wall, camera, w, h, show.venue);
        } : undefined, this.reference);
    };
    render(left, before, a, original);
    render(right, after, b, proposed);
    if (left.renderer.lightScale !== right.renderer.lightScale)
      throw Error('Both 3D views need the same color range for comparison.');
    return source;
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
