import type { Fixture, Show } from '../model';
import type { Frame } from '../engine';
import { Renderer, type SurfaceDraw } from './renderer';
import { preferences, remember, defaults } from './quality';
import type { Viewpoint } from './camera';

/** Keep the existing interaction surface alive for hit testing, the strip
 * magnifier, plotting, and recovery from GPU or driver loss. No readbacks. */
export class Viewport {
  surface?: SurfaceDraw;
  wallMedia?: () => TexImageSource | undefined;
  readonly settings = preferences();
  readonly layer = document.createElement('canvas');
  readonly marker = document.createElement('div');
  private renderer?: Renderer;
  private error = '';
  private stale = true;
  private visible = false;
  private lost = false;
  private drawing = 'Canvas 2D';

  constructor(
    private readonly pointer: HTMLCanvasElement,
    private readonly invalidate: () => void,
  ) {
    this.layer.id = 'stage-gpu';
    this.layer.setAttribute('aria-hidden', 'true');
    this.marker.id = 'gpu-selection';
    this.layer.hidden = this.marker.hidden = true;
    this.pointer.before(this.layer);
    this.pointer.after(this.marker);
    this.layer.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.lost = true;
      this.error = 'WebGL context lost';
      this.renderer = undefined;
      this.fallback();
      this.invalidate();
    });
    this.layer.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.retry();
    });
  }
  get active() {
    return this.visible;
  }
  get details() {
    return this.visible && this.renderer
      ? this.renderer.details
      : this.error
        ? 'Canvas 2D · ' + this.error
        : this.drawing;
  }
  retry() {
    if (!this.lost) this.error = '';
    this.stale = true;
    this.invalidate();
  }
  reset() {
    Object.assign(this.settings, defaults);
    remember(this.settings);
    this.retry();
  }
  prepare() {
    this.stale = true;
  }
  fallback(reason = 'Canvas 2D') {
    this.drawing = reason;
    if (!this.visible) return;
    this.layer.hidden = this.marker.hidden = true;
    this.pointer.style.opacity = '';
    this.visible = false;
  }
  outline(points: { x: number; y: number }[]) {
    this.marker.hidden = !points.length;
    if (!points.length) return;
    const xx = points.map((p) => p.x),
      yy = points.map((p) => p.y);
    const left = Math.min(...xx) - 12,
      top = Math.min(...yy) - 12;
    Object.assign(this.marker.style, {
      left: left + 'px',
      top: top + 'px',
      width: Math.max(...xx) - left + 12 + 'px',
      height: Math.max(...yy) - top + 12 + 'px',
    });
  }
  render(
    show: Show,
    frame: Frame,
    black: boolean,
    pose: Viewpoint,
    w: number,
    h: number,
    dpr: number,
    fog: boolean,
    now: number,
    coords: Map<string, { x: number; y: number }[]>,
    matrixPixels: Map<string, Uint32Array>,
  ) {
    if (this.settings.quality === 'canvas' || this.error || this.lost) return false;
    try {
      if (!this.renderer) {
        const gl = this.layer.getContext('webgl2', {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          powerPreference: 'high-performance',
          preserveDrawingBuffer: false,
        });
        if (!gl) {
          this.error = 'WebGL 2 unavailable';
          return false;
        }
        this.renderer = new Renderer(gl);
        this.stale = true;
      }
      if (this.stale) {
        this.renderer.prepare(show.fixtures, coords, matrixPixels);
        this.stale = false;
      }
      this.renderer.draw(show, frame, black, pose, this.settings, w, h, dpr, fog, now, this.surface, undefined, this.wallMedia?.());
      if (!this.visible) {
        this.pointer.style.opacity = '0';
        this.layer.hidden = false;
        this.visible = true;
      }
      return true;
    } catch (error) {
      console.warn('WebGL stage unavailable', error);
      this.error = 'GPU renderer unavailable';
      this.renderer?.destroy();
      this.renderer = undefined;
      return false;
    }
  }
  destroy() {
    this.renderer?.destroy();
    this.renderer = undefined;
    this.stale = true;
  }
}
