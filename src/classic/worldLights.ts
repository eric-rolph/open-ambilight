import * as T from 'three';
import type { RGB } from '../types';
import { ledPoints, lightDirection, pathPoints, profiles, type Node3D, type Scene, type Vec } from './model';
import { V, overDeck } from './worldGeometry';
import type { Audience } from './worldAudience';
import { Sheets } from './worldSheets';
import type { RockWash } from './worldRock';

export type AimMap = ReadonlyMap<string, { pan: number; tilt: number; zoom?: number }>;
export interface StringRun {
  node: Node3D;
  first: number;
  points: Vec[];
  beam: number;
  sheet?: number;
}
const maxPreview = 48000;
const up = V(0, 1, 0),
  zAxis = V(0, 0, 1),
  black: RGB = [0, 0, 0];
const emitterVertex = `
attribute vec3 tone;
attribute float diameter;
attribute float shape;
attribute float spacing;
varying vec3 vColor;
varying float vShape;
varying float vHalo;
uniform float focal;
uniform float halo;
void main(){
  vShape=shape;
  vColor=tone;
  vec4 view=modelViewMatrix*vec4(position,1.);
  gl_Position=projectionMatrix*view;
  float size=diameter*focal/max(.018,-view.z);
  float core=clamp(size,shape>1.5?1.45:2.97,65.);
  gl_PointSize=halo>0.?clamp(core*6.9,16.,112.):core;
  // Dense strips share one glow across the visible span of a pixel.
  // Otherwise neighboring additive halos quickly erase their actual hue.
  vHalo=shape<.5?clamp(5.7*spacing*focal/max(.018,-view.z)/gl_PointSize,.012,1.):1.;
  if(halo>0. && shape>1.5) gl_PointSize=1.;
}`;
const emitterFragment = `
varying vec3 vColor;
varying float vShape;
varying float vHalo;
uniform float halo;
void main(){
  vec2 p=gl_PointCoord*2.-1.;
  float d=length(p);
  float level=max(vColor.r,max(vColor.g,vColor.b));
  if(halo>0.){
    if(d>1.||level<.006||vShape>1.5) discard;
    float alpha=exp(-d*d*6.5)*.18+exp(-d*d*19.)*.28;
    gl_FragColor=vec4(vColor,alpha*vHalo);
  }else{
    if(vShape>1.5){
      gl_FragColor=vec4(.018+vColor*1.1,1.);
    }else{
      if(d>1.)discard;
      vec3 c=vColor*(1.3-.34*d*d)+level*.52*max(0.,1.-d*1.46);
      c+=vec3(.063,.073,.087)*(1.-level);
      gl_FragColor=vec4(c,1.-smoothstep(.79,1.,d));
    }
  }
}`;

const poolVertex = `
attribute float breakup;
varying float pattern;
varying vec3 tint;
varying vec2 q;
void main(){
  vec4 p=instanceMatrix*vec4(position,1.);
  pattern=breakup;
  gl_Position=projectionMatrix*viewMatrix*p;
  q=uv;
  if(pattern>.5){
    float angle=1.67*float(gl_InstanceID);
    vec2 turn=vec2(cos(angle),sin(angle));
    q=.5+mat2(turn,vec2(-turn.y,turn.x))*(uv-.5);
  }
  tint=instanceColor;
}`;

// The first column carries the end radius, the second the optical axis
// times throw. Project a soft, tapered cross-section perpendicular to the
// line of sight. This remains continuous when the eye enters the beam.
const beamVertex = `
uniform float clock;
attribute float breakup;
varying float pattern;
varying vec3 tint;
varying vec2 q;
varying float density;
void main(){
  vec3 axis=instanceMatrix[1].xyz;
  float len=max(.0001,length(axis));
  vec3 dir=axis/len;
  vec3 start=instanceMatrix[3].xyz-axis*.5;
  vec3 eye=cameraPosition-start;
  float endRadius=length(instanceMatrix[0].xyz);
  float k=endRadius/len;
  float cosView=dot(dir,normalize(eye));
  float t=uv.y;
  vec3 right=cross(dir,eye);
  right*=inversesqrt(max(dot(right,right),.000001));
  float width=mix(min(.085,endRadius),endRadius,t);
  vec3 p=start+axis*t+right*width*position.x;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  q=vec2(position.x,t);
  pattern=breakup;
  // Continuous ribbons of low-density atmospheric haze in world space.
  vec2 wind=vec2(.27,.16)*clock;
  vec2 field=vec2(dot(p,vec3(.36,1.81,.17)),dot(p,vec3(-.23,.73,.63)));
  vec2 waves=sin(field+wind)*cos(field.yx*1.37-wind);
  float cloud=1.+dot(waves,vec2(.125,.094));
  float forward=smoothstep(.46,1.,cosView);
  float angular=clamp(.115/(k+.064),.33,1.43);
  density=cloud*angular*(.91+forward*forward*.48);
  // Close to the eye, dissolve into the lens flare rather than allowing
  // hundreds of large projected quads to overexpose a view.
  density*=1.-smoothstep(.55,.97,t*len/max(.1,length(eye)));
  tint=instanceColor;
}`;
const beamFragment = `
varying vec3 tint;
varying vec2 q;
varying float density;
varying float pattern;
uniform float amount;
void main(){
  float profile=max(0.,1.-q.x*q.x);
  float column=profile*(.43+.57*profile*profile);
  if(pattern>.5) column*=.76+.24*sin(q.x*36.+1.4*sin(q.x*21.));
  float falloff=(1.-q.y)*(.98-.46*q.y);
  gl_FragColor=vec4(tint,column*falloff*density*amount);
}`;
const flareVertex = `
varying vec2 q;
varying vec3 tint;
varying float strength;
void main(){
  vec3 axis=instanceMatrix[1].xyz;
  float len=max(.0001,length(axis));
  vec3 dir=axis/len;
  vec3 start=instanceMatrix[3].xyz-axis*.5;
  vec3 toEye=cameraPosition-start;
  float radius=length(instanceMatrix[0].xyz)/len;
  float facing=dot(dir,normalize(toEye));
  float angle=length(cross(dir,normalize(toEye)));
  float onAxis=1.-smoothstep(radius*.38+.012,radius*1.08+.057,angle);
  strength=(.065*smoothstep(.52,.98,facing)+.94*onAxis)*step(.1,facing)*step(.0002,len);
  vec4 v=viewMatrix*vec4(start,1.);
  float size=clamp(-v.z*.054,1.08,4.3);
  v.xy+=position.xy*size*(.37+.69*strength);
  gl_Position=projectionMatrix*v;
  tint=instanceColor;
  q=position.xy;
}`;
const flareFragment = `
varying vec2 q;
varying vec3 tint;
varying float strength;
void main(){
  float r=dot(q,q);
  float soft=.17*exp(-4.6*r)+.77*exp(-37.*r);
  float glint=exp(-690.*q.y*q.y-4.*q.x*q.x);
  gl_FragColor=vec4(tint+vec3(.11)*glint, strength*(soft+.33*glint));
}`;
const poolFragment = `
varying vec3 tint;
varying vec2 q;
varying float pattern;
uniform float amount;
void main(){
  float r=length(2.*q-1.);
  if(r>1.)discard;
  float k=exp(-5.*r*r)*.61+.16*(1.-smoothstep(.56,.82,r));
  if(pattern>.5){
    vec2 p=q*2.-1.;
    float leaves=sin(p.x*14.+sin(p.y*11.)*1.9)+sin(p.y*16.+sin(p.x*8.)*1.3)
      +.73*sin(19.*p.x+17.*p.y);
    float feather=clamp(.16+.26*fwidth(leaves),.19,.86);
    k=(.07+.9*smoothstep(-feather,feather,leaves))*(1.-smoothstep(.57,.89,r));
  }
  gl_FragColor=vec4(tint,k*amount);
}`;

// Rough deck reflection. Reflect the lens through the deck, then intersect
// the sightline to that virtual source with the real plane. These elongated
// highlights shift with the viewer rather than following a fixed texture.
const specularVertex = `
uniform vec3 deck;
uniform vec4 edges;
varying vec3 tint;
varying vec2 q;
varying vec2 local;
void main(){
  vec3 axis=instanceMatrix[1].xyz;
  float len=max(.0001,length(axis));
  vec3 source=instanceMatrix[3].xyz-axis*.5;
  float h=max(.0,source.y-deck.y);
  float above=max(.01,cameraPosition.y-deck.y);
  vec2 point=mix(source.xz,cameraPosition.xz,h/(above+h));
  vec2 v=cameraPosition.xz-point;
  vec2 along=v*inversesqrt(max(.0001,dot(v,v)));
  vec2 side=vec2(along.y,-along.x);
  vec2 surface=point+position.y*along*min(3.8,1.04+.85*h)+position.x*side*min(.94,.14+.109*h);
  vec2 d=surface-deck.xz;
  local=vec2(dot(d,edges.zw),dot(d,vec2(-edges.w,edges.z)));
  float aim=dot(axis/len,normalize(vec3(point.x,deck.y,point.y)-source));
  float k=(.09+.37*max(.0,aim))*step(.0002,len)*step(.005,h)*step(.01,above);
  tint=instanceColor*k;
  q=position.xy;
  gl_Position=projectionMatrix*viewMatrix*vec4(surface.x,deck.y,surface.y,1.);
}`;
const specularFragment = `
uniform vec4 edges;
varying vec3 tint;
varying vec2 q;
varying vec2 local;
void main(){
  if(any(greaterThan(abs(local),edges.xy)))discard;
  float textureLine=fract(sin(dot(floor(local*vec2(18.,86.)),vec2(3.83,7.35)))*764.47);
  float streak=exp(-dot(q,q)*4.8)*(.62+textureLine*.53);
  gl_FragColor=vec4(tint,streak);
}`;

const blank = new T.Matrix4().makeScale(0, 0, 0);
function instances(geometry: T.BufferGeometry, material: T.Material, count: number) {
  const mesh = new T.InstancedMesh(geometry, material, Math.max(count, 1));
  mesh.count = count;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  return mesh;
}

class Beams {
  private body: T.InstancedMesh;
  private base: T.InstancedMesh;
  private lens: T.InstancedMesh;
  private haze: T.InstancedMesh;
  private spot: T.InstancedMesh;
  private flare: T.InstancedMesh;
  private plane = { value: V() };
  private edges = { value: new T.Vector4() };
  private clock = { value: 0 };
  private stage: boolean;
  private breakup: T.InstancedBufferAttribute;
  private mat = new T.Matrix4();
  private dir = V();
  private pos = V();
  private size = V();
  private orientation = new T.Quaternion();
  private tint = new T.Color();
  private deck?: Node3D;
  private range: number;
  private walls: Node3D[];
  constructor(group: T.Group, count: number, model: Scene) {
    this.stage = model.mode === 'stage';
    this.range = Math.max(model.width, model.height, model.depth);
    this.deck = model.nodes.find((n) => n.enabled && n.kind === 'stage');
    this.walls =
      model.mode === 'home'
        ? model.nodes.filter((n) => n.enabled && (n.kind === 'house' || n.kind === 'block')).slice(0, 32)
        : [];
    this.body = instances(
      new T.CylinderGeometry(0.77, 1, 1, 12),
      new T.MeshPhongMaterial({ color: 0x2d3445, specular: 0x747781 }),
      count,
    );
    this.base = instances(new T.BoxGeometry(1, 1, 1), new T.MeshLambertMaterial({ color: 0x202739 }), count);
    this.lens = instances(new T.CylinderGeometry(0.85, 0.91, 1, 16), new T.MeshBasicMaterial(), count);
    const shader = (fragmentShader: string) =>
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        forceSinglePass: true,
        blending: T.AdditiveBlending,
        uniforms: {
          clock: this.clock,
          amount: {
            value:
              fragmentShader === beamFragment
                ? Math.min(0.77, 3.32 / Math.sqrt(count)) * Math.min(1, Math.pow(90 / count, 0.22))
                : Math.min(1, 3.65 / Math.sqrt(count)),
          },
        },
        vertexShader:
          fragmentShader === beamFragment
            ? beamVertex
            : fragmentShader === flareFragment
              ? flareVertex
              : poolVertex,
        fragmentShader,
      });
    this.haze = instances(new T.PlaneGeometry(2, 1, 2, 12), shader(beamFragment), count);
    this.flare = instances(new T.PlaneGeometry(2, 2), shader(flareFragment), count);
    this.flare.instanceMatrix = this.haze.instanceMatrix;
    this.haze.instanceColor = new T.InstancedBufferAttribute(new Float32Array(count * 3), 3).setUsage(
      T.DynamicDrawUsage,
    );
    this.flare.instanceColor = this.haze.instanceColor;
    this.flare.renderOrder = 3;
    if (this.deck) {
      const reflections = instances(
        new T.PlaneGeometry(2, 2),
        new T.ShaderMaterial({
          uniforms: { deck: this.plane, edges: this.edges },
          vertexShader: specularVertex,
          fragmentShader: specularFragment,
          transparent: true,
          depthWrite: false,
          side: T.DoubleSide,
          forceSinglePass: true,
          blending: T.AdditiveBlending,
        }),
        count,
      );
      reflections.instanceMatrix = this.haze.instanceMatrix;
      reflections.instanceColor = this.haze.instanceColor;
      reflections.renderOrder = 1;
      group.add(reflections);
    }
    this.spot = instances(new T.PlaneGeometry(2, 2), shader(poolFragment), count);
    this.breakup = new T.InstancedBufferAttribute(new Float32Array(count), 1);
    this.spot.geometry.setAttribute('breakup', this.breakup);
    this.haze.geometry.setAttribute('breakup', this.breakup);
    this.haze.renderOrder = 2;
    this.spot.renderOrder = 1;
    group.add(this.base, this.body, this.lens, this.spot, this.haze, this.flare);
  }

  apply(
    n: Node3D,
    i: number,
    rgb: RGB,
    gain: number,
    aim?: { pan: number; tilt: number; zoom?: number },
    audience?: Audience,
    stone?: RockWash,
  ) {
    const { body, base, lens, haze, spot, dir, pos, size, mat, orientation, tint } = this;
    const l = n.light!,
      r = profiles[l.profile].size * 0.5;
    dir.copy(lightDirection(n, aim?.pan, aim?.tilt));
    const mask = l.breakup ? 1 : 0;
    if (mask !== this.breakup.getX(i)) {
      this.breakup.setX(i, mask);
      this.breakup.needsUpdate = true;
    }
    const zoom = aim?.zoom ?? l.zoom;
    orientation.setFromUnitVectors(up, dir);
    base.setMatrixAt(
      i,
      mat
        .makeScale(2.56 * r, 0.63 * r, 1.98 * r)
        .setPosition(n.x, n.y + (l.group === 'floor' ? -1 : 1) * r * 1.44, n.z),
    );
    body.setMatrixAt(i, mat.compose(pos.copy(n), orientation, size.set(r, 2.62 * r, r)));
    pos.addScaledVector(dir, 1.32 * r);
    lens.setMatrixAt(i, mat.compose(pos, orientation, size.set(r, 0.17 * r, r)));
    tint.setRGB(rgb[0], rgb[1], rgb[2], T.SRGBColorSpace).multiplyScalar(gain);
    lens.setColorAt(i, tint);
    if (gain < 0.002 || rgb[0] + rgb[1] + rgb[2] < 0.006) {
      spot.setMatrixAt(i, blank);
      haze.setMatrixAt(i, blank);
      spot.setColorAt(i, tint);
      haze.setColorAt(i, tint);
      return;
    }
    let length = Math.min(this.range * 0.92, Math.max(18, this.range * 0.58));
    if (this.stage) {
      const yaw = ((this.deck?.yaw ?? 0) * Math.PI) / 180;
      const house = dir.x * Math.sin(yaw) + dir.z * Math.cos(yaw);
      const spreadWeight = Math.min(1, 11 / Math.max(1, zoom));
      length *= 1 + Math.max(0, house) * (0.35 + 0.57 * spreadWeight);
    }
    let normal: T.Vector3 | undefined;
    if (dir.y < -0.01) {
      const { deck } = this;
      let surface = 0;
      if (deck) {
        const y = deck.y + deck.height * 0.5,
          d = (y - pos.y) / dir.y;
        if (d > 0 && overDeck(deck, pos.x + dir.x * d, pos.z + dir.z * d)) surface = y + 0.016;
      }
      const d = (surface - pos.y) / dir.y;
      if (d < length && d > 0) {
        length = d;
        normal = up;
      }
    }
    for (const wall of this.walls) {
      const a = (wall.yaw * Math.PI) / 180,
        x = Math.sin(a),
        z = Math.cos(a);
      const denom = x * dir.x + z * dir.z;
      if (denom >= -0.001) continue;
      const d = (wall.depth * 0.5 + (wall.x - pos.x) * x + (wall.z - pos.z) * z + 0.046) / denom;
      if (d <= 0 || d >= length) continue;
      const lateral = (pos.x + d * dir.x - wall.x) * z - (pos.z + d * dir.z - wall.z) * x;
      if (Math.abs(lateral) < wall.width * 0.5 && Math.abs(pos.y + d * dir.y - wall.y) < wall.height * 0.5) {
        length = d;
        normal = V(x, 0, z);
      }
    }
    const radius = Math.min(
      this.range * 0.63,
      Math.max(r, length * Math.tan(Math.min(1.15, (zoom * Math.PI) / 360))),
    );
    tint.setRGB(rgb[0], rgb[1], rgb[2]).multiplyScalar(gain);
    audience?.illuminate(pos, dir, length, radius / length, tint);
    if (l.group === 'floor') stone?.illuminate(pos, dir, length, radius / length, tint);
    pos.addScaledVector(dir, length * 0.5);
    haze.setMatrixAt(i, mat.compose(pos, orientation, size.set(radius, length, radius)));
    haze.setColorAt(i, tint);
    spot.setColorAt(i, tint);
    if (!normal) {
      spot.setMatrixAt(i, blank);
      return;
    }
    pos.addScaledVector(dir, length * 0.5).addScaledVector(normal, 0.021);
    const grazing = Math.min(2.15, 1 / Math.max(0.33, Math.abs(dir.dot(normal))));
    if (normal === up)
      orientation.setFromEuler(this.poolTurn.set(-Math.PI * 0.5, Math.atan2(dir.x, dir.z), 0, 'YXZ'));
    else orientation.setFromUnitVectors(zAxis, normal);
    spot.setMatrixAt(i, mat.compose(pos, orientation, size.set(radius * 1.28, radius * 1.28 * grazing, 1)));
  }
  private poolTurn = new T.Euler();
  refresh(seconds: number) {
    this.clock.value = seconds;
    if (this.deck) {
      const deck = this.deck,
        a = (deck.yaw * Math.PI) / 180;
      this.plane.value.copy(deck).y += deck.height * 0.5 + 0.015;
      this.edges.value.set(deck.width * 0.5, deck.depth * 0.5, Math.cos(a), -Math.sin(a));
    }
    for (const mesh of [this.body, this.base, this.lens, this.haze, this.spot]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}

export class Luminaires {
  readonly group = new T.Group();
  readonly runs: StringRun[] = [];
  private tone: T.BufferAttribute;
  private position: T.BufferAttribute;
  private uniform = { value: 500 };
  private beams?: Beams;
  private sheets?: Sheets;

  constructor(model: Scene) {
    const lights = model.nodes.filter((n) => n.light && n.enabled);
    const total = lights.reduce((sum, n) => sum + n.light!.ledCount, 0);
    const share = Math.min(1, (maxPreview - lights.length) / Math.max(1, total - lights.length));
    const positions: number[] = [],
      sizes: number[] = [],
      shapes: number[] = [],
      spacing: number[] = [],
      wires: number[] = [];
    let heads = 0;
    for (const node of lights) {
      const light = node.light!,
        spec = profiles[light.profile],
        beam = spec.beam;
      const count = 1 + Math.floor((light.ledCount - 1) * share);
      const sheet = beam && spec.kind === 'strip' && count > 1;
      const head = beam && !sheet;
      const points = head ? [{ x: node.x, y: node.y, z: node.z }] : ledPoints(node, count);
      const first = sizes.length;
      this.runs.push({ node, first, points, beam: head ? heads++ : -1, sheet: sheet ? 0 : undefined });
      if (head) {
        positions.push(node.x, node.y, node.z);
        sizes.push(spec.size * 0.74);
        shapes.push(1);
        spacing.push(0);
        continue;
      }
      const tile = spec.kind === 'matrix';
      const size = tile
        ? Math.max(spec.size, Math.sqrt((node.width * node.height) / count) * 0.94)
        : spec.size;
      for (let i = 0; i < points.length; i++) {
        const p = points[i],
          q = points[i - 1] ?? points[1];
        spacing.push(!tile && q ? Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) : 1);
        positions.push(p.x, p.y, p.z);
        sizes.push(size);
        shapes.push(tile ? 2 : 0);
      }
      if (tile || sheet) continue;
      if (spec.kind === 'pathway') {
        for (const p of points) wires.push(p.x, p.y, p.z, p.x, 0, p.z);
      } else {
        const route = pathPoints(node);
        for (let i = 1; i < route.length; i++) {
          const a = route[i - 1],
            b = route[i];
          wires.push(a.x, a.y, a.z, b.x, b.y, b.z);
        }
      }
    }
    if (wires.length) {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(wires, 3));
      this.group.add(new T.LineSegments(g, new T.LineBasicMaterial({ color: 0x24252c })));
    }
    const g = new T.BufferGeometry();
    this.tone = new T.BufferAttribute(new Float32Array(positions.length), 3).setUsage(T.DynamicDrawUsage);
    this.position = new T.Float32BufferAttribute(positions, 3);
    if (heads) this.position.setUsage(T.DynamicDrawUsage);
    g.setAttribute('position', this.position);
    g.setAttribute('tone', this.tone);
    g.setAttribute('diameter', new T.Float32BufferAttribute(sizes, 1));
    g.setAttribute('shape', new T.Float32BufferAttribute(shapes, 1));
    g.setAttribute('spacing', new T.Float32BufferAttribute(spacing, 1));
    if (positions.length)
      for (const halo of [0, 1]) {
        const mat = new T.ShaderMaterial({
          vertexShader: emitterVertex,
          fragmentShader: emitterFragment,
          uniforms: { focal: this.uniform, halo: { value: halo } },
          transparent: true,
          depthWrite: false,
          blending: halo ? T.AdditiveBlending : T.NormalBlending,
        });
        const points = new T.Points(g, mat);
        points.renderOrder = halo ? 5 : 4;
        this.group.add(points);
      }
    if (heads) this.beams = new Beams(this.group, heads, model);
    if (this.runs.some((run) => run.sheet !== undefined))
      this.sheets = new Sheets(this.group, model, this.runs);
  }

  update(
    colors: Map<string, RGB[]>,
    brightness: number,
    focal: number,
    aims?: AimMap,
    seconds = 0,
    audience?: Audience,
    stone?: RockWash,
  ) {
    this.uniform.value = focal;
    for (const run of this.runs) {
      const { node, points, first, beam } = run;
      const rgb = colors.get(node.id);
      const gain = node.enabled ? brightness : 0;
      if (beam >= 0) {
        const aim = aims?.get(node.id),
          c = rgb?.[0] ?? black;
        this.beams!.apply(node, beam, c, gain, aim, audience, stone);
        const ray = lightDirection(node, aim?.pan, aim?.tilt);
        const distance = 0.77 * profiles[node.light!.profile].size;
        this.position.setXYZ(
          first,
          node.x + ray.x * distance,
          node.y + ray.y * distance,
          node.z + ray.z * distance,
        );
        this.tone.setXYZ(first, gain * c[0], gain * c[1], gain * c[2]);
        continue;
      }
      const step = ((rgb?.length ?? 1) - 1) / Math.max(1, points.length - 1);
      for (let j = 0; j < points.length; j++) {
        const c = rgb?.[Math.round(j * step)] ?? black;
        this.tone.setXYZ(first + j, gain * c[0], gain * c[1], gain * c[2]);
      }
      if (run.sheet !== undefined) this.sheets!.apply(run, this.tone, aims, audience);
    }
    this.tone.needsUpdate = true;
    if (this.beams) this.position.needsUpdate = true;
    this.beams?.refresh(seconds);
    this.sheets?.finish(seconds);
  }
}
