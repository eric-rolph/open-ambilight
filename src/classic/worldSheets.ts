import * as T from 'three';
import { lightDirection, type Node3D, type Scene } from './model';
import { V, Parts, overDeck } from './worldGeometry';
import type { Audience } from './worldAudience';
import type { StringRun, AimMap } from './worldLights';

// One continuous, vertex-coloured surface for each bank. Adjacent cells share
// boundaries, retaining individual pixel chases without drawing hundreds of
// overlapping cones for a single strip.
const vertex = `
attribute vec3 tone;
attribute vec3 atEnd;
varying vec3 tint;
varying vec3 p;
varying vec2 q;
void main(){
  tint=tone;
  q=uv;
  float throwLimit=.91*distance(cameraPosition,position)/max(.01,distance(atEnd,position));
  p=mix(position,atEnd,q.y*min(1.,throwLimit));
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
const fragment = `
varying vec3 tint;
varying vec3 p;
varying vec2 q;
uniform float clock;
uniform float intensity;
void main(){
  float edge=smoothstep(.0,.081,min(q.x,1.-q.x));
  float haze=1.+.103*sin(dot(p,vec3(.85,.42,.29))-.31*clock);
  float strength=(1.-q.y)*(1.-q.y*.46)*edge*intensity*haze;
  gl_FragColor=vec4(tint,strength);
}`;

const footprintVertex = `
attribute vec3 tone;
attribute vec3 contact;
varying vec2 q;
varying vec3 tint;
void main(){
  q=uv;
  tint=tone;
  gl_Position=projectionMatrix*viewMatrix*vec4(contact,1.);
}`;
const footprintFragment = `
varying vec2 q;
varying vec3 tint;
uniform float intensity;
void main(){
  float lateral=smoothstep(.0,.085,min(q.x,1.-q.x));
  float core=exp(-18.*(q.y-.5)*(q.y-.5));
  gl_FragColor=vec4(tint,core*lateral*intensity);
}`;

export class Sheets {
  private readonly target: T.BufferAttribute;
  private readonly contact: T.BufferAttribute;
  private readonly colors: T.BufferAttribute;
  private readonly clock = { value: 0 };
  private readonly dir = V();
  private readonly color = new T.Color();
  private readonly start = V();
  private readonly ray = V();
  private readonly tangent = V();
  private readonly depth: number;
  private readonly deck?: Node3D;
  constructor(group: T.Group, scene: Scene, runs: StringRun[]) {
    this.deck = scene.nodes.find((n) => n.enabled && n.kind === 'stage');
    this.depth = Math.max(10, 0.81 * Math.max(scene.width, scene.depth, scene.height));
    const points: number[] = [],
      indices: number[] = [],
      uv: number[] = [];
    const metal = new Parts();
    let count = 0;
    for (const run of runs) {
      if (run.sheet === undefined) continue;
      count++;
      const list = run.points;
      run.sheet = points.length / 3;
      for (let j = 0; j < list.length; j++) {
        const p = list[j];
        const k = points.length / 3;
        points.push(p.x, p.y, p.z, p.x, p.y, p.z);
        const phase = j / (list.length - 1);
        uv.push(phase, 0, phase, 1);
        if (j) indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
      }
      const route = run.node.points.length ? run.node.points : [list[0], list[list.length - 1]];
      const yaw = (run.node.yaw * Math.PI) / 180;
      const dx = 0.055 * Math.sin(yaw),
        dz = 0.055 * Math.cos(yaw);
      for (let j = 1; j < route.length && j <= 512; j++) {
        const a = route[j - 1],
          b = route[j];
        metal.tube(V(a.x - dx, a.y, a.z - dz), V(b.x - dx, b.y, b.z - dz), 0.048, 0x252a34);
      }
    }
    const rail = metal.mesh();
    if (rail) group.add(rail);
    const g = new T.BufferGeometry();
    g.setIndex(indices);
    g.setAttribute('position', new T.Float32BufferAttribute(points, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    this.target = new T.BufferAttribute(new Float32Array(points.length), 3).setUsage(T.DynamicDrawUsage);
    this.contact = new T.BufferAttribute(new Float32Array(points.length), 3).setUsage(T.DynamicDrawUsage);
    this.colors = new T.BufferAttribute(new Float32Array(points.length), 3).setUsage(T.DynamicDrawUsage);
    g.setAttribute('atEnd', this.target);
    g.setAttribute('contact', this.contact);
    g.setAttribute('tone', this.colors);
    const sheet = new T.Mesh(
      g,
      new T.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: fragment,
        uniforms: { clock: this.clock, intensity: { value: Math.min(0.57, 1.62 / Math.sqrt(count)) } },
        side: T.DoubleSide,
        transparent: true,
        depthWrite: false,
        forceSinglePass: true,
        blending: T.AdditiveBlending,
      }),
    );
    sheet.frustumCulled = false;
    sheet.renderOrder = 2;
    const footprints = new T.Mesh(
      g,
      new T.ShaderMaterial({
        vertexShader: footprintVertex,
        fragmentShader: footprintFragment,
        uniforms: { intensity: { value: Math.min(0.89, 3.8 / Math.sqrt(count)) } },
        side: T.DoubleSide,
        transparent: true,
        depthWrite: false,
        forceSinglePass: true,
        blending: T.AdditiveBlending,
      }),
    );
    footprints.frustumCulled = false;
    footprints.renderOrder = 1;
    group.add(sheet, footprints);
  }

  apply(run: StringRun, tones: T.BufferAttribute, aims?: AimMap, audience?: Audience) {
    const { node, points, first } = run;
    const aim = aims?.get(node.id);
    const d = this.dir.copy(lightDirection(node, aim?.pan, aim?.tilt));
    const spread = Math.tan(Math.min(1.08, ((aim?.zoom ?? node.light!.zoom) * Math.PI) / 360));
    const across = this.tangent
      .copy(points[points.length - 1])
      .sub(points[0])
      .normalize();
    const step = Math.max(1, Math.floor(points.length / 6));
    const deck = this.deck;
    for (let i = 0; i < points.length; i++) {
      const a = points[i],
        v = run.sheet! + i * 2;
      const c = this.color.setRGB(tones.getX(first + i), tones.getY(first + i), tones.getZ(first + i));
      const energy = Math.min(1, 0.113 / Math.max(0.001, spread));
      this.colors.setXYZ(v, c.r * energy, c.g * energy, c.b * energy);
      this.colors.setXYZ(v + 1, c.r * energy, c.g * energy, c.b * energy);
      let len = this.depth;
      if (d.y < -0.001) {
        len = Math.min(len, Math.max(0.05, -a.y / d.y));
        if (deck) {
          const t = (deck.y + deck.height * 0.5 - a.y) / d.y;
          if (t > 0 && t < len && overDeck(deck, a.x + t * d.x, a.z + t * d.z)) len = t;
        }
      }
      const width = len * spread * ((2 * i) / (points.length - 1) - 1);
      const x = a.x + d.x * len + across.x * width,
        y = a.y + d.y * len,
        z = a.z + d.z * len + across.z * width;
      this.target.setXYZ(v + 1, x, y + across.y * width, z);
      // A line-source footprint is wider along the row of cells than
      // across it. Collapse both vertices when no solid surface is hit.
      const radial = len < this.depth ? Math.min(2.15, 0.18 + len * spread * 0.32) : 0;
      const dx = across.z * radial,
        dz = -across.x * radial;
      this.contact.setXYZ(v, x + dx, y + 0.026, z + dz);
      this.contact.setXYZ(v + 1, x - dx, y + 0.026, z - dz);
      if (audience?.group.visible && i % step === 0) {
        const offset = width / len;
        this.start.copy(a);
        const ray = this.ray.copy(d).addScaledVector(across, offset).normalize();
        audience.illuminate(this.start, ray, len, Math.max(0.025, spread * 0.28), c.multiplyScalar(0.56));
      }
    }
  }

  finish(seconds: number) {
    this.clock.value = seconds;
    this.target.needsUpdate = true;
    this.contact.needsUpdate = true;
    this.colors.needsUpdate = true;
  }
}
