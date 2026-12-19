import { activeFit, prismOptics, emptyBasis, splitSlopes, facetBasis } from '../prismPreview';
import { BodyStage } from './bodyStage';
import type { Frame } from '../engine';
import { clamp, cueAt, type Show, type Fixture } from '../model';
import { evaluateKineticSet, hasKineticRig, type KineticEvaluation } from '../kineticRig';
import { WallSurfacesRenderer } from './wallSurfacesGpu';
import type { WallFeedRole } from '../wallSurfaces';
import { hexToRgb } from '../../engine/math';
import { isLamp, axes, lens } from '../heads';
import { beamEnvelope, fixtureGate, writeFramePlanes, extraTransmission } from '../optics';
import { beamTangent, referenceCd, stagePhotometry } from '../photometry';
import { fixtureSeed, sampleStrobe } from '../strobe';
import { isRedRocksSite } from './redRocksTerrain';
import { buildKineticScenery, buildStaticScenery, type StaticScenery } from './scenery';
import { Spectators } from './spectators';
import { FxRenderer } from './fx';
import { hazeRange } from './haze';
import { SheetPlan, Sheets } from './sheets';
import { Emitters, emitVertex, emitFragment, headScale, lampRGB } from './emitters';
import { AdaptiveQuality, resolution, rayBudget, tiers, type Settings } from './quality';
import { cameraFor, type Camera, type Viewpoint } from './camera';
import { attributes, Pass, Target, fullscreen, randomTexture, type Shadows } from './gl';
import venueVS from './venue.vert?raw';
import venueFS from './venue.frag?raw';
import beamVS from './beam.vert?raw';
import beamFS from './beam.frag?raw';
import visibility from './visibility.glsl?raw';
import air from './air.glsl?raw';
import flareVS from './flare.vert?raw';
import flareFS from './flare.frag?raw';
import resolveFS from './resolve.frag?raw';
import postFS from './post.frag?raw';
import finishFS from './finish.frag?raw';

type GL = WebGL2RenderingContext;
const pattern = { open: 0, iris: 1, bars: 2, dots: 3, petals: 4, prism: 5, triangles: 6, squares: 7 };

// Keep measured falloff, additional masks and blade clipping off the common path.
// Only compile and allocate specialized batches if the rig uses them.
class BeamBatch {
  readonly lighting: Pass;
  readonly quads: WebGLVertexArrayObject;
  readonly buffer: WebGLBuffer;
  readonly stride: number;
  data = new Float32Array(0);
  used = 0;
  constructor(
    private readonly gl: GL,
    capacity = 0,
    mode: 'plain' | 'measured' | 'framed' | 'stacked' | 'framedStack' = 'plain',
  ) {
    const measured = mode === 'measured';
    const framed = mode === 'framed' || mode === 'framedStack';
    const stacked = mode === 'stacked' || mode === 'framedStack';
    const flag = (framed ? '#define FRAMING\n' : measured ? '#define PHOTOMETRY\n' : '') +
      (stacked ? '#define STACKED\n' : '');
    this.lighting = new Pass(gl, 'Rays', flag + beamVS, [flag, visibility, air, beamFS].join('\n'));
    const layout = framed ? [4, 4, 4, 4, 4, 4, 4, 4, 4] : [4, 4, 4, 4, 3];
    if (measured) layout.push(3);
    // Each additional wheel needs a tangent and mask number. Slot 4's
    // fourth component is the fraction of flux reaching the lens sprite.
    if (stacked) {
      layout[4] = 4;
      layout.push(4, 4);
    }
    this.stride = layout.reduce((n, k) => n + k, 0);
    this.buffer = gl.createBuffer()!;
    this.quads = attributes(gl, this.buffer, layout, 1);
    gl.bindVertexArray(null);
    if (capacity) this.prepare(capacity);
  }
  prepare(capacity: number) {
    this.data = new Float32Array(this.stride * capacity);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, this.data.byteLength, this.gl.DYNAMIC_DRAW);
  }
  upload() {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.used);
  }
  destroy() {
    this.lighting.destroy();
    this.gl.deleteVertexArray(this.quads);
    this.gl.deleteBuffer(this.buffer);
  }
}

class Surfaces {
  scene: Target;
  cones: Target;
  resolved: Target;
  near: Target;
  far: Target;
  small: Target;
  tiny: Target;
  scale: number;
  constructor(
    gl: GL,
    readonly w: number,
    readonly h: number,
    readonly lw: number,
    readonly lh: number,
    float: boolean,
  ) {
    this.scene = new Target(gl, w, h, 'geometry');
    try {
      this.cones = new Target(gl, lw, lh, float ? 'hdr' : 'rgba');
      this.scale = float ? 1 : 0.34;
    } catch {
      this.cones = new Target(gl, lw, lh, 'rgba');
      this.scale = 0.34;
    }
    this.resolved = new Target(gl, w, h, 'rgba');
    const down = (n: number) => new Target(gl, Math.ceil(w / n), Math.ceil(h / n), 'rgba');
    this.small = down(3);
    this.near = down(3);
    this.tiny = down(11);
    this.far = down(11);
  }
  destroy() {
    for (const t of [this.scene, this.cones, this.resolved, this.near, this.far, this.small, this.tiny])
      t.destroy();
  }
}

// Draw optional scenic video in the geometry pass, before beam occlusion
// and deck reflections. Never copy its texture into fixture output buffers.
export type SurfaceDraw = (gl: GL, camera: Camera, width: number, height: number) => void;

/** Keep the same beam gain and room spill in a paired venue rehearsal. */
export type LightReference = { lamps: number; fixtures: number };

/** Deferred forward light volumes. The show engine is authoritative. The renderer
 * reads the same Frame that leaves the desk and never changes output bytes. */
export class Renderer {
  private quality = new AdaptiveQuality();
  private venue: Pass;
  private audience?: Spectators;
  private fixtures: Pass;
  private beams: BeamBatch[];
  private masked?: BeamBatch;
  private measured?: BeamBatch;
  private stacked?: BeamBatch;
  private framedStack?: BeamBatch;
  private flares: Pass;
  private composite: Pass;
  private post: Pass;
  private finish: Pass;
  private emitters: Emitters;
  private bodies: BodyStage;
  private sheets?: Sheets;
  private fx?: FxRenderer;
  private wallSurfaces?: WallSurfacesRenderer;
  private mesh: WebGLVertexArrayObject;
  private points: WebGLBuffer;
  private triangles: WebGLBuffer;
  private kineticMesh: WebGLVertexArrayObject;
  private kineticPoints: WebGLBuffer;
  private kineticTriangles: WebGLBuffer;
  private noise: WebGLTexture;
  private float: boolean;
  private maxSize: number;
  private count = 0;
  private kineticCount = 0;
  private kineticVertexCap = 0;
  private kineticIndexCap = 0;
  private shadows: Shadows = { casters: new Float32Array(0), oriented: new Float32Array(0) };
  private staticScenery?: StaticScenery;
  private kineticIds = new Set<string>();
  private kineticSetRef?: Show['set'];
  private kineticCuesRef?: Show['cues'];
  private kineticPoseKey = '';
  private lamps: Fixture[] = [];
  private ordinaryIds = new Set<string>();
  private splitters = new Map<string, NonNullable<ReturnType<typeof prismOptics>>>();
  private slopes = new Float64Array(40);
  private facet = emptyBasis();
  private capacity = 0;
  private expanded = 0;
  private surfaces?: Surfaces;
  private sceneryKey = '';
  private scenerySet?: Show['set'];
  private dirty = true;
  private description = 'WebGL 2';
  get details(){return this.description+(this.bodies.count?' · '+this.bodies.count+' modeled fixtures':'');}
  constructor(readonly gl: GL) {
    this.float = !!(
      gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')
    );
    this.maxSize = Math.min(
      4096,
      gl.getParameter(gl.MAX_TEXTURE_SIZE),
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    );
    this.bodies = new BodyStage(gl);
    this.venue = new Pass(gl, 'Venue', venueVS, venueFS);
    this.fixtures = new Pass(gl, 'Emitters', emitVertex, emitFragment);
    this.beams = [new BeamBatch(gl)];
    this.flares = new Pass(gl, 'Lens', flareVS, flareFS);
    this.composite = new Pass(gl, 'Reflection', fullscreen, resolveFS);
    this.post = new Pass(gl, 'Bloom', fullscreen, postFS);
    this.finish = new Pass(gl, 'Resolve', fullscreen, finishFS);
    this.noise = randomTexture(gl);
    this.points = gl.createBuffer()!;
    this.triangles = gl.createBuffer()!;
    this.mesh = attributes(gl, this.points, [3, 3, 3, 1]);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.triangles);
    this.kineticPoints = gl.createBuffer()!;
    this.kineticTriangles = gl.createBuffer()!;
    this.kineticMesh = attributes(gl, this.kineticPoints, [3, 3, 3, 1]);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.kineticTriangles);
    this.emitters = new Emitters(gl);
    gl.bindVertexArray(null);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DITHER);
    gl.clearColor(0, 0, 0, 0);
  }
  prepare(
    fixtures: Fixture[],
    coords: Map<string, { x: number; y: number }[]>,
    matrixPixels: Map<string, Uint32Array>,
  ) {
    this.lamps = fixtures.filter(isLamp);
    this.splitters.clear();
    this.capacity = this.lamps.length;
    this.expanded = 0;
    for (const f of this.lamps) {
      const optics = prismOptics(f);
      if (optics) {
        this.splitters.set(f.id, optics);
        this.capacity += optics.capacity - 1;
      }
    }
    for (const batch of this.beams) batch.prepare(this.capacity);
    const ordinary=this.bodies.prepare(fixtures);
    this.ordinaryIds = new Set(ordinary.map((f) => f.id));
    this.emitters.prepare(ordinary, coords, matrixPixels);
    const strips = new SheetPlan(ordinary, coords);
    if (!strips.rows.length) {
      this.sheets?.destroy();
      this.sheets = undefined;
    } else if (this.sheets) this.sheets.prepare(strips);
    else this.sheets = new Sheets(this.gl, strips);
    this.dirty = true;
    this.quality.reset();
  }
  private syncKineticIds(show: Show) {
    if (this.kineticSetRef === show.set && this.kineticCuesRef === show.cues) return;
    this.kineticIds.clear();
    for (const p of show.set ?? []) if (p.kinetic !== undefined) this.kineticIds.add(p.id);
    for (const c of show.cues) if (c.kinetic) for (const id of Object.keys(c.kinetic)) this.kineticIds.add(id);
    this.kineticSetRef = show.set;
    this.kineticCuesRef = show.cues;
    this.dirty = true;
  }
  private buildStatic(show: Show, bowl: boolean) {
    const gl = this.gl;
    const staticScene = buildStaticScenery(show, bowl, this.kineticIds);
    this.staticScenery = staticScene;
    this.shadows = staticScene.shadows;
    gl.bindVertexArray(this.mesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.points);
    gl.bufferData(gl.ARRAY_BUFFER, staticScene.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.triangles);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, staticScene.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.count = staticScene.indices.length;
    this.kineticPoseKey = '';
    this.dirty = false;
  }
  private buildKinetic(show: Show) {
    if (!this.staticScenery || !this.kineticIds.size) {
      this.kineticCount = 0;
      return;
    }
    const gl = this.gl;
    const { vertices, indices, shadows } = buildKineticScenery(show, this.staticScenery, this.kineticIds);
    this.shadows = shadows;
    gl.bindVertexArray(this.kineticMesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.kineticPoints);
    if (vertices.byteLength > this.kineticVertexCap) {
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
      this.kineticVertexCap = vertices.byteLength;
    } else if (vertices.byteLength > 0) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.kineticTriangles);
    if (indices.byteLength > this.kineticIndexCap) {
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.DYNAMIC_DRAW);
      this.kineticIndexCap = indices.byteLength;
    } else if (indices.byteLength > 0) {
      gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, indices);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.kineticCount = indices.length;
  }
  get lightScale() {
    return this.surfaces?.scale;
  }
  private populate(show: Show, frame: Frame, black: boolean, seconds: number, lamps: number, activeLamps: Fixture[] = this.lamps) {
    this.expanded = 0;
    for (const batch of this.beams) batch.used = 0;
    if (black) return;
    const { width: W, height: H, depth: D } = show.venue;
    const gain = Math.min(1, Math.pow(27 / Math.max(1, lamps), 0.56));
    const diag = Math.hypot(W, H, D);
    for (const f of activeLamps) {
      const b = frame.rgb.get(f.id);
      if (!f.enabled || !b) continue;
      const programmed = frame.aim.get(f.id);
      const aim = programmed ?? f;
      const gate = fixtureGate(f, aim);
      if (gate && !gate.area) continue;
      const aperture=this.bodies.optics.get(f.id);
      const zoom = f.accessory?.angle ?? aim.zoom ?? aperture?.angle ?? lens(f);
      const envelope = beamEnvelope(aim, zoom);
      if (!envelope.iris) continue;
      const peak = f.photometry ? Math.max(b[0],b[1],b[2])/255 : 0;
      const extra = programmed?.extraGobos;
      const fit = peak && !extra?.length ? stagePhotometry(f,aim,zoom,peak,!!gate) : undefined;
      let batch = this.beams[0];
      if (extra?.length && gate) {
        if (!this.framedStack) this.beams.push(this.framedStack = new BeamBatch(this.gl, this.capacity, 'framedStack'));
        batch = this.framedStack;
      } else if (extra?.length) {
        if (!this.stacked) this.beams.push(this.stacked = new BeamBatch(this.gl, this.capacity, 'stacked'));
        batch = this.stacked;
      } else if (gate) {
        if (!this.masked) this.beams.push(this.masked = new BeamBatch(this.gl, this.capacity, 'framed'));
        batch = this.masked;
      } else if (fit) {
        if (!this.measured) this.beams.push(this.measured = new BeamBatch(this.gl, this.capacity, 'measured'));
        batch = this.measured;
      }
      const data = batch.data;
      let j = batch.used;
      if (!lampRGB(b, data, j + 8)) continue;
      // Visual hardware-strobe gating for heads carrying a DMX strobe channel.
      const strobeSpec = aim.strobe ?? f.strobe;
      const hasHwStrobe = !!f.personality?.channels.some((c) => c.role === 'strobe');
      const strobeGate =
        hasHwStrobe && strobeSpec && strobeSpec.mode !== 'open' && strobeSpec.rate > 0
          ? sampleStrobe(strobeSpec, seconds, fixtureSeed(f.id))
          : 1;
      if (strobeGate <= 0) continue;
      const base = aperture ?? axes(f, aim);
      const { ray } = base;
      const a = aim.rotation ?? 0,
        c = Math.cos(a),
        s = Math.sin(a);
      // Reduce the angles to unit vectors before going to float32. This
      // keeps a long-running spin precise, even across discontinuous seeks.
      const c2 = extra?.[0] ? Math.cos(extra[0].rotation) : 0;
      const s2 = extra?.[0] ? Math.sin(extra[0].rotation) : 0;
      const c3 = extra?.[1] ? Math.cos(extra[1].rotation) : 0;
      const s3 = extra?.[1] ? Math.sin(extra[1].rotation) : 0;
      const tangent = fit ? beamTangent(fit) : envelope.tangent;
      const size = headScale(f, W, H);
      const height = Math.min(f.y * H, H - size * (f.group === 'floor' ? 0.387 : 0.275));
      const radius = Math.max(.001,aperture?.radius??.116*size) * envelope.iris;
      const x0=aperture?.origin[0]??f.x*W+ray.x*size*.235;
      const y0=aperture?.origin[1]??height+ray.y*size*.235;
      const z0=aperture?.origin[2]??f.depth*D+ray.depth*size*.235;
      const optics = this.splitters.get(f.id);
      const count = optics ? splitSlopes(this.slopes, optics, programmed ?? {}, seconds, activeFit(f)) : 1;
      this.expanded += count - 1;
      // All images originate at the same lens. Share the linear light
      // budget and recompute each ray's throw and focus independently.
      // Reconstruct hue from the peak-normalized color and apply the fitted
      // intensity just once. Limit the display exposure in the HDR pass.
      // Narrow laser-phosphor beams (<2°, e.g. Ayrton Cobra 0.6°) concentrate candela in haze.
      const pencilBoost = zoom < 2 ? 1 + (2 - zoom) * 0.95 : 1;
      const power = fit ? Math.min(128,fit.candela / referenceCd) / peak**2 : envelope.gain * pencilBoost;
      const flux = power * strobeGate * (f.accessory?.transmission ?? 1) / count;
      const red = data[j+8] ** 2 * flux, green = data[j+9] ** 2 * flux, blue = data[j+10] ** 2 * flux;
      for (let k = 0; k < count; k++) {
        const { ray, right, up } = count === 1 ? base : facetBasis(this.facet, base, this.slopes[2*k], this.slopes[2*k+1]);
        // Keep the last visible fringe, including haze in the pit below the
        // deck. Pixels beyond the bottom of the venue cannot catch a beam.
        const lowerBound = ray.y - tangent * Math.sqrt(Math.max(0, 1 - ray.y * ray.y));
        const groundLimit = lowerBound > 0 ? (H * 1.21 - y0 + radius) / lowerBound : Infinity;
        const distance = Math.min(hazeRange(show.venue, z0, ray.depth, tangent), groundLimit);
        if(distance<=0)continue;
        data[j++] = x0;
        data[j++] = y0;
        data[j++] = z0;
        data[j++] = radius;
        data[j++] = ray.x;
        data[j++] = ray.y;
        data[j++] = ray.depth;
        data[j++] = tangent;
        // Both volumetric and lens-flare passes read this linear flux.
        data[j++] = red;
        data[j++] = green;
        data[j++] = blue;
        data[j++] = distance;
        data[j++] = c * right.x + s * up.x;
        data[j++] = c * right.y + s * up.y;
        data[j++] = c * right.depth + s * up.depth;
        data[j++] = pattern[aim.gobo ?? 'open'];
        const deck = ray.y > 0 ? (H-y0) / ray.y : Infinity;
        const rear = ray.depth > 0 ? (D-z0) / ray.depth : Infinity;
        data[j++] =
          aim.focusDistance === undefined
            ? 0
            : Math.min(1, Math.abs(Math.min(deck, rear, distance) / diag - aim.focusDistance) * 3.2);
        data[j++] = gain * (!fit && f.kind === 'spot' ? 0.84 : 1);
        data[j++] = envelope.frost;
        if (gate || extra?.length) {
          // Use the same diffuse approximation as dense frost for unresolved
          // extra masks on a lens flare. The shaft and pool trace each mask.
          data[j++] = (gate?.area ?? 1) * extraTransmission(programmed);
          if (gate) j = writeFramePlanes(data, j, gate, right, up);
          if (extra?.length) {
            data[j++] = c2 * right.x + s2 * up.x;
            data[j++] = c2 * right.y + s2 * up.y;
            data[j++] = c2 * right.depth + s2 * up.depth;
            data[j++] = pattern[extra[0].gobo];
            data[j++] = c3 * right.x + s3 * up.x;
            data[j++] = c3 * right.y + s3 * up.y;
            data[j++] = c3 * right.depth + s3 * up.depth;
            data[j++] = extra[1] ? pattern[extra[1].gobo] : 0;
          }
        } else if (fit) {
          data[j++] = fit.zoom * Math.PI / 360;
          data[j++] = fit.field * Math.PI / 360;
          data[j++] = fit.exponent;
        }
      }
      batch.used = j;
    }
  }
  private blur(src: Target, out: Target, x: number, y: number, cut: number) {
    out.bind();
    const pass = this.post.use();
    pass.texture('uSource', 0, src.color);
    pass.float('uCut', cut);
    this.gl.uniform2f(pass.u('uStep'), x / out.w, y / out.h);
    this.gl.uniform2f(pass.u('uPair'),
      Math.max(0, 1 - out.w / src.w) / src.w,
      Math.max(0, 1 - out.h / src.h) / src.h);
    pass.draw();
  }
  draw(
    show: Show,
    frame: Frame,
    black: boolean,
    pose: Viewpoint,
    settings: Settings,
    width: number,
    height: number,
    ratio: number,
    haze: boolean,
    now: number,
    surface?: SurfaceDraw,
    reference?: LightReference,
    wallMedia?: TexImageSource,
  ) {
    const gl = this.gl;
    const v = show.venue;
    const tier = this.quality.sample(now, settings.quality);
    const t = tiers[tier];
    const size = resolution(width, height, ratio, tier, this.maxSize);
    const { w, h } = size;
    const { lw, lh, samples } = rayBudget(
      size.lw,
      size.lh,
      tier,
      this.lamps.length + this.expanded + (this.sheets?.plan.rows.length ?? 0),
      settings.quality === 'auto',
    );
    const old = this.surfaces;
    if (!old || w !== old.w || h !== old.h || lw !== old.lw || lh !== old.lh) {
      old?.destroy();
      // Keep a stable presentation surface. Resizing a composited WebGL canvas
      // between frames can leave a transparent layer on WebKit even when the
      // backing buffer is valid. The scene, projection and ray targets still
      // track the current CSS viewport and adapt independently.
      if (!old) {
        const display = resolution(width, height, ratio, 3, this.maxSize);
        gl.canvas.width = display.w;
        gl.canvas.height = display.h;
      }
      this.surfaces = new Surfaces(gl, w, h, lw, lh, this.float);
      this.description = `WebGL 2 · ${t.label} · ${w}×${h} · rays ${lw}×${lh} · ${this.surfaces.scale === 1 ? 'HDR' : 'LDR'}`;
    }
    const targets = this.surfaces!;
    // Drive suspended particles from the same clock as the FX clips, so
    // redrawing a paused look or returning to a mark yields the same air.
    const airTime = frame.fxTime !== undefined && frame.fxTime >= 0
      ? frame.fxTime : ((now || performance.now()) / 1000) % 8192;
    const bowl = v.backdrop === 'rock' && !!pose.house;
    this.syncKineticIds(show);
    const kineticActive = hasKineticRig(show);
    let liveShow = show;
    let kinetic: KineticEvaluation | undefined;
    let activeLamps = this.lamps;
    if (kineticActive) {
      const idx = cueAt(show.cues, airTime);
      const curr = show.cues[idx];
      const prev = idx > 0 ? show.cues[idx - 1] : undefined;
      // Physical chain hoists never teleport on 0s lighting snap cues: enforce realistic >= 3.2s S-curve glide
      const hoistDuration = Math.max(curr?.fade ?? 0, 3.2);
      const mix = curr ? clamp((airTime - curr.time) / hoistDuration) : 1;
      kinetic = evaluateKineticSet(show, airTime, curr, prev, mix);
      for (const id of kinetic.deltas.keys()) {
        if (!this.kineticIds.has(id)) {
          this.kineticIds.add(id);
          this.dirty = true;
        }
      }
      liveShow = { ...show, set: kinetic.set, fixtures: kinetic.fixtures };
      activeLamps = kinetic.fixtures === show.fixtures ? this.lamps : kinetic.fixtures.filter(isLamp);
    }
    const key = [v.width, v.height, v.depth, v.backdrop, show.scenic, bowl, bowl && isRedRocksSite(show)].join('/');
    if (this.dirty || this.sceneryKey !== key || this.scenerySet !== show.set) {
      this.buildStatic(show, bowl);
      this.sceneryKey = key;
      this.scenerySet = show.set;
    }
    if (kineticActive && kinetic) {
      let poseKey = `${key}|${kinetic.deltas.size}`;
      for (const [id, d] of kinetic.deltas) {
        poseKey += `|${id}:${d.liftY},${d.slideX},${d.slideZ},${d.pitch},${d.roll},${d.yaw}`;
      }
      if (poseKey !== this.kineticPoseKey) {
        this.buildKinetic(liveShow);
        this.kineticPoseKey = poseKey;
      }
    } else if (this.kineticCount || this.kineticPoseKey) {
      this.kineticCount = 0;
      this.kineticPoseKey = '';
      if (this.staticScenery) this.shadows = this.staticScenery.shadows;
    }
    const c = cameraFor(v, pose, w, h);
    this.bodies.update(liveShow,frame,black);
    this.populate(liveShow, frame, black, airTime, reference?.lamps ?? activeLamps.length, activeLamps);
    let r = 0,
      g = 0,
      b = 0;
    // Approximate indirect spill from each half of the stage on the
    // audience. Reuse the ambient reduction, without sampling the GPU.
    let lr = 0,
      lg = 0,
      lb = 0,
      rr = 0,
      rg = 0,
      rb = 0;
    if (!black)
      for (const f of show.fixtures) {
        if (!f.enabled) continue;
        const rgb = frame.rgb.get(f.id);
        if (!rgb) continue;
        // A single bright chase cell crossing the middle of a bar should
        // not flash the entire room. Sample a bounded set across the strip.
        const cells = rgb.length / 3;
        const samples = Math.min(9, cells);
        if (!samples) continue;
        let red = 0,
          green = 0,
          blue = 0;
        for (let i = 0; i < samples; i++) {
          const at = 3 * Math.floor(((i + 0.5) * cells) / samples);
          red += rgb[at];
          green += rgb[at + 1];
          blue += rgb[at + 2];
        }
        red /= samples;
        green /= samples;
        blue /= samples;
        // Light reflected back into the room follows the open gate area.
        if (isLamp(f)) {
          const projected = frame.aim.get(f.id);
          const aim = projected ?? f;
          const throughput = clamp(aim.iris ?? 1) ** 2 * (fixtureGate(f, aim)?.area ?? 1)
            * (f.accessory?.transmission ?? 1) * extraTransmission(projected);
          red *= throughput;
          green *= throughput;
          blue *= throughput;
        }
        r += red;
        g += green;
        b += blue;
        const left = (1 - f.x) ** 2,
          right = f.x ** 2;
        lr += left * red ** 2;
        lg += left * green ** 2;
        lb += left * blue ** 2;
        rr += right * red ** 2;
        rg += right * green ** 2;
        rb += right * blue ** 2;
      }
    const denom = Math.max(1, reference?.fixtures ?? show.fixtures.length) * 255;
    const gb = targets.scene;
    gb.bind();
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const world = this.venue.use();
    world.camera(c, v, w, h);
    world.texture('uNoise', 6, this.noise);
    gl.bindVertexArray(this.mesh);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);
    if (this.kineticCount) {
      gl.bindVertexArray(this.kineticMesh);
      gl.drawElements(gl.TRIANGLES, this.kineticCount, gl.UNSIGNED_INT, 0);
    }
    if (bowl && pose.house?.crowd && pose.house.crowd !== 'empty') {
      this.audience ??= new Spectators(gl);
      this.audience.render(c,v,w,h,this.noise,pose.house.crowd === 'standing');
    }
    this.bodies.draw(c,liveShow,w,h);
    this.fixtures.use().camera(c, v, w, h);
    const emitterLamps = kineticActive ? activeLamps.filter((f) => this.ordinaryIds.has(f.id)) : undefined;
    this.emitters.draw(liveShow, frame, this.fixtures.program, black, emitterLamps);
    const hasSurfaces = !black && !!liveShow.wallSurfaces?.length;
    let wallColors: [number[], number[], number[]] = [[0.18, 0.45, 1], [0.65, 0.25, 1], [1, 0.42, 0.72]];
    let wallEnergy = 0.6;
    let wallRoleMix: Partial<Record<WallFeedRole, number>> | undefined;
    if (hasSurfaces) {
      const cueIdx = cueAt(liveShow.cues, airTime);
      const activeCue = liveShow.cues[cueIdx];
      const prevCue = cueIdx > 0 ? liveShow.cues[cueIdx - 1] : undefined;
      if (activeCue?.wallMix || prevCue?.wallMix) {
        const fadeMix = activeCue && activeCue.fade > 0 ? clamp((airTime - activeCue.time) / activeCue.fade) : 1;
        const roles: WallFeedRole[] = ['program', 'imag', 'fascia', 'accent', 'ambient'];
        wallRoleMix = {};
        for (const role of roles) {
          const toVal = activeCue?.wallMix?.[role] ?? 1;
          const fromVal = prevCue?.wallMix?.[role] ?? 1;
          wallRoleMix[role] = prevCue ? fromVal + (toVal - fromVal) * fadeMix : toVal;
        }
      }
      const picked: string[] = [];
      if (activeCue) {
        for (const layer of activeCue.layers) {
          if (!layer.enabled || layer.level <= 0) continue;
          for (const hex of layer.colors) {
            const [cr, cg, cb] = hexToRgb(hex);
            if (cr + cg + cb < 0.08) continue;
            const norm = hex.toLowerCase();
            if (!picked.includes(norm)) picked.push(norm);
            if (picked.length === 3) break;
          }
          if (picked.length === 3) break;
        }
      }
      const fallback = ['#267aff', '#a55aff', '#ff4fca'];
      const layerColors: [string, string, string] = [
        picked[0] ?? fallback[0],
        picked[1] ?? picked[0] ?? fallback[1],
        picked[2] ?? picked[1] ?? picked[0] ?? fallback[2],
      ];
      wallColors = layerColors.map((hex) => hexToRgb(hex).map((ch) => ch * ch)) as [number[], number[], number[]];
      const avgFixture = (r + g + b) / (3 * denom);
      wallEnergy = avgFixture < 0.002 ? 0.04 : clamp(avgFixture * 2.6 + 0.34, 0.34, 1);
      (this.wallSurfaces ??= new WallSurfacesRenderer(gl)).prepare(liveShow, kinetic, show.set);
      this.wallSurfaces.uploadMedia(wallMedia);
      this.wallSurfaces.drawOpaque(liveShow, c, w, h, airTime, wallColors, wallEnergy, wallRoleMix);
    }
    if (!black && surface) surface(gl, c, w, h);
    gl.disable(gl.DEPTH_TEST);
    targets.cones.bind();
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (const batch of this.beams) {
      if (!batch.used) continue;
      batch.upload();
      const lamps = batch.used / batch.stride;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      const lights = batch.lighting.use();
      lights.camera(c, v, w, h);
      lights.texture('uDepth', 0, gb.textures[2]);
      lights.texture('uGeometry', 1, gb.textures[1]);
      lights.texture('uSurface', 2, gb.color);
      lights.texture('uNoise', 6, this.noise);
      lights.float('uLightScale', targets.scale);
      lights.float('uTime', airTime);
      lights.float('uHaze', haze ? settings.haze : 0);
      lights.shadows(this.shadows);
      lights.int('uSamples', samples);
      gl.bindVertexArray(batch.quads);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lamps);
      if (settings.bloom > 0) {
        const flare = this.flares.use();
        flare.camera(c, v, w, h);
        flare.texture('uDepth', 0, gb.textures[2]);
        flare.float('uStrength', settings.bloom * targets.scale);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lamps);
      }
      gl.disable(gl.BLEND);
    }
    if (this.sheets && !black) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      this.sheets.draw(
        v,
        frame,
        c,
        gb,
        this.noise,
        haze ? settings.haze : 0,
        targets.scale,
        this.shadows,
        airTime,
      );
      gl.disable(gl.BLEND);
    }
    const fx =
      !black && show.master > 0 && show.effects?.length && frame.fxTime !== undefined
        ? (this.fx ??= new FxRenderer(gl))
        : undefined;
    const ambient = [r / denom, g / denom, b / denom] as const;
    const mist = haze ? settings.haze : 0;
    if (fx) {
      fx.prepare(show, frame.fxTime, black);
      fx.draw(false, show, c, gb, this.noise, tier, targets.scale, mist, ambient, this.shadows);
    }
    targets.resolved.bind();
    const resolve = this.composite.use();
    resolve.camera(c, v, w, h);
    resolve.texture('uBase', 0, gb.color);
    resolve.texture('uGeometry', 1, gb.textures[1]);
    resolve.texture('uDepth', 2, gb.textures[2]);
    resolve.texture('uLight', 3, targets.cones.color);
    resolve.texture('uNoise', 6, this.noise);
    resolve.int('uBlack', black ? 1 : 0);
    resolve.int('uRock', v.backdrop === 'rock' ? 1 : 0);
    resolve.int('uSteps', t.steps);
    resolve.float('uExposure', settings.exposure);
    resolve.float('uRoom', settings.room);
    resolve.float('uLightScale', targets.scale);
    resolve.float('uReflection', settings.reflection);
    const baseTwilight =
      v.twilight ?? (v.sky === 'golden' ? 1 : v.sky === 'sunset' ? 0.68 : v.sky === 'dusk' ? 0.35 : 0);
    let twilight = baseTwilight;
    if (liveShow.cues.length) {
      const idx = cueAt(liveShow.cues, airTime);
      const curr = liveShow.cues[idx];
      const prev = idx > 0 ? liveShow.cues[idx - 1] : undefined;
      const toTw = curr?.twilight ?? baseTwilight;
      const fromTw = prev?.twilight ?? baseTwilight;
      const fadeMix = curr && curr.fade > 0 ? clamp((airTime - curr.time) / curr.fade) : 1;
      twilight = prev ? fromTw + (toTw - fromTw) * fadeMix : toTw;
    }
    resolve.float('uTwilight', twilight);
    gl.uniform3f(resolve.u('uAmbient'), ...ambient);
    const spill = 3 / (255 * denom);
    gl.uniform3f(resolve.u('uSpillLeft'), lr * spill, lg * spill, lb * spill);
    gl.uniform3f(resolve.u('uSpillRight'), rr * spill, rg * spill, rb * spill);
    resolve.draw();
    if (hasSurfaces) {
      this.wallSurfaces!.drawTransparent(liveShow, c, w, h, airTime, wallColors, wallEnergy, settings.exposure, gb.textures[2], wallRoleMix);
      gl.disable(gl.DEPTH_TEST);
    }
    fx?.draw(true, show, c, gb, this.noise, tier, 0.5 * 2 ** (settings.exposure * 0.5), mist, ambient, this.shadows);
    if (settings.bloom && !black) {
      this.blur(targets.resolved, targets.small, 1, 0, 0.057);
      this.blur(targets.small, targets.near, 0, 0.76, 0);
      this.blur(targets.near, targets.tiny, 1, 0, 0);
      this.blur(targets.tiny, targets.far, 0, 1.23, 0);
    }
    const dw = gl.canvas.width,
      dh = gl.canvas.height;
    const scaleOutput = dw !== w || dh !== h;
    if (scaleOutput) {
      // Lighting has finished reading the geometry. Reuse the color texture for
      // the tone-mapped frame, keeping postprocessing at scene resolution.
      gl.bindFramebuffer(gl.FRAMEBUFFER, gb.fbo);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    } else gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    const pass = this.finish.use();
    pass.texture('uImage', 0, targets.resolved.color);
    pass.texture('uNearGlow', 1, targets.near.color);
    pass.texture('uFarGlow', 2, targets.far.color);
    pass.float('uBloom', black ? 0 : settings.bloom);
    gl.uniform2f(pass.u('uResolution'), w, h);
    pass.draw();
    if (scaleOutput) {
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, dw, dh, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    }
  }
  destroy() {
    const gl = this.gl;
    this.bodies.destroy();
    this.emitters.destroy();
    this.audience?.destroy();
    this.fx?.destroy();
    this.wallSurfaces?.destroy();
    this.sheets?.destroy();
    this.surfaces?.destroy();
    for (const batch of this.beams) batch.destroy();
    for (const p of [this.venue, this.fixtures, this.flares, this.composite, this.post, this.finish])
      p.destroy();
    gl.deleteTexture(this.noise);
    gl.deleteVertexArray(this.mesh);
    gl.deleteBuffer(this.points);
    gl.deleteBuffer(this.triangles);
    gl.deleteVertexArray(this.kineticMesh);
    gl.deleteBuffer(this.kineticPoints);
    gl.deleteBuffer(this.kineticTriangles);
  }
}
