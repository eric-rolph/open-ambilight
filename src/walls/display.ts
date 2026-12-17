import { attributes, Pass } from '../studio/gpu/gl';
import { panelStride, type PanelPlot } from './panelPlot';
import type { Venue } from '../studio/model';
import type { Camera } from '../studio/gpu/camera';
import { stockPalette, type wallFrame } from './score';
import { festivalFace, study, wall } from './rig';
import vertex from './wall.vert?raw';
import fragment from './wall.frag?raw';

type GL = WebGL2RenderingContext;
export type Source = HTMLVideoElement | ImageBitmap;
export type Frame = Omit<ReturnType<typeof wallFrame>, 'photo'> & {
  photo?: ReturnType<typeof wallFrame>['photo']; blend?: number; fit?: number;
  source?: Source | HTMLCanvasElement; mix: number; mask: number; mesh: boolean;
  patterns?: [number,number]; weights?: [number,number];
  rgb?: { width: number; height: number; data: Uint8Array<ArrayBuffer> };
  plot?: PanelPlot;
  authoredScreen?: boolean;
};

const feed = `out vec2 vUV;
void main(){
  vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  gl_Position=vec4(p*2.-1.,0.,1.);
  vUV=vec2(p.x,1.-p.y);
}`;

export class Display {
  private pass: Pass;
  private texture: WebGLTexture;
  private last?: Frame['source'];
  private lastTime = -1;
  private panels?: { buffer: WebGLBuffer; vao: WebGLVertexArrayObject };
  constructor(private gl: GL, stage: boolean | { emitterVertex: string } = false) {
    const cells = typeof stage === 'object';
    this.pass = new Pass(gl, 'Wall surface', cells ? stage.emitterVertex : stage ? vertex : feed,
      (cells ? '#define EMITTERS\n' : stage ? '#define STAGE\n' : '') + fragment);
    this.texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }
  /** Stage, clean feed and offline LED projection share the exact same uniforms. */
  prepare(f: Frame) {
    const gl = this.gl, p = this.pass.use();
    const color = (name: string, value: string) => {
      const rgb = parseInt(value.slice(1), 16);
      gl.uniform3f(p.u(name), (rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255);
    };
    color('ink', f.ink);
    color('flare', f.flare);
    p.int('customPalette', f.authoredScreen || stockPalette(f) ? 0 : 1);
    gl.uniform3fv(p.u('stems'), f.stems);
    p.float('seconds', f.seconds);
    p.float('beats', f.beats);
    p.float('gain', f.gain / 100);
    p.float('detail', f.detail / 100);
    p.float('amount', f.amount / 100);
    p.int('look', f.rgb ? -1 : f.look);
    const [a, b] = f.patterns ?? [f.look, f.look];
    const [wa, wb] = f.weights ?? [0, 0];
    gl.uniform2i(p.u('patternPair'), a, b);
    gl.uniform2f(p.u('patternWeight'), wa, wb);
    p.int('composite', f.blend ?? 0);
    p.int('fitMode', f.fit ?? 0);
    const hit = f.photo;
    gl.uniform4f(p.u('photo'), hit?.age ?? 0, hit?.seed ?? 0, hit?.kind ?? 0, hit?.power ?? 0);
    p.int('maskMode', f.mask);
    p.int('mesh', +f.mesh);
    p.texture('media', 7, this.texture);
    const src = f.source;
    const video = typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement ? src : undefined;
    if (f.rgb) {
      const { width, height, data } = f.rgb;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      this.last = undefined;
    } else if (src && (!video || video.readyState >= 2)) {
      const time = video?.currentTime ?? 0;
      if (src !== this.last || time !== this.lastTime || video?.paused ||
          (typeof HTMLCanvasElement !== 'undefined' && src instanceof HTMLCanvasElement)) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
        this.last = src;
        this.lastTime = time;
      }
      p.float('mediaAspect', video ? video.videoWidth / video.videoHeight : src.width / src.height);
    } else if (!src && this.last) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      this.last = undefined;
    }
    p.float('sourceMix', src && this.last === src ? f.mix / 100 : 0);
    return p;
  }
  draw(f: Frame, camera?: Camera, w = 0, h = 0, venue?: Venue, arena = false) {
    const gl = this.gl, p = this.prepare(f);
    if (camera) {
      p.camera(camera, venue ?? study, w, h);
      p.int('usePlot', f.plot ? 1 : 0);
      p.int('festivalPlot', f.plot?.festival ? 1 : 0);
      const width = venue ? venue.width * (arena ? .60 : festivalFace.width) / wall.columns : wall.cabinet;
      const height = venue ? venue.height * (arena ? .61 : festivalFace.height) / wall.rows : wall.cabinet;
      gl.uniform4f(p.u('wallSize'), wall.columns, wall.rows, width, wall.thickness);
      p.float('tileHeight', height);
      gl.uniform2f(p.u('origin'),
        venue ? venue.height * (arena ? .205 : festivalFace.y) : study.height - wall.elevation - wall.rows * wall.cabinet,
        venue ? venue.depth * (arena ? .973 : festivalFace.depth) : wall.depth);
      if (f.plot) {
        // A single instanced draw, even on large custom plots. No readback
        // of the wall or staging of any generated pixels in the show engine.
        if (!this.panels) {
          const buffer = gl.createBuffer();
          if (!buffer) throw Error('Could not allocate a wall preview.');
          this.panels = { buffer, vao: attributes(gl, buffer, [4, 4, 2, 4], 1) };
        }
        gl.bindVertexArray(this.panels.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.panels.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, f.plot.instances, gl.STREAM_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, f.plot.instances.length / panelStride);
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
      } else {
        gl.bindVertexArray(null);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, wall.columns * wall.rows);
      }
    } else {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      p.draw();
    }
  }
  destroy() {
    if (this.panels) {
      this.gl.deleteVertexArray(this.panels.vao);
      this.gl.deleteBuffer(this.panels.buffer);
    }
    this.gl.deleteTexture(this.texture);
    this.pass.destroy();
  }
}
