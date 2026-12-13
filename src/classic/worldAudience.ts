import * as T from 'three';
import type { Node3D } from './model';
import { Parts, V } from './worldGeometry';

// Lightweight tiered seating for presentation views only. Local +Z runs from
// the lip of the main deck into the house. A seat's index stays constant as
// beams cross the rows, so only one RGB attribute needs uploading each frame.
function silhouette() {
  const v: number[] = [],
    indices: number[] = [],
    bend: number[] = [];
  function loft(rings: number[][], arm = 0) {
    const first = v.length / 3;
    const segments = arm ? 4 : 6;
    for (let i = 0; i < rings.length; i++) {
      const [x, y, z, w, d] = rings[i];
      for (let j = 0; j < segments; j++) {
        const theta = (j * 2 * Math.PI) / segments;
        v.push(x + w * Math.sin(theta), y, z + d * Math.cos(theta));
        bend.push(arm);
        if (!i) continue;
        const a = first + (i - 1) * segments + j,
          b = first + (i - 1) * segments + ((j + 1) % segments);
        indices.push(a, b, a + segments, b, b + segments, a + segments);
      }
    }
  }
  // Continuous shoulder, neck and crown contours catch a narrow backlight.
  loft([
    [0, 0, 0, 0.188, 0.111],
    [0, 1.05, 0.02, 0.194, 0.135],
    [0, 1.34, 0, 0.246, 0.135],
    [0, 1.405, 0, 0.217, 0.114],
    [0, 1.47, -0.011, 0.065, 0.083],
    [0, 1.505, -0.023, 0.074, 0.093],
    [0, 1.56, -0.038, 0.105, 0.117],
    [0, 1.68, -0.024, 0.117, 0.125],
    [0, 1.751, -0.022, 0.081, 0.087],
    [0, 1.782, -0.018, 0, 0],
  ]);
  for (const hand of [-1, 1])
    loft(
      [
        [0.212 * hand, 1.28, 0.008, 0.058, 0.073],
        [0.249 * hand, 1.385, 0.012, 0.069, 0.075],
        [0.337 * hand, 1.606, -0.042, 0.045, 0.047],
        [0.26 * hand, 1.825, -0.147, 0.037, 0.036],
        [0.276 * hand, 1.897, -0.16, 0.047, 0.033],
        [0.278 * hand, 1.944, -0.16, 0, 0],
      ],
      hand,
    );
  const phone = v.length / 3;
  v.push(0.243, 1.86, -0.135, 0.313, 1.86, -0.135, 0.313, 1.994, -0.135, 0.243, 1.994, -0.135);
  bend.push(2, 2, 2, 2);
  indices.push(phone, phone + 1, phone + 2, phone, phone + 2, phone + 3);
  const g = new T.BufferGeometry();
  g.setIndex(indices);
  g.setAttribute('position', new T.Float32BufferAttribute(v, 3));
  g.setAttribute('arm', new T.Float32BufferAttribute(bend, 1));
  g.computeVertexNormals();
  return g;
}

const spectatorVertex = `
attribute float arm;
uniform vec3 localEye;
uniform float apron;
varying vec3 tint;
void main(){
  vec3 body = position;
  vec3 at = instanceMatrix[3].xyz;
  // Deterministic variation, without requiring individual animated skeletons.
  float seed = fract(dot(at.xz,vec2(13.25,7.78)));
  bool raised = arm>0. ? seed>.897 : seed<.067 || seed>.982;
  vec3 n = normal;
  if(arm!=0. && !raised){
    body.y = 2.705 - body.y;
    body.x *= .91;
    n.y *= -1.;
  }
  vec3 p = (instanceMatrix * vec4(body,1.)).xyz;
  // Sink the first rows into a pit just enough to clear the apron and
  // its footlights. Move each entire figure to preserve the silhouette.
  float sight=apron+at.z*(localEye.y-apron)/max(.1,localEye.z)-.34*seed;
  p.y-=max(0.,at.y+instanceMatrix[1].y*2.-sight);
  float back = clamp(1.-abs(dot(n,normalize(localEye-p))),0.,1.);
  float rim = clamp(.1 + .95*n.y - .55*n.z + .8*back*back,0.,1.);
  tint = vec3(.015,.023,.047)*(.72+seed*.58)+
      (vec3(.048,.058,.086)+instanceColor)*rim*smoothstep(.42,1.85,body.y);
  if(arm==2.){
    if(seed<.954 || localEye.z-at.z<8.)p=at;
    tint=vec3(.39,.62,.78)+.42*instanceColor;
  }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
}`;

export class Audience {
  readonly group = new T.Group();
  readonly width: number;
  readonly depth: number;
  readonly slope: number;
  readonly gap: number;
  private readonly columns: number;
  private readonly rows: number;
  private readonly pitch: number;
  private readonly rise: number;
  private readonly spectators: T.InstancedMesh;
  private readonly field: Float32Array;
  private readonly falloff: number;
  private readonly inverse = new T.Matrix4();
  private readonly clip = new T.Matrix4();
  private readonly bounds = new T.Box3();
  private readonly frustum = new T.Frustum();
  private visibleRows = 0;
  private readonly eye = { value: V() };
  private readonly apron = { value: 0 };
  private readonly origin = V();
  private readonly direction = V();

  constructor(deck: Node3D, canyon: boolean) {
    this.width = deck.width;
    this.depth = deck.depth;
    this.gap = Math.min(5.7, Math.max(2.62, this.width * 0.124));
    this.slope = canyon ? 0.228 : 0.108;
    this.rows = Math.min(25, Math.max(9, Math.round(this.width * 0.76)));
    this.columns = Math.min(86, Math.max(16, Math.round(this.width * 1.95)));
    this.pitch = (this.width * 1.14) / this.columns;
    this.rise = Math.max(0.92, (this.width * 0.71) / this.rows);
    this.falloff = 1 / this.pitch;
    const crowd = new T.InstancedMesh(
      silhouette(),
      new T.ShaderMaterial({
        uniforms: { localEye: this.eye, apron: this.apron },
        vertexShader: spectatorVertex,
        fragmentShader: `varying vec3 tint;void main(){gl_FragColor=vec4(tint,1.);}`,
        side: T.DoubleSide,
      }),
      this.rows * this.columns,
    );
    const steps = new Parts(),
      lamps = new Parts();
    this.field = new Float32Array(crowd.count * 3);
    crowd.instanceColor = new T.InstancedBufferAttribute(this.field, 3).setUsage(T.DynamicDrawUsage);
    const transform = new T.Object3D();
    let seed = 47173;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let row = 0; row < this.rows; row++) {
      const z = this.gap + row * this.rise,
        y = 0.025 + row * this.rise * this.slope;
      steps.box(0, y * 0.5, z, this.width * 1.19, y, this.rise, 0x121624);
      for (const sign of [-1, 1]) {
        const rail = sign * this.width * 0.389;
        steps.box(rail, y + 0.009, z, 0.81, 0.016, this.rise, 0x252838);
        lamps.box(rail, y + 0.025, z - this.rise * 0.44, 0.38, 0.02, 0.045, 0xa26239);
      }
      for (let col = 0; col < this.columns; col++) {
        const x =
          (col - 0.5 * (this.columns - 1) + 0.22 * (row % 2) - 0.11 + (rnd() - 0.5) * 0.18) * this.pitch;
        const empty = Math.abs(Math.abs(x) - this.width * 0.389) < 0.54 || rnd() < 0.07;
        const body = empty ? 0 : 0.84 + 0.218 * rnd();
        transform.position.set(x, y, z + 0.33 * (rnd() - 0.5));
        transform.rotation.y = (rnd() - 0.5) * 0.59 + (0.35 * x) / this.width;
        transform.scale.set(body * (1.06 + 0.22 * rnd()), body, body);
        transform.updateMatrix();
        crowd.setMatrixAt(row * this.columns + col, transform.matrix);
      }
    }
    crowd.frustumCulled = false;
    this.spectators = crowd;
    this.group.add(steps.mesh()!, lamps.mesh(true)!, crowd);
    this.place(deck);
  }

  place(deck: Node3D) {
    this.apron.value = deck.y + deck.height * 0.5 - 0.17;
    this.group.position.copy(deck).setY(0);
    this.group.rotation.y = (deck.yaw * Math.PI) / 180;
    this.group.translateZ(deck.depth * 0.5);
    this.group.updateMatrix();
    this.inverse.copy(this.group.matrix).invert();
  }

  begin(camera: T.PerspectiveCamera, visible: boolean) {
    const e = this.eye.value.copy(camera.position).applyMatrix4(this.inverse);
    this.group.visible =
      visible &&
      e.z > this.gap + 1.8 &&
      Math.abs(e.x) < e.z * 1.08 &&
      e.y > 1.37 + (e.z - this.gap) * this.slope &&
      e.y < e.z * 0.92;
    if (!this.group.visible) return;
    // Rows are stored from stage to rear. Trim the off-screen tail of the
    // instance buffer, especially in the elevated design camera.
    this.clip
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(this.group.matrix);
    this.frustum.setFromProjectionMatrix(this.clip);
    this.visibleRows = this.rows;
    while (this.visibleRows > 0) {
      const distance = (this.visibleRows - 1) * this.rise;
      const y = this.slope * distance,
        z = this.gap + distance;
      this.bounds.min.set(-this.width * 0.6, y, z - 0.56);
      this.bounds.max.set(this.width * 0.6, y + 2.2, z + 0.56);
      if (this.frustum.intersectsBox(this.bounds)) break;
      this.visibleRows--;
    }
    this.spectators.count = this.visibleRows * this.columns;
    this.field.fill(0);
  }

  // Project a cone footprint across rows at shoulder height. Only the small
  // contiguous range of seats under each cross-section is touched.
  illuminate(source: T.Vector3, ray: T.Vector3, length: number, spread: number, tint: T.Color) {
    if (!this.group.visible) return;
    const p = this.origin.copy(source).applyMatrix4(this.inverse);
    const d = this.direction.copy(ray).transformDirection(this.inverse);
    if (d.z < 0.08) return;
    const maxZ = p.z + length * d.z;
    const scale = 0.73 * Math.max(0.12, Math.min(1, 0.136 / spread));
    for (let row = 0; row < this.visibleRows; row++) {
      const z = this.gap + row * this.rise;
      if (z > maxZ) break;
      const t = (z - p.z) / d.z;
      if (t <= 0) continue;
      const dy = 1.52 + row * this.rise * this.slope - p.y - t * d.y;
      const radius = 0.38 + t * spread;
      if (Math.abs(dy) > radius) continue;
      const centered = (p.x + d.x * t) * this.falloff + 0.5 * (this.columns - 1);
      const wide = Math.min(radius / Math.max(0.55, d.z), this.width) * this.falloff;
      const first = Math.max(0, Math.ceil(centered - wide)),
        last = Math.min(this.columns - 1, Math.floor(centered + wide));
      for (let i = first; i <= last; i++) {
        const edge = 1 - (dy / radius) ** 2 - ((i - centered) / wide) ** 2;
        if (edge <= 0) continue;
        const k = edge * edge * scale * (1 - (0.72 * t) / length);
        const id = (row * this.columns + i) * 3;
        this.field[id] += k * tint.r;
        this.field[id + 1] += k * tint.g;
        this.field[id + 2] += k * tint.b;
      }
    }
  }
  finish() {
    if (!this.group.visible) return;
    for (let i = 0; i < this.field.length; i += 3) {
      const peak = Math.max(this.field[i], this.field[i + 1], this.field[i + 2]);
      const gain = 0.87 / (1 + peak * 1.73);
      this.field[i] *= gain;
      this.field[i + 1] *= gain;
      this.field[i + 2] *= gain;
    }
    this.spectators.instanceColor!.needsUpdate = true;
  }
}
