import { computeFixtureLedCoords } from '../engine/stageDesigner';
import type { Frame } from './engine';
import type { Viewpoint } from './gpu/camera';
import { defaults, type Settings } from './gpu/quality';
import { Renderer, type LightReference } from './gpu/renderer';
import { isLamp } from './heads';
import type { Show } from './model';
import { matrixIndex } from './stage';

type Side = { renderer: Renderer; prepared?: Show };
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

  draw(before: Show, after: Show, a: Frame, b: Frame, pose: Viewpoint, at: number, haze: boolean, effects = true) {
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
    const render = (side: Side, show: Show, frame: Frame) => {
      const sampled = frame.fxTime === fxTime ? frame : { ...frame, fxTime };
      side.renderer.draw(show, sampled, !show.master, pose, settings, 640, 400, 1, haze, now, undefined, this.reference);
    };
    render(left, before, a);
    render(right, after, b);
    if (left.renderer.lightScale !== right.renderer.lightScale)
      throw Error('Both 3D views need the same color range for comparison.');
  }

  destroy() {
    for (const { renderer } of this.sides.splice(0)) {
      const gl = renderer.gl;
      gl.canvas.removeEventListener('webglcontextlost', this.lost);
      if (gl.isContextLost()) continue;
      renderer.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }
}
