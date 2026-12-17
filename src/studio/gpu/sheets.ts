import type { Frame } from '../engine';
import { axes } from '../heads';
import type { Fixture, Venue } from '../model';
import { type Camera } from './camera';
import { attributes, Pass, type Shadows, type Target } from './gl';
import { hazeRange } from './haze';
import { applyTungstenAmberShift, fixtureSeed, sampleStrobe } from '../strobe';
import vertex from './sheet.vert?raw';
import fragment from './sheet.frag?raw';
import visibility from './visibility.glsl?raw';
import air from './air.glsl?raw';

type Point = { x: number; y: number };
type GL = WebGL2RenderingContext;
type Row = { f: Fixture; first: Point; last: Point };
const CELLS = 20,
  PER_ROW = 16,
  STRIDE = 16;

// Only tagged strips cast sheets. Their light is additional to the unmodified
// diode plane, and never creates a pan/tilt housing or writes back to the patch.
export class SheetPlan {
  readonly rows: Row[] = [];
  readonly data: Float32Array;
  readonly cells: Uint8Array;
  readonly width = PER_ROW * CELLS;
  readonly height: number;
  constructor(fixtures: Fixture[], coords: Map<string, Point[]>) {
    for (const f of fixtures) {
      if (f.kind !== 'strip' || !f.optic) continue;
      const path = coords.get(f.id);
      if (f.ledCount === 1) {
        // A grouped panel still emits across its entire housing.
        const a = (f.rotation * Math.PI) / 180;
        const dx = Math.cos(a) * f.width * 0.5;
        const dy = Math.sin(a) * f.width * 0.5;
        this.rows.push({ f, first: { x: f.x - dx, y: f.y - dy }, last: { x: f.x + dx, y: f.y + dy } });
      } else this.rows.push({ f, first: path?.[0] ?? f, last: path?.at(-1) ?? f });
    }
    this.height = Math.ceil(this.rows.length / PER_ROW);
    this.data = new Float32Array(STRIDE * this.rows.length);
    this.cells = new Uint8Array(this.height * this.width * 4);
  }

  populate(v: Venue, frame: Frame, airTime = 0) {
    const { cells, data } = this;
    let count = 0;
    const temp = new Uint8Array(3);
    for (const { f, first, last } of this.rows) {
      const rgb = frame.rgb.get(f.id);
      if (!f.enabled || !rgb?.length) continue;
      const aim = frame.aim.get(f.id) ?? f;
      const hasHardwareStrobe = !!f.personality?.channels.some((c) => c.role === 'strobe');
      const gate =
        hasHardwareStrobe && aim.strobe && aim.strobe.mode !== 'open' && aim.strobe.rate > 0
          ? sampleStrobe(aim.strobe, airTime, fixtureSeed(f.id))
          : 1;
      if (gate <= 0) continue;
      const tungsten = f.optic === 'tungsten';
      const hybrid = f.optic === 'hybrid' || tungsten;
      const tubeVal = 'strobeTube' in aim ? aim.strobeTube : undefined;
      const tubeBoost = f.optic === 'hybrid' ? Math.round((tubeVal ?? aim.strobe?.tube ?? 0) * gate * 255) : 0;
      // Box-filter any strip longer than the 20-cell optical model. Each
      // ordinary batten or hybrid keeps every source color without interpolation.
      const n = rgb.length / 3,
        samples = Math.min(CELLS, n);
      let energy = 0;
      for (let i = 0; i < samples; i++) {
        const a = Math.floor((i * n) / samples),
          b = Math.floor(((i + 1) * n) / samples);
        let r = 0,
          g = 0,
          blue = 0;
        for (let k = a; k < b; k++) {
          r += rgb[3 * k];
          g += rgb[3 * k + 1];
          blue += rgb[3 * k + 2];
        }
        const inv = gate / (b - a);
        temp[0] = Math.min(255, Math.round(r * inv) + tubeBoost);
        temp[1] = Math.min(255, Math.round(g * inv) + tubeBoost);
        temp[2] = Math.min(255, Math.round(blue * inv) + tubeBoost);
        if (tungsten) applyTungstenAmberShift(temp);
        const j = 4 * (count * CELLS + i);
        cells[j] = temp[0];
        cells[j + 1] = temp[1];
        cells[j + 2] = temp[2];
        cells[j + 3] = 255;
        energy += temp[0] + temp[1] + temp[2];
      }
      if (!energy) continue;
      const { ray } = axes(f, aim);
      const angle = ((aim.zoom ?? f.zoom ?? (tungsten ? 55 : hybrid ? 42 : 5)) * Math.PI) / 360;
      const tangent = Math.tan(angle);
      const dx = (last.x - first.x) * v.width,
        dy = (last.y - first.y) * v.height;
      const length = Math.hypot(dx, dy);
      const x = (first.x + last.x) * v.width * 0.5,
        y = (first.y + last.y) * v.height * 0.5,
        z = f.depth * v.depth;
      const half = Math.max(0.04, length * 0.5),
        aperture = hybrid ? 0.152 : 0.036;
      const horizontal = tangent * (hybrid ? 1 : 0.72),
        vertical = tangent * (hybrid ? 0.88 : 0.26);
      const range = hybrid
        ? Math.min(14, Math.max(v.height * 0.87, v.depth * 0.74))
        : hazeRange(v, z, ray.depth, tangent);
      const lowEdge = ray.y - (length ? Math.abs(dy / length) : 0) * horizontal - vertical;
      const limit = lowEdge > 0 ? (v.height * 1.21 - y + Math.abs(dy) * 0.5 + aperture) / lowEdge : Infinity;
      let at = count * STRIDE;
      data[at++] = x;
      data[at++] = y;
      data[at++] = z;
      data[at++] = half;
      data[at++] = ray.x;
      data[at++] = ray.y;
      data[at++] = ray.depth;
      data[at++] = Math.min(limit, range);
      data[at++] = length ? dx / length : 1;
      data[at++] = length ? dy / length : 0;
      data[at++] = aperture;
      data[at++] = horizontal;
      data[at++] = (count % PER_ROW) * CELLS;
      data[at++] = Math.floor(count / PER_ROW);
      data[at++] = samples;
      data[at++] = hybrid ? -vertical : vertical;
      count++;
    }
    return count;
  }
}

export class Sheets {
  private pass: Pass;
  private buffer: WebGLBuffer;
  private vao: WebGLVertexArrayObject;
  private colors: WebGLTexture;
  constructor(
    private gl: GL,
    public plan: SheetPlan,
  ) {
    this.pass = new Pass(gl, 'Batten sheets', vertex, [visibility, air, fragment].join('\n'));
    this.buffer = gl.createBuffer()!;
    this.vao = attributes(gl, this.buffer, [4, 4, 4, 4], 1);
    gl.bufferData(gl.ARRAY_BUFFER, plan.data.byteLength, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
    this.colors = this.texture(plan);
  }
  private texture(plan: SheetPlan) {
    const gl = this.gl;
    const colors = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, colors);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, plan.width, plan.height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return colors;
  }
  prepare(plan: SheetPlan) {
    const gl = this.gl;
    if (plan.data.length !== this.plan.data.length) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, plan.data.byteLength, gl.DYNAMIC_DRAW);
    }
    if (plan.height !== this.plan.height) {
      gl.deleteTexture(this.colors);
      this.colors = this.texture(plan);
    }
    this.plan = plan;
  }
  draw(
    v: Venue,
    frame: Frame,
    c: Camera,
    gb: Target,
    noise: WebGLTexture,
    haze: number,
    scale: number,
    shadows: Shadows,
    airTime: number,
  ) {
    const { gl, pass, plan } = this;
    const n = plan.populate(v, frame, airTime);
    if (!n) return;
    pass.use().camera(c, v, gb.w, gb.h);
    pass.texture('uDepth', 0, gb.textures[2]);
    pass.texture('uGeometry', 1, gb.textures[1]);
    pass.texture('uSurface', 2, gb.color);
    pass.texture('uNoise', 6, noise);
    pass.texture('uCells', 5, this.colors);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      plan.width,
      Math.ceil(n / PER_ROW),
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      plan.cells,
    );
    pass.shadows(shadows);
    pass.float('uLightScale', scale);
    pass.float('uHaze', haze);
    pass.float('uGain', Math.min(1, Math.pow(26 / plan.rows.length, 0.56)));
    pass.float('uTime', airTime);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, plan.data, 0, n * STRIDE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
  }
  destroy() {
    this.pass.destroy();
    this.gl.deleteTexture(this.colors);
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteBuffer(this.buffer);
  }
}
