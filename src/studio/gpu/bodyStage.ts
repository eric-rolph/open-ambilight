import { Pass, attributes } from './gl';
import type { Camera } from './camera';
import type { Fixture, Show } from '../model';
import type { EquipmentBody, Vector3 as V } from '../equipment';
import type { Frame } from '../engine';
import { fixtureGate } from '../optics';
import { articulate, cross, normalTo, unit, stageOptics, type Joint } from '../equipmentPose';
import { stageBodies, bodyFrame } from '../bodyLibrary';

const vs = `layout(location=0) in vec3 aPoint;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec4 aPart; // hinge, shading, lens coordinates
layout(location=3) in vec2 aCell;
layout(location=4) in mat3x4 fixedRows;
layout(location=7) in mat3x4 panRows;
layout(location=10) in mat3x4 tiltRows;
layout(location=13) in vec3 lamp;
uniform sampler2D uPixels;
out vec3 normal;
out vec3 color;
out vec3 world;
out vec2 uv;
flat out float glass;
void main(){
  mat3x4 rows=aPart.x<.5?fixedRows:(aPart.x<1.5?panRows:tiltRows);
  mat3 m=transpose(mat3(rows[0].xyz,rows[1].xyz,rows[2].xyz));
  world=m*aPoint+vec3(rows[0].w,rows[1].w,rows[2].w);
  normal=normalize(transpose(inverse(m))*aNormal);
  gl_Position=uVP*vec4(world,1.);
  glass=aPart.y;
  uv=aPart.zw;
  color=aCell.x>=0.?texelFetch(uPixels,ivec2(int(aCell.x),gl_InstanceID),0).rgb:lamp;
}`;
const fs = `in vec3 normal;
in vec3 color;
in vec3 world;
in vec2 uv;
flat in float glass;
layout(location=0) out vec4 base;
layout(location=1) out vec4 geometry;
void main(){
  vec3 eye=normalize(uEye-world);
  vec3 n=normalize(normal);
  if(dot(n,eye)<0.) n=-n;
  vec3 key=normalize(vec3(-.47,-.8,-.52));
  float edge=pow(1.-sat(dot(n,eye)),3.);
  float sheen=pow(sat(dot(n,normalize(eye+key))),26.);
  float id=3.;
  vec3 c;
  if(glass<0.){
    float peak=max(color.r,max(color.g,color.b));
    float r=length(uv);
    if(peak>.001){
      c=glass< -1.5?color:color*(1.25-.34*r*r+.05*cos(47.*r))+peak*.31*(1.-r);
      id=glass< -1.5?8.:9.;
    }else{
      c=vec3(.03,.045,.069)*(.86+.17*cos(47.*r))+sheen*.15;
    }
  }else{
    float light=.46+.66*sat(dot(n,key))+.15*sat(-n.z);
    c=glass*(vec3(.12,.14,.183)*light+vec3(.067,.087,.13)*edge+vec3(.17,.19,.2)*sheen);
  }
  base=vec4(clamp(c,0.,1.),1.);
  geometry=vec4(n*.5+.5,id/255.);
}`;

const stride = 39;
const joints: Record<Joint, number> = { fixed: 0, pan: 1, tilt: 2 };
const diff = (a: V, b: V) => a.map((x, i) => x - b[i]) as V;
function surface(body: EquipmentBody) {
  const verts: number[] = [];
  const glow = new Map(body.beams.filter((b) => b.glow).map((b) => [b.name, b]));
  const vertex = (v: V, n: V, j: Joint, shade: number, cell?: number, u = 0, w = 0) => {
    verts.push(...v, ...n, joints[j], shade, u, w, (cell ?? 0) - 1, 0);
  };
  for (const part of body.parts) {
    const { indices, vertices, joint, name } = part;
    const lamp = glow.get(name);
    glow.delete(name);
    const at = (i: number) => vertices.slice(indices[i] * 3, indices[i] * 3 + 3) as V;
    const finish = lamp ? -2 : joint === 'fixed' ? 0.84 : joint === 'pan' ? 1.02 : 1.16;
    for (let i = 0; i < indices.length; i += 3) {
      const a = at(i),
        b = at(i + 1),
        c = at(i + 2);
      const n = unit(cross(diff(b, a), diff(c, a)));
      if (!n.some(Boolean)) continue;
      for (const p of [a, b, c]) vertex(p, n, joint, finish, lamp?.cell);
    }
  }
  for (const beam of body.beams) {
    if (beam.glow && !glow.has(beam.name)) continue;
    const { direction: n, radius, origin: o } = beam;
    const x = normalTo(n),
      y = cross(n, x);
    const draw = (i: number) => {
      const a = (i * Math.PI) / 10,
        u = i < 0 ? 0 : Math.cos(a),
        v = i < 0 ? 0 : Math.sin(a);
      const p = o.map((w, k) => w + 0.0007 * n[k] + radius * (u * x[k] + v * y[k])) as V;
      vertex(p, n, beam.joint, -1, beam.cell, u, v);
    };
    for (let i = 0; i < 20; i++) {
      draw(-1);
      draw(i);
      draw(i + 1);
    }
  }
  return new Float32Array(verts);
}

type Group = { fixture: Fixture; stock: boolean }[];
class InstancedBody {
  readonly shape: WebGLBuffer;
  readonly stream: WebGLBuffer;
  readonly vao: WebGLVertexArrayObject;
  readonly texture: WebGLTexture;
  readonly cellCount: number;
  readonly cells: Uint8Array;
  readonly faces: number;
  readonly rows: Float32Array;
  constructor(
    readonly gl: WebGL2RenderingContext,
    readonly body: EquipmentBody,
    readonly group: Group,
  ) {
    const mesh = surface(body);
    this.shape = gl.createBuffer()!;
    this.vao = attributes(gl, this.shape, [3, 3, 4, 2]);
    this.faces = mesh.length / 12;
    gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
    this.rows = new Float32Array(group.length * stride);
    this.stream = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.stream);
    gl.bufferData(gl.ARRAY_BUFFER, this.rows.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 10; i++) {
      gl.enableVertexAttribArray(4 + i);
      gl.vertexAttribPointer(4 + i, i === 9 ? 3 : 4, gl.FLOAT, false, stride * 4, i * 16);
      gl.vertexAttribDivisor(4 + i, 1);
    }
    gl.bindVertexArray(null);
    this.cellCount = body.beams.reduce((n, b) => Math.max(n, b.cell ?? 0), 0);
    this.cells = new Uint8Array(this.cellCount * 4 * group.length);
    this.texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      this.cellCount || 1,
      this.cellCount ? group.length : 1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
  stage(
    show: Show,
    frame: Frame,
    black: boolean,
    optics: Map<string, ReturnType<typeof stageOptics>>,
    liveById?: Map<string, Fixture>,
  ) {
    const { body, group, rows, cellCount, cells } = this;
    for (let i = 0; i < group.length; i++) {
      const { fixture: base, stock } = group[i];
      const f = liveById?.get(base.id) ?? base;
      const aim = frame.aim.get(f.id) ?? f;
      const pose = articulate(body, aim.pan, -aim.tilt, bodyFrame(f, body, show.venue, stock));
      const k = i * stride;
      rows.set(pose.fixed, k);
      rows.set(pose.pan, k + 12);
      rows.set(pose.tilt, k + 24);
      const rgb = black || !f.enabled || !show.master ? undefined : frame.rgb.get(f.id);
      const gate = fixtureGate(f, aim);
      const scale = (aim.iris ?? 1) * Math.sqrt((gate?.area ?? 1) * (f.accessory?.transmission ?? 1));
      let red = 0,
        green = 0,
        blue = 0;
      if (rgb) {
        for (let j = 0; j < rgb.length; j += 3) {
          red += rgb[j];
          green += rgb[j + 1];
          blue += rgb[j + 2];
        }
        const primary = stageOptics(body, pose);
        if (primary) optics.set(f.id, primary);
      }
      const inv = (scale * 3) / (255 * (rgb?.length || 3));
      rows[k + 36] = red * inv;
      rows[k + 37] = green * inv;
      rows[k + 38] = blue * inv;
      for (let j = 0; j < cellCount; j++) {
        const slot = 4 * (i * cellCount + j);
        for (let ch = 0; ch < 3; ch++) cells[slot + ch] = (rgb?.[j * 3 + ch] ?? 0) * scale;
      }
    }
  }
  draw(pass: Pass) {
    const { gl } = this;
    pass.texture('uPixels', 4, this.texture);
    if (this.cellCount)
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        this.cellCount,
        this.group.length,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.cells,
      );
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.stream);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.rows);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, this.faces, this.group.length);
  }
  destroy() {
    const gl = this.gl;
    gl.deleteBuffer(this.stream);
    gl.deleteBuffer(this.shape);
    gl.deleteVertexArray(this.vao);
    gl.deleteTexture(this.texture);
  }
}

export class BodyStage {
  private groups: InstancedBody[] = [];
  private pass?: Pass;
  readonly optics = new Map<string, ReturnType<typeof stageOptics>>();
  count = 0;
  constructor(private gl: WebGL2RenderingContext) {}
  prepare(fixtures: Fixture[]) {
    const { replaced, batches } = stageBodies(fixtures);
    const gl = this.gl;
    this.groups.forEach((g) => g.destroy());
    this.groups = [];
    try {
      if (batches.size) this.pass ??= new Pass(gl, 'Fixture bodies', vs, fs);
      for (const [body, group] of batches) this.groups.push(new InstancedBody(gl, body, group));
    } catch (e) {
      console.warn('Detailed fixture bodies unavailable', e);
      this.destroy();
      replaced.clear();
    }
    this.count = replaced.size;
    return this.count ? fixtures.filter((f) => !replaced.has(f)) : fixtures;
  }
  update(show: Show, frame: Frame, black: boolean) {
    this.optics.clear();
    if (!this.groups.length) return;
    const liveById = new Map(show.fixtures.map((f) => [f.id, f]));
    for (const group of this.groups) group.stage(show, frame, black, this.optics, liveById);
  }
  draw(c: Camera, s: Show, w: number, h: number) {
    if (!this.groups.length) return;
    const pass = this.pass!.use();
    pass.camera(c, s.venue, w, h);
    for (const group of this.groups) group.draw(pass);
    this.gl.bindVertexArray(null);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);
  }
  destroy() {
    this.groups.forEach((g) => g.destroy());
    this.groups = [];
    this.count = 0;
    this.pass?.destroy();
    this.pass = undefined;
  }
}
