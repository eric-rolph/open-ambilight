import { clamp, type Fixture, type Show } from '../model';
import type { Frame } from '../engine';
import { axes, isLamp } from '../heads';
import { fixtureGate } from '../optics';

type Point = { x: number; y: number };
type Vec = [number, number, number];
type Section = [distance: number, radius: number, finish: number];
const MAX_DIODES = 65536;
const BODY = 10,
  INSTANCE = 13,
  SITE = 10;

// One indexed lamp mesh. Each surface belongs to the fixed base (0), pan
// assembly (1), or barrel (2). A negative finish identifies the convex lens.
// The other VAO uses the same instance inputs for camera-facing emitter cells.
export function headScale(f: Fixture, width: number, height: number) {
  return Math.max(0.62, Math.min(1.2, f.width * width * 1.45, f.height * height * 2.4));
}
export function lampRGB(
  rgb: Uint8Array | Uint8ClampedArray | undefined,
  buf: Float32Array,
  at: number,
  iris = 1,
) {
  let r = 0,
    g = 0,
    b = 0;
  if (rgb)
    for (let i = 0; i < rgb.length; i += 3) {
      r += rgb[i];
      g += rgb[i + 1];
      b += rgb[i + 2];
    }
  const scale = (3 * clamp(iris)) / (255 * (rgb?.length || 3));
  buf[at] = r * scale;
  buf[at + 1] = g * scale;
  buf[at + 2] = b * scale;
  return scale > 0 && r + g + b > 0;
}
export const emitVertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec4 aSurface;
layout(location=3) in vec4 iSite;
layout(location=4) in vec3 iRight;
layout(location=5) in vec3 iRay;
layout(location=6) in vec3 iColor;

uniform mat4 uVP;
uniform vec3 uSize, uEye, uRight, uDown;
uniform vec2 uResolution;
uniform float uFocal;

out vec3 vNormal;
out vec3 vTint;
out vec2 vUV;
flat out float vKind;

void main(){
  vec3 pivot = iSite.xyz * uSize;
  vTint = iColor;
  if(iSite.w == 0.) {
    // Four camera-facing corners. Project the pitch to keep rectangular
    // video cells contiguous at normal incidence, and visible edge-on.
    vec2 q = vec2((gl_VertexID & 1)*2-1, (gl_VertexID >> 1)*2-1);
    bool tile = iRight.z > .5;
    pivot.y = min(pivot.y, uSize.y - .012);
    vec4 centre = uVP * vec4(pivot,1.);
    float density = uFocal / max(.001, centre.w);
    vec3 stepX = vec3(iRight.xy * uSize.xy, 0.);
    float maximum = max(4.,min(uResolution.x,uResolution.y)*(tile?.055:.026));
    vec2 offset;
    vec3 cellCorner=vec3(0.);
    float coverage;
    if(tile) {
      vec3 stepY = vec3(iRay.xy*uSize.xy,0.);
      vec2 x = vec2(dot(stepX,uRight),dot(stepX,uDown))*(.505*density);
      vec2 y = vec2(dot(stepY,uRight),dot(stepY,uDown))*(.505*density);
      vec2 radii = vec2(length(x),length(y));
      coverage = min(radii.x,radii.y);
      if(coverage > .68 && abs(x.x*y.y-x.y*y.x) > .42*radii.x*radii.y) {
        // Keep rotated LED panels tessellated. Edge-on cells fall back to a
        // camera-facing pixel instead of vanishing when one axis collapses.
        vec2 local = q*min(vec2(1.),maximum/radii);
        // Perspective divide after adding the two local edge vectors.
        // Projecting a flat screen-space quad opens gaps at oblique angles.
        cellCorner=.501*(local.x*stepX+local.y*stepY);
        offset=vec2(0.);
      } else {
        offset = q*clamp(abs(x)+abs(y),vec2(.69),vec2(maximum));
      }
      vKind = 3.;
    } else {
      bool strip = iRay.z > 1.5;
      float pitch = length(stepX);
      float r = iRay.z == 1. ? .093 : clamp(pitch*.42,.044,.094);
      coverage = r*density;
      float minimum = strip ? max(1.72,.00275*uResolution.y) : max(1.43,.00245*uResolution.y);
      float radius = clamp(coverage,minimum,maximum);
      vec2 tangent = vec2(dot(stepX,uRight),dot(stepX,uDown))*density;
      float spacing = length(tangent);
      if(strip && spacing>.15) {
        // Widen a distant strip perpendicular to the tape, preserving its
        // distinct pixels along the tape even when their pitch is subpixel.
        tangent /= spacing;
        offset = q.x*clamp(.52*spacing,.68,radius)*tangent + q.y*radius*vec2(-tangent.y,tangent.x);
      } else offset = q*radius;
      vKind = strip ? 4. : 2.;
    }
    float peak = max(max(iColor.r,iColor.g),iColor.b);
    float recovery = 1.-smoothstep(.8,3.,coverage);
    vTint *= min(1./max(.001,peak),1.+recovery*(tile?.12:.27));
    gl_Position = centre + uVP*vec4(cellCorner,0.);
    gl_Position.xy += vec2(2.,-2.)*offset*centre.w/uResolution;
    vUV = q;
    vNormal = normalize(uEye-pivot);
    return;
  }

  float mount = sign(iSite.w);
  float size = abs(iSite.w);
  pivot.y = min(pivot.y, uSize.y - (mount < 0. ? .387 : .275)*size);
  vec3 vertical = vec3(0., mount, 0.);
  mat3 pose;
  if (aSurface.x < .5) {
    pose = mat3(vec3(1.,0.,0.), vertical, vec3(0.,0.,-1.));
  } else if(aSurface.x < 1.5) {
    pose = mat3(iRight,vertical,vec3(iRight.z,0.,-iRight.x));
  } else {
    pose = mat3(iRight,iRay,mount*cross(iRay,iRight));
  }
  vec3 p = pivot + pose * aPosition * size;
  vec3 n = pose * aNormal;
  if(aSurface.x>2.5) {
    // Fill the gap beneath floor-mounted units with a short riser.
    float h = pivot.y+.38*size;
    p = (mount<0. && uSize.y-h<1.5)
      ? vec3(pivot.x+aPosition.x*size,mix(h,uSize.y,aPosition.y),pivot.z+aPosition.z*size)
      : pivot;
    n = aNormal;
  }
  vNormal = n;
  vUV = aSurface.zw;
  gl_Position = uVP * vec4(p,1.);
  if (aSurface.y < 0.) {
    vKind = 1.;
    return;
  }
  vKind = 0.;
  vec3 eye = normalize(uEye-p);
  vec3 key = normalize(vec3(-.52,-.76,-.58));
  float diffuse = .54 + .55*max(0.,dot(n,key)) + .18*max(0.,-n.z);
  float rim = pow(1.-clamp(dot(n,eye),0.,1.),3.);
  float gloss = pow(max(0.,dot(n,normalize(key+eye))),22.);
  vTint = aSurface.y * (vec3(.125,.143,.186)*diffuse + vec3(.057,.064,.081)*rim
                   + vec3(.19,.21,.23)*gloss);
  // A narrow spill band along the inner rim catches the source color.
  if(aSurface.x == 2. && aPosition.y > .17)
    vTint += iColor * smoothstep(.17,.22,aPosition.y)*.27;
}`;

export const emitFragment = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vTint;
in vec2 vUV;
flat in float vKind;
uniform vec3 uRight, uDown;

layout(location=0) out vec4 base;
layout(location=1) out vec4 geometry;

void main(){
  vec3 n = normalize(vNormal);
  vec3 c = vTint;
  float id = 3.;
  float peak = max(c.r,max(c.g,c.b));
  if(vKind == 1.) {
    float r = length(vUV);
    float fresnel = .5+.5*cos(r*47.);
    vec3 glass = vec3(.034,.052,.078)*(.8+fresnel*.35);
    float sheen = max(0.,1.-length((vUV+vec2(.34,.41))*vec2(2.1,4.4)));
    if(peak>0.) {
      c = c*(1.25-.34*r*r + .08*fresnel) + peak*(.32*(1.-r)+.22*sheen);
      id = 9.;
    } else c = glass + sheen*.15;
  } else if (vKind >= 2.) {
    bool panel = vKind == 3.;
    float d = panel ? max(abs(vUV.x),abs(vUV.y)) : vKind == 4. ? sqrt(length(vUV*vUV)) : length(vUV);
    if (d>1.) discard;
    if (!panel) {
      n = normalize(n + .62*(vUV.x*uRight+vUV.y*uDown));
      c *= min(1./max(.001,peak),1.16-.20*d*d);
    }
    if (peak > 0.) {
      id = 8.;
      c *= 1.-(panel?.10:.36)*smoothstep(.83,1.,d);
    } else {
      c = panel ? vec3(.021,.026,.039) : vec3(.078,.089,.115)*(1.-.42*d);
    }
  }
  base = vec4(clamp(c,0.,1.),1.);
  geometry = vec4(n*.5+.5,id/255.);
}`;

function hardware(detail: number) {
  const detailed = detail === 2;
  const vertices: number[] = [],
    indices: number[] = [];
  const vertex = (p: Vec, normal: Vec, part: number, finish: number) => {
    vertices.push(...p, ...normal, part, finish, p[0] / 0.116, p[2] / 0.116);
  };
  function quad(a: number, b: number, c: number, d: number) {
    indices.push(a, b, c, c, b, d);
  }
  function box(part: number, centre: Vec, size: Vec, finish: number) {
    for (let k = 0; k < 3; k++)
      for (const sign of [-1, 1]) {
        const start = vertices.length / BODY;
        const normal: Vec = [0, 0, 0];
        normal[k] = sign;
        for (let corner = 0; corner < 4; corner++) {
          const dir = [0, 0, 0];
          dir[k] = sign;
          dir[(k + 1) % 3] = corner & 1 ? 1 : -1;
          dir[(k + 2) % 3] = corner & 2 ? 1 : -1;
          const p = centre.map((v, i) => v + 0.5 * size[i] * dir[i]) as Vec;
          vertex(p, normal, part, finish);
        }
        quad(start, start + 1, start + 2, start + 3);
      }
  }

  // Surface of revolution around local +Y, or around +/-X for the tilt motors.
  // Each pair of profile rings gets its own normals to preserve machined edges.
  function turn(part: number, sections: Section[], sides: number, motor = 0) {
    for (let j = 1; j < sections.length; j++) {
      const [y0, r0] = sections[j - 1],
        [y1, r1, finish] = sections[j];
      const length = Math.hypot(y1 - y0, r1 - r0),
        radial = (y1 - y0) / length,
        ny = (r0 - r1) / length;
      const start = vertices.length / BODY;
      for (let k = 0; k < sides; k++) {
        const angle = (k * 2 * Math.PI) / sides,
          x = Math.cos(angle),
          z = Math.sin(angle);
        const normal: Vec = motor ? [ny * motor, x * radial, z * radial] : [x * radial, ny, z * radial];
        for (let ring = j - 1; ring <= j; ring++) {
          const [y, r] = sections[ring];
          vertex(motor ? [y * motor, x * r, z * r] : [x * r, y, z * r], normal, part, finish);
        }
        const a = start + k * 2,
          b = start + ((k + 1) % sides) * 2;
        quad(a, a + 1, b, b + 1);
      }
    }
  }

  // Fixed shoe, pan bearing, rotating bridge, two side arms and axle caps.
  box(0, [0, -0.344, 0], [0.433, 0.082, 0.256], 0.8);
  box(3, [0, 0.5, 0], [0.345, 1, 0.22], 0.61);
  if (detail === 1)
    turn(
      1,
      [
        [-0.304, 0.134, 0],
        [-0.276, 0.15, 1.36],
        [-0.264, 0.136, 0.68],
      ],
      7,
    );
  if (detailed) {
    turn(
      1,
      [
        [-0.304, 0.134, 0],
        [-0.286, 0.15, 1.6],
        [-0.264, 0.136, 0.68],
      ],
      12,
    );
    for (const side of [-1, 1]) {
      box(0, [side * 0.168, -0.376, 0], [0.052, 0.018, 0.282], 0.54);
      box(0, [0, -0.343, side * 0.129], [0.215, 0.037, 0.006], 0.42);
    }
  }
  box(1, [0, -0.253, 0], [0.422, detail ? 0.057 : 0.105, 0.161], 1.07);
  for (const side of [-1, 1]) {
    box(1, [side * 0.19, -0.119, 0], [0.054, 0.266, 0.138], 0.9);
    if (detail === 1)
      turn(
        1,
        [
          [0.149, 0.077, 0],
          [0.219, 0.077, 1.08],
          [0.228, 0, 0.65],
        ],
        7,
        side,
      );
    if (detailed) {
      box(1, [side * 0.218, -0.139, 0], [0.01, 0.116, 0.081], 0.54);
      turn(
        1,
        [
          [0.149, 0.077, 0],
          [0.219, 0.077, 0.95],
          [0.228, 0.061, 1.62],
          [0.228, 0.039, 0.59],
          [0.231, 0.032, 1.72],
          [0.231, 0, 0.71],
        ],
        10,
        side,
      );
    }
  }
  const sides = detailed ? 16 : detail ? 10 : 8;
  turn(
    2,
    detailed
      ? [
          [-0.19, 0, 0],
          [-0.19, 0.096, 0.46],
          [-0.153, 0.143, 0.86],
          [-0.112, 0.158, 1.1],
          [-0.036, 0.158, 0.81],
          [0.048, 0.146, 0.98],
          [0.142, 0.125, 0.69],
          [0.144, 0.136, 1.52],
          [0.175, 0.136, 0.67],
          [0.182, 0.143, 1.28],
          [0.207, 0.143, 0.93],
          [0.216, 0.132, 1.6],
          [0.216, 0.116, 0.62],
        ]
      : detail
        ? [
            [-0.186, 0, 0],
            [-0.186, 0.121, 0.52],
            [-0.117, 0.158, 0.94],
            [0.044, 0.146, 0.8],
            [0.17, 0.128, 0.72],
            [0.181, 0.143, 1.4],
            [0.211, 0.143, 0.85],
            [0.216, 0.116, 1.22],
          ]
        : [
            [-0.183, 0, 0],
            [-0.183, 0.131, 0.61],
            [-0.092, 0.157, 0.96],
            [0.171, 0.129, 0.78],
            [0.211, 0.14, 1.4],
            [0.216, 0.116, 0.72],
          ],
    sides,
  );
  turn(
    2,
    [
      [0.216, 0.116, 0],
      [0.232, 0.084, -1],
      [0.242, 0, -1],
    ],
    sides,
  );
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
}

interface Batch {
  f: Fixture;
  first: number;
  count: number;
}

function diodePlan(fixtures: Fixture[], coords: Map<string, Point[]>, matrixPixels: Map<string, Uint32Array>) {
  const batches: Batch[] = [];
  let count = 0;
  for (const f of fixtures) {
    if (isLamp(f)) continue;
    const n = coords.get(f.id)?.length ?? 0;
    if (!n) continue;
    batches.push({ f, first: 0, count: n });
    count += n;
  }
  // Reserve at least one sample for each fixture before dividing up the remainder.
  const share = Math.min(1, (MAX_DIODES - batches.length) / Math.max(1, count - batches.length));
  const capacity = Math.min(count, MAX_DIODES);
  const sites = new Float32Array(capacity * SITE),
    pixels = new Uint32Array(capacity);
  let cursor = 0;
  for (const batch of batches) {
    const { f } = batch,
      points = coords.get(f.id)!,
      remap = matrixPixels.get(f.id);
    const n = points.length,
      take = 1 + Math.floor((n - 1) * share);
    const tile = f.kind === 'matrix';
    const cols = tile && n > 1 ? Math.max(2, Math.round(Math.sqrt((n * f.width) / Math.max(0.05, f.height)))) : 1;
    const rows = tile ? Math.ceil(n / cols) : 1;
    const reduced = tile && take < n;
    const nx = reduced ? Math.min(take, Math.max(1, Math.round(cols * Math.sqrt(take / n)))) : cols;
    const ny = reduced ? Math.max(1, Math.floor(take / nx)) : rows;
    const dx = f.width / nx,
      dy = f.height / ny;
    const angle = (f.rotation * Math.PI) / 180,
      cos = Math.cos(angle),
      sin = Math.sin(angle);
    batch.first = cursor;
    batch.count = reduced ? nx * ny : take;
    for (let j = 0; j < batch.count; j++) {
      let i = j;
      if (reduced) {
        // Select a smaller 2D grid. A stride through a serpentine scan would
        // alternately drop the same columns and reverse the adjacent row.
        const col = Math.floor((((j % nx) + 0.5) * cols) / nx);
        const row = Math.floor(((Math.floor(j / nx) + 0.5) * rows) / ny);
        i = Math.min(n - 1, row * cols + (row % 2 ? cols - col - 1 : col));
      } else if (take < n) {
        i = take === 1 ? Math.floor(n / 2) : Math.round((j * (n - 1)) / (take - 1));
      }
      const p = points[i],
        neighbour = points[i + 1] ?? points[i - 1] ?? p;
      const b = cursor * SITE;
      sites[b] = p.x;
      sites[b + 1] = p.y;
      sites[b + 2] = f.depth;
      if (tile) {
        // The plot positions end on the panel border. Bring each sample
        // inward half a cell to avoid drawing over adjacent video panels.
        const ox = p.x - f.x,
          oy = p.y - f.y;
        const u = reduced ? ((j % nx) + 0.5 - 0.5 * nx) * dx : (cos * ox + sin * oy) * (1 - 1 / nx);
        const v = reduced ? (Math.floor(j / nx) + 0.5 - 0.5 * ny) * dy : (-sin * ox + cos * oy) * (1 - 1 / ny);
        sites[b] = Math.min(1, Math.max(0, f.x + cos * u - sin * v));
        sites[b + 1] = Math.min(1, Math.max(0, f.y + sin * u + cos * v));
        sites[b + 4] = dx * cos;
        sites[b + 5] = dx * sin;
        sites[b + 6] = 1;
        sites[b + 7] = -dy * sin;
        sites[b + 8] = dy * cos;
      } else {
        sites[b + 4] = ((neighbour.x - p.x) * n) / take;
        sites[b + 5] = ((neighbour.y - p.y) * n) / take;
        sites[b + 9] = f.kind === 'pathway' || n === 1 ? 1 : f.kind === 'strip' ? 2 : 0;
      }
      pixels[cursor++] = 3 * (remap?.[i] ?? Math.floor((i * f.ledCount) / n));
    }
  }
  return {
    sites: sites.subarray(0, cursor * SITE),
    pixels: pixels.subarray(0, cursor),
    batches,
    colors: new Uint8Array(cursor * 4),
  };
}

export class Emitters {
  private readonly gl: WebGL2RenderingContext;
  private readonly lampVAO: WebGLVertexArrayObject;
  private readonly ledVAO: WebGLVertexArrayObject;
  private readonly shapes: WebGLBuffer;
  private readonly elements: WebGLBuffer;
  private readonly poses: WebGLBuffer;
  private readonly sites: WebGLBuffer;
  private readonly colors: WebGLBuffer;
  private lamps: Fixture[] = [];
  private instances = new Float32Array(0);
  private leds?: ReturnType<typeof diodePlan>;
  private ledOffsets = new Map<string, [number, number, number]>();
  private detail?: number;
  private elementsCount = 0;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    const buffer = () => {
      const b = gl.createBuffer();
      if (!b) throw Error('Unable to allocate stage fixture buffers.');
      return b;
    };
    const vao = () => {
      const a = gl.createVertexArray();
      if (!a) throw Error('Unable to allocate stage fixture arrays.');
      return a;
    };
    const attribute = (location: number, count: number, stride: number, start: number, divisor: number) => {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, count, gl.FLOAT, false, stride * 4, start * 4);
      gl.vertexAttribDivisor(location, divisor);
    };
    const stream = (vbo: WebGLBuffer, stride: number) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      attribute(3, 4, stride, 0, 1);
      attribute(4, 3, stride, 4, 1);
      attribute(5, 3, stride, 7, 1);
    };

    this.lampVAO = vao();
    this.ledVAO = vao();
    this.shapes = buffer();
    this.elements = buffer();
    this.poses = buffer();
    this.sites = buffer();
    this.colors = buffer();
    gl.bindVertexArray(this.lampVAO);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.elements);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.shapes);
    attribute(0, 3, BODY, 0, 0);
    attribute(1, 3, BODY, 3, 0);
    attribute(2, 4, BODY, 6, 0);
    stream(this.poses, INSTANCE);
    attribute(6, 3, INSTANCE, 10, 1);
    gl.bindVertexArray(this.ledVAO);
    stream(this.sites, SITE);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.colors);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 3, gl.UNSIGNED_BYTE, true, 4, 0);
    gl.vertexAttribDivisor(6, 1);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  prepare(fixtures: Fixture[], coords: Map<string, Point[]>, matrixPixels: Map<string, Uint32Array>) {
    const gl = this.gl;
    this.lamps = fixtures.filter(isLamp);
    this.ledOffsets.clear();
    this.instances = new Float32Array(this.lamps.length * INSTANCE);
    this.leds = diodePlan(fixtures, coords, matrixPixels);
    gl.bindVertexArray(this.lampVAO);
    const detail = this.lamps.length <= 96 ? 2 : this.lamps.length <= 512 ? 1 : 0;
    if (this.lamps.length && this.detail !== detail) {
      const { vertices, indices } = hardware(detail);
      this.elementsCount = indices.length;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.shapes);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      this.detail = detail;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.poses);
    gl.bufferData(gl.ARRAY_BUFFER, this.instances.byteLength, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(this.ledVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sites);
    gl.bufferData(gl.ARRAY_BUFFER, this.leds.sites, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.colors);
    gl.bufferData(gl.ARRAY_BUFFER, this.leds.colors.byteLength, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  draw(show: Show, frame: Frame, program: WebGLProgram, black: boolean, liveLamps?: Fixture[]) {
    const { gl, lamps, instances, leds } = this;
    if (!leds) return;
    const activeLamps = liveLamps && liveLamps.length === lamps.length ? liveLamps : lamps;
    const dark = black || !show.master;
    gl.useProgram(program);
    if (activeLamps.length) {
      const { width, height } = show.venue;
      let at = 0;
      for (const f of activeLamps) {
        const aim = frame.aim.get(f.id) ?? f;
        const { right, ray } = axes(f, aim);
        const scale = headScale(f, width, height);
        instances[at++] = f.x;
        instances[at++] = f.y;
        instances[at++] = f.depth;
        instances[at++] = (f.group === 'floor' ? -1 : 1) * scale;
        instances[at++] = right.x;
        instances[at++] = right.y;
        instances[at++] = right.depth;
        instances[at++] = ray.x;
        instances[at++] = ray.y;
        instances[at++] = ray.depth;
        const rgb = dark || !f.enabled ? undefined : frame.rgb.get(f.id);
        const gate = fixtureGate(f, aim);
        // The geometry pass stores square-root encoded lens colour.
        const aperture = (aim.iris ?? 1) * Math.sqrt((gate?.area ?? 1) * (f.accessory?.transmission ?? 1));
        lampRGB(rgb, instances, at, aperture);
        at += 3;
      }
      gl.bindVertexArray(this.lampVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.poses);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, instances);
      gl.drawElementsInstanced(gl.TRIANGLES, this.elementsCount, gl.UNSIGNED_SHORT, 0, activeLamps.length);
    }
    if (leds.pixels.length) {
      const { pixels, batches, colors, sites } = leds;
      let sitesDirty = false;
      const liveById = liveLamps ? new Map(show.fixtures.map((f) => [f.id, f])) : undefined;
      for (const { f, first, count } of batches) {
        const live = liveById?.get(f.id);
        const prev = this.ledOffsets.get(f.id) ?? [f.x, f.y, f.depth];
        if (live && (live.x !== prev[0] || live.y !== prev[1] || live.depth !== prev[2])) {
          const dx = live.x - prev[0], dy = live.y - prev[1], dz = live.depth - prev[2];
          for (let j = first; j < first + count; j++) {
            sites[j * SITE] += dx;
            sites[j * SITE + 1] += dy;
            sites[j * SITE + 2] += dz;
          }
          this.ledOffsets.set(f.id, [live.x, live.y, live.depth]);
          sitesDirty = true;
        }
        const rgb = dark || !f.enabled ? undefined : frame.rgb.get(f.id);
        const end = first + count;
        if (!rgb) {
          colors.fill(0, first * 4, end * 4);
          continue;
        }
        for (let j = first; j < end; j++) {
          const dst = j * 4,
            src = pixels[j];
          colors[dst] = rgb[src];
          colors[dst + 1] = rgb[src + 1];
          colors[dst + 2] = rgb[src + 2];
        }
      }
      gl.bindVertexArray(this.ledVAO);
      if (sitesDirty) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.sites);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, sites);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.colors);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, colors);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, pixels.length);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  destroy() {
    const gl = this.gl;
    gl.deleteVertexArray(this.lampVAO);
    gl.deleteVertexArray(this.ledVAO);
    for (const buffer of [this.shapes, this.elements, this.poses, this.sites, this.colors]) gl.deleteBuffer(buffer);
    this.leds = undefined;
    this.lamps = [];
    this.instances = new Float32Array(0);
  }
}
