import { Pass, fullscreen } from './gpu/gl';
import type { EquipmentBody, Vector3 as V } from './equipment';
import { articulate, extents, normalTo, cross, dot, unit, type Joint } from './equipmentPose';

type View = {
  pan: number;
  tilt: number;
  yaw: number;
  elevation: number;
  zoom: number;
  focus: 'all' | Joint | 'light';
  light: boolean;
  explode: number;
};

const index = { all: -1, fixed: 0, pan: 1, tilt: 2, light: 3 };
const joints: Joint[] = ['fixed', 'pan', 'tilt'];
const pi = Math.PI;
const plus = (a: V, b: V, r = 1): V => [a[0] + r * b[0], a[1] + r * b[1], a[2] + r * b[2]];
const diff = (a: V, b: V): V => plus(a, b, -1);

const studio = `
in vec2 uv;
uniform vec4 board;
out vec4 result;
float line(vec2 p){
 vec2 d = abs(fract(p+.5)-.5)/max(fwidth(p),vec2(.00001));
 return 1.-smoothstep(.0,1.,min(d.x,d.y));
}
void main(){
 vec2 p=(uv-.5)*uResolution/min(uResolution.x,uResolution.y);
 // A calibrated screen plane through the centre of the object.
 vec2 mm=(uv-.5)*uResolution/board.x;
 float grid=.031*line(mm/board.y)+.039*line(mm/(5.*board.y));
 float light=exp(-dot(p,p)*2.1);
 vec3 bg=mix(vec3(.032,.042,.072),vec3(.151,.19,.258),light);
 bg+=grid*vec3(.6,.83,1.)*(.32+.68*light);
 vec2 floorUV=vec2(p.x/board.w,(p.y+board.z)/.055);
 bg*=1.-.73*exp(-dot(floorUV,floorUV));
 result=vec4(bg,1.);
}`;
const vertex = `
layout(location=0)in vec3 position;
layout(location=1)in vec3 normal;
layout(location=2)in vec4 params; // joint, surface, u, v
uniform vec4 rows[9];
uniform vec3 aim;
uniform float spread;
out vec3 norm;
out vec3 eye;
out vec3 pos;
out vec4 detail;
void main(){
 int n=3*int(params.x);
 vec3 p=vec3(dot(rows[n],vec4(position,1)),dot(rows[n+1],vec4(position,1)),dot(rows[n+2],vec4(position,1)));
 norm=vec3(dot(rows[n].xyz,normal),dot(rows[n+1].xyz,normal),dot(rows[n+2].xyz,normal));
 detail=params;
 pos=p-aim;
 if(params.y>0.5) {
   p+=normalize(norm)*spread;
   if(params.y==2.) {
      // Keep the halo on the camera side of the tilted luminous surface.
      p-=uForward*length(norm)*1.08;
      p+=(uRight*params.z-uDown*params.w)*uSize.y*length(norm);
   }
 }
 eye=uEye-p;
 float z=-dot(eye,uForward);
 float a=uPlanes.x,b=uPlanes.y;
 gl_Position=vec4(2.*vec2(-dot(eye,uRight),dot(eye,uDown))*uFocal/uResolution,((a+b)*z-2.*a*b)/(b-a),z);
}`;
// Two vertical light strips, a broad overhead softbox, and a cool kicker.
// Colors in this pass are already display-referred.
const fragment = `
in vec3 norm;
in vec3 eye;
in vec3 pos;
in vec4 detail;
out vec4 result;
uniform float lamp;
uniform int focus;
float pow5(float x){return x*x*x*x*x;}
float lightBox(vec3 r,vec3 dir,float sharp){
 return exp(-sharp*max(0.,1.-dot(r,normalize(dir))));
}
void main(){
 vec3 N=normalize(norm), V=normalize(eye);
 float facing=dot(N,V);
 int surface=int(detail.y+.5);
 bool selected=focus>=0 && (focus==int(detail.x+.5)||focus==3&&surface>0);
 float emphasis=selected||focus<0?1.:.37;
 if(surface>0){
   if(facing<0.)discard;
   vec2 p=detail.zw;
   float d=length(p);
   if(surface==2) {
     float a=max(0.,exp(-5.*d*d)-.0068);
     result=vec4(vec3(.14,.69,1.)*.215*a*facing*lamp*emphasis,1.);
     return;
   }
   if(surface==3){
     float edge=max(abs(p.x),abs(p.y));
     float rim=smoothstep(.86,1.,edge);
     vec3 chip=mix(vec3(.026,.091,.153),vec3(.16,.78,1.),lamp);
     chip+=vec3(.56,.18,.11)*lamp*exp(-1.6*d*d);
     result=vec4((chip*(1.-.75*rim)+.12*pow5(1.-facing))*emphasis,1.); return;
   }
   if(d>1.)discard;
   float aa=max(.004,fwidth(d));
   float ring=1.-smoothstep(.01,.01+aa,abs(d-.93));
   float rim=smoothstep(.91-aa,.99,d);
   float reflectance=exp(-40.*pow(abs(p.y+.27*p.x-.43+.31*d*d),2.));
   float barrel=1.-smoothstep(.76,.95,d);
   float bands=cos(60.*d)*.5+.5;
   vec3 glass=vec3(.024,.089,.14)+vec3(.027,.18,.26)*barrel*bands;
   glass+=vec3(.18,.34,.41)*reflectance+.08*pow5(1.-facing);
   vec3 luminous=mix(vec3(.36,.88,1.),vec3(.97,1.,1.),1.-smoothstep(.23,.9,d));
   luminous+=.16*reflectance-.03*bands;
   vec3 base=mix(glass,luminous,lamp);
   base=mix(base,vec3(.041,.074,.115),rim*.97);
   base+=vec3(.22,.58,.66)*ring;
   result=vec4(base*emphasis,1.); return;
 }
 if(facing<0.)N=-N;
 float f=clamp(abs(facing),0.,1.);
 vec3 R=reflect(-V,N);
 vec3 n=vec3(dot(N,uRight),dot(N,-uDown),dot(N,-uForward));
 vec3 r=vec3(dot(R,uRight),dot(R,-uDown),dot(R,-uForward));
 float soft=max(0.,dot(n,normalize(vec3(-.75,1.,.43))));
 float bounce=max(0.,dot(n,normalize(vec3(.97,-.25,.1))));
 float edge=pow5(1.-f);
 float gradient=smoothstep(-.6,.65,pos.z/uSize.x);
 vec3 plastic=vec3(.065,.079,.112)+vec3(.135,.161,.190)*soft+vec3(.04,.057,.094)*bounce;
 plastic*=.82+.29*gradient;
 float gleam=.27*lightBox(r,vec3(-.81,.9,.2),15.)+.15*lightBox(r,vec3(.45,-.1,1.),23.);
 float strip=lightBox(normalize(r*vec3(1.,.22,1.)),vec3(.94,0.,-.6),46.);
 float rim=smoothstep(.38,.93,n.x*.79+n.y*.61);
 vec3 lit=plastic + gleam*vec3(.86,.93,1.)+(.46*strip+.16*rim+.31*edge)*vec3(.53,.78,1.);
 lit+=.095*vec3(.6,.8,1.)*pow5(max(n.y,0.));
 lit+=.014*(fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))))-.5);
 lit+=.13*vec3(.75,.63,1.)*lightBox(r,vec3(-1.,-.4,-.7),9.);
 if(selected)lit=lit*vec3(.66,1.18,1.38)+vec3(.015,.24,.285)+vec3(.1,.45,.44)*edge;
 result=vec4(lit*emphasis,1.);
}`;

const STEP = 10;
function assemble(body: EquipmentBody, span: number) {
  const out: number[] = [];
  const glow = new Map(body.beams.filter((b) => b.glow).map((b) => [b.name, b]));
  for (const part of body.parts) {
    const luminous = glow.get(part.name);
    const { vertices, indices } = part;
    const at = (i: number): V => [vertices[3 * i], vertices[3 * i + 1], vertices[3 * i + 2]];
    // Angle-weighted corners preserve sharp housing seams. Do not blend
    // across a joint, an inconsistent winding, or the face of a side plate.
    const adj: { normal: V; angle: number }[][] = Array.from({ length: vertices.length / 3 }, () => []);
    const faces: V[] = [];
    const u = luminous && normalTo(luminous.direction);
    const v = luminous && u && cross(luminous.direction, u);
    let du = 1e-8,
      dv = 1e-8;
    if (luminous && u && v)
      for (let i = 0; i < vertices.length / 3; i++) {
        const p = diff(at(i), luminous.origin);
        du = Math.max(du, Math.abs(dot(p, u)));
        dv = Math.max(dv, Math.abs(dot(p, v)));
      }
    for (let i = 0; i < indices.length; i += 3) {
      const points = [at(indices[i]), at(indices[i + 1]), at(indices[i + 2])];
      const normal = unit(cross(diff(points[1], points[0]), diff(points[2], points[0])));
      faces.push(normal);
      for (let j = 0; j < 3; j++) {
        const a = unit(diff(points[(j + 1) % 3], points[j])),
          b = unit(diff(points[(j + 2) % 3], points[j]));
        const angle = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
        adj[indices[i + j]].push({ normal, angle });
      }
    }
    for (let i = 0; i < indices.length; i++) {
      const here = indices[i],
        face = faces[Math.floor(i / 3)],
        neighbors = adj[here];
      let normal: V = face;
      if (neighbors.length > 1 && neighbors.length <= 64) {
        let sum: V = [0, 0, 0];
        for (const e of neighbors) if (dot(face, e.normal) > 0.81) sum = plus(sum, e.normal, e.angle);
        if (dot(sum, sum) > 1e-10) normal = unit(sum);
      }

      const pos = at(here);
      if (luminous && u && v && dot(face, luminous.direction) > 0.96) {
        const d = diff(pos, luminous.origin);
        out.push(...pos, ...normal, index[part.joint], 3, dot(d, u) / du, dot(d, v) / dv);
      } else out.push(...pos, ...normal, index[part.joint], 0, 0, 0);
    }
  }
  // Disks use the GDTF beam aperture, distinct from physical glow panels.
  const flares: number[] = [];
  const shaped = new Set(body.parts.map((p) => p.name));
  for (const b of body.beams) {
    if (b.glow && shaped.has(b.name)) continue;
    const x = normalTo(b.direction),
      y = cross(b.direction, x),
      r = Math.max(b.radius, span * 0.001);
    const count = body.beams.length > 32 ? 16 : 64;
    function pt(x1: number, y1: number) {
      const pos = plus(plus(b.origin, x, x1 * r), y, y1 * r);
      out.push(...pos, ...b.direction, index[b.joint], 1, x1, y1);
    }
    for (let n = 0; n < count; n++) {
      pt(0, 0);
      for (const a of [n, n + 1]) pt(Math.cos((2 * pi * a) / count), Math.sin((2 * pi * a) / count));
    }
    // Halo billboard has a per-lens physical size encoded in the normal.
    for (const [dx, dy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, -1],
      [1, 1],
      [-1, 1],
    ])
      flares.push(...b.origin, ...b.direction.map((v) => v * r), index[b.joint], 2, dx, dy);
  }
  const data = new Float32Array(out.length + flares.length);
  data.set(out);
  data.set(flares, out.length);
  return { data, count: out.length / STEP, halo: flares.length / STEP };
}
/** Product inspection in the fixture's local frame. No show state is modified. */
export class EquipmentPreview {
  private readonly gl: WebGL2RenderingContext;
  private readonly studio: Pass;
  private readonly material: Pass;
  private readonly vbo: WebGLBuffer;
  private readonly vao: WebGLVertexArrayObject;
  private cached?: EquipmentBody;
  private bounds?: ReturnType<typeof extents>;
  private count = 0;
  private halo = 0;
  private disposed = false;
  constructor(private readonly canvas: HTMLCanvasElement) {
    const g = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: true,
      preserveDrawingBuffer: true,
    });
    if (!g)
      throw Error(
        'Fixture inspection requires WebGL 2. Enable hardware acceleration or use a compatible browser.',
      );
    this.gl = g;
    try {
      this.studio = new Pass(g, 'Inspection grid', fullscreen, studio);
      this.material = new Pass(g, 'Fixture finish', vertex, fragment);
      this.vao = g.createVertexArray()!;
      this.vbo = g.createBuffer()!;
      if (!this.vao || !this.vbo) throw Error('Could not allocate inspection geometry.');
      g.bindVertexArray(this.vao);
      g.bindBuffer(g.ARRAY_BUFFER, this.vbo);
      for (let i = 0; i < 3; i++) {
        g.enableVertexAttribArray(i);
        g.vertexAttribPointer(i, i === 2 ? 4 : 3, g.FLOAT, false, 4 * STEP, i * 12);
      }
      g.bindVertexArray(null);
      g.bindBuffer(g.ARRAY_BUFFER, null);
    } catch (e) {
      this.destroy();
      throw e;
    }
  }
  draw(body: EquipmentBody, view: View) {
    const g = this.gl;
    if (this.disposed || g.isContextLost()) throw Error('Reopen the fixture to restore the 3D preview.');
    const { canvas } = this;
    const w = Math.max(1, canvas.clientWidth),
      h = Math.max(1, canvas.clientHeight);
    const scale = Math.min(2, Math.max(window.devicePixelRatio, 1.5), 2560 / w, 2048 / h);
    const width = Math.max(1, Math.round(w * scale));
    const height = Math.max(1, Math.round(h * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    g.viewport(0, 0, width, height);
    if (body !== this.cached) {
      const bounds = extents(body, articulate(body, 0, 0));
      if (!Number.isFinite(bounds.span)) throw Error('No fixture surface to inspect.');
      const { data, count, halo } = assemble(body, bounds.span);
      g.bindBuffer(g.ARRAY_BUFFER, this.vbo);
      g.bufferData(g.ARRAY_BUFFER, data, g.STATIC_DRAW);
      g.bindBuffer(g.ARRAY_BUFFER, null);
      this.count = count;
      this.halo = halo;
      this.cached = body;
      this.bounds = bounds;
    }
    const { span, center, size } = this.bounds!;
    const pose = articulate(body, view.pan, -view.tilt);
    const explode = Math.min(1, Math.max(0, view.explode));
    const rows: number[] = [];
    const active = joints.filter(
      (j) => body.parts.some((p) => p.joint === j) || body.beams.some((b) => b.joint === j),
    );
    for (const j of joints) {
      const matrix = pose[j].slice();
      const lift = (active.length - 1) / 2 - active.indexOf(j);
      matrix[11] += lift * explode * span * 0.23;
      rows.push(...matrix);
    }
    const yaw = (view.yaw * pi) / 180,
      el = (Math.min(89.9, Math.max(-89.9, view.elevation)) * pi) / 180;
    const right: V = [Math.cos(yaw), Math.sin(yaw), 0];
    const forward: V = [-Math.sin(yaw) * Math.cos(el), Math.cos(yaw) * Math.cos(el), -Math.sin(el)];
    const down = cross(forward, right);
    const zoom = Math.min(5, Math.max(0.15, view.zoom));
    const distance = span * 2.75;
    const eye = plus(center, forward, -distance);
    const k = Math.min(width, height);
    const extra = 0.23 * (active.length - 1) + (body.beams.length ? 0.11 : 0);
    const density = (k * 0.67 * zoom) / (span * (1 + explode * extra));
    const grid = Math.pow(10, Math.floor(Math.log10(span * 0.12)));
    const minor = grid * (grid < span * 0.024 ? 5 : grid < span * 0.05 ? 2 : 1);
    g.disable(g.DEPTH_TEST);
    g.disable(g.BLEND);
    g.clear(g.DEPTH_BUFFER_BIT);
    const bg = this.studio.use();
    g.uniform2f(bg.u('uResolution'), width, height);
    g.uniform4f(
      bg.u('board'),
      density,
      minor,
      Math.min(0.44, 0.365 * zoom),
      Math.min(0.58, 0.14 + (0.23 * size[0]) / span),
    );
    bg.draw();
    const mat = this.material.use();
    g.uniform3fv(mat.u('aim'), center);
    g.uniform3fv(mat.u('uRight'), right);
    g.uniform3fv(mat.u('uDown'), down);
    g.uniform3fv(mat.u('uForward'), forward);
    g.uniform3fv(mat.u('uEye'), eye);
    g.uniform3f(mat.u('uSize'), span, 3.1, 0);
    g.uniform2f(mat.u('uResolution'), width, height);
    g.uniform2f(mat.u('uPlanes'), distance * 0.1, distance * 3);
    g.uniform4fv(mat.u('rows[0]'), rows);
    mat.float('uFocal', density * distance);
    mat.int('focus', index[view.focus]);
    mat.float('lamp', view.light ? 1 : 0);
    mat.float('spread', span * (0.0004 + 0.14 * explode));
    g.enable(g.DEPTH_TEST);
    g.bindVertexArray(this.vao);
    g.drawArrays(g.TRIANGLES, 0, this.count);
    if (view.light && this.halo) {
      g.depthMask(false);
      g.enable(g.BLEND);
      g.blendFunc(g.ONE, g.ONE);
      g.drawArrays(g.TRIANGLES, this.count, this.halo);
      g.depthMask(true);
      g.disable(g.BLEND);
    }
    g.bindVertexArray(null);
  }
  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    this.gl.useProgram(null);
    this.studio?.destroy();
    this.material?.destroy();
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteBuffer(this.vbo);
    this.cached = undefined;
    this.bounds = undefined;
  }
}
