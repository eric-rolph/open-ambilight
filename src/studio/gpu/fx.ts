import { cueAt, type Show } from '../model';
import {
  projectionFor, projectionCenter, projectionLimits, resolveCueProjection,
  type CueProjection, type ProjectionDesign, type Projector,
} from '../projection';
import { fxLevel, fxSourcePosition, laserControls, laserPreviewLimit, type EffectClip } from '../fx';
import type { Camera } from './camera';
import { attributes, Pass, type Shadows, type Target } from './gl';
import volumeVertex from './fxVolume.vert?raw';
import volumeFragment from './fxVolume.frag?raw';
import detailVertex from './fxDetail.vert?raw';
import detailFragment from './fxDetail.frag?raw';
import air from './air.glsl?raw';
import bounds from './fxBounds.glsl?raw';
import visibility from './visibility.glsl?raw';

// One record per source. All trajectory, turbulence and projection work runs
// on the GPU. There is no simulation history to reset on seek or loop.
export const fxStride = 16;
const kind = {
  fog: 0,
  haze: 1,
  flame: 2,
  jet: 3,
  laser: 4,
  spark: 5,
  firework: 6,
  confetti: 7,
  snow: 8,
  bubbles: 9,
};
const pattern = {
  fan: 0,
  cone: 1,
  sheet: 2,
  wave: 3,
  burst: 4,
  tunnel: 5,
  braid: 6,
  liquid: 7,
  curtain: 9,
  matrix: 10,
  vortex: 11,
  prismFan: 12,
};
const phrasing = { flow: 0, fold: 1, chase: 2, trade: 3 };
const maxQuads = 384;
const limits = [8, 48, laserPreviewLimit, 64];
const offsets = limits.map((_, i) => limits.slice(0, i).reduce((sum, n) => sum + n, 0));
const budget = [4096, 6144, 12288, 18432];
const lane = (k: number) => (k < 2 ? 0 : k < 4 ? 1 : k === 4 ? 2 : 3);

function sameMounts(snapshot: Projector[], current?: Projector[]) {
  if (snapshot.length !== current?.length) return false;
  for (let i = 0; i < snapshot.length; i++) {
    const p = snapshot[i], q = current[i];
    if (p.x !== q.x || p.y !== q.y || p.z !== q.z || p.phase !== q.phase || p.name !== q.name) return false;
  }
  return true;
}

export class FxPlan {
  readonly art = new Float32Array(projectionLimits.points * 2);
  artLength = 0;
  readonly phrases = new Float32Array(limits[2] * 2);
  readonly scans = new Float32Array(limits[2] * 4);
  readonly extras = new Float32Array(limits[2] * 2); // divergence (BeamBrush), chopRate (Hz)
  readonly data = new Float32Array((offsets[3] + limits[3]) * fxStride);
  readonly counts = new Uint16Array(4);
  private readonly demand = new Uint32Array(4);
  private readonly seen = new Uint32Array(4);
  first(group: number) {
    return offsets[group] * fxStride;
  }
  rate(group: number, tier: number) {
    if (group < 2) return 1;
    if (group === 2) return 49; // 24 curved sectors, 24 individual rays and the aperture
    return Math.min(maxQuads, Math.floor(budget[tier] / Math.max(1, this.counts[3])));
  }
  private cached?: {
    override: CueProjection;
    base?: ProjectionDesign;
    count?: number;
    mounts?: Projector[];
    design?: ProjectionDesign;
  };
  private activeProjection(base: ProjectionDesign | undefined, override: CueProjection | undefined) {
    if (!override) return base;
    const prev = this.cached;
    const o = prev?.override, b = prev?.base;
    // Copy scalar settings only on changes. Inherited art, paths and routing
    // remain live through shared arrays, including in-place point edits.
    if (prev && o &&
      o.enabled === override.enabled && o.formation === override.formation && o.motif === override.motif &&
      o.count === override.count && o.depth === override.depth && o.radius === override.radius && o.beats === override.beats &&
      prev.count === base?.projectors.length && b?.projectors === base?.projectors && b?.zones === base?.zones &&
      b?.clipIds === base?.clipIds && b?.art === base?.art && b?.closed === base?.closed && b?.path === base?.path &&
      b?.depth === base?.depth && b?.radius === base?.radius && b?.beats === base?.beats &&
      (!prev.mounts || sameMounts(prev.mounts, base?.projectors))
    ) return prev.design;
    // Count-only resizes derive new coordinates from existing mounts. Track
    // those few inputs separately so dragging a mount updates the extra rows.
    const resize = base && !override.formation && override.count !== undefined && override.count !== base.projectors.length;
    const design = resolveCueProjection(base, override);
    this.cached = {
      override: { ...override }, base: base && { ...base }, count: base?.projectors.length,
      mounts: resize ? base.projectors.map((p) => ({ ...p })) : undefined, design,
    };
    return design;
  }
  populate(show: Show, time: number | undefined, black: boolean) {
    const { effects, venue, master } = show;
    this.counts.fill(0);
    this.artLength = 0;
    if (black || !(master > 0) || !effects?.length || time === undefined || !Number.isFinite(time)) return 0;
    // No design means ordinary pattern rows. Explicit cue OFF instead mutes
    // the entire simulated laser lane, even clips outside the custom design.
    const override = show.cues[cueAt(show.cues, time)]?.projection;
    const lasersOff = override?.enabled === false;
    const effectiveProjection = lasersOff ? undefined : this.activeProjection(show.projection, override);
    this.demand.fill(0);
    this.seen.fill(0);
    for (const f of effects) {
      if (lasersOff && f.kind === 'laser') continue;
      if (fxLevel(f, time) > 0) this.demand[lane(kind[f.kind])] += projectionFor(effectiveProjection, f)?.projectors.length ?? f.count;
    }
    let total = 0;
    for (const f of effects) {
      if (lasersOff && f.kind === 'laser') continue;
      const gain = master * fxLevel(f, time);
      if (!(gain > 0)) continue;
      const k = kind[f.kind],
        group = lane(k);
      // Thin overloaded families proportionally across the whole plot. In
      // particular, don't lose all the sources on one side of a wide row.
      const demand = this.demand[group];
      const design = projectionFor(effectiveProjection, f);
      const sources = design?.projectors.length ?? f.count;
      const end = Math.round((this.seen[group] += sources) * Math.min(1, limits[group] / demand));
      const count = end - this.counts[group];
      if (!count) continue;
      if (design && !this.artLength) {
        this.artLength = design.art.length;
        design.art.forEach((p, idx) => {
          this.art[idx * 2] = (p.x * 2 - 1) * design.radius * venue.width;
          this.art[idx * 2 + 1] = (p.y * 2 - 1) * design.radius * venue.height;
        });
      }
      const rgb = Number.parseInt(f.color.slice(1), 16);
      const r = ((rgb >> 16) / 255) ** 2;
      const g = (((rgb >> 8) & 255) / 255) ** 2;
      const b = ((rgb & 255) / 255) ** 2;
      const t = time - f.start;
      // Fog banks overlap heavily. Limit optical density at close spacings
      // while retaining the same source positions and timeline envelope.
      const overlap = group === 0 ? count * (0.25 + f.spread * 0.52) : 1;
      // A projector bank shares one rhythmic sweep. Each projector keeps
      // its own seed for fine detail. Other families use clip age and length.
      const phase = group === 2 ? sourceSeed(f, 0) : t;
      const mounts = group === 2 ? sources : count;
      // fxDetail uses this count both for brightness compensation above five
      // and for fan pitch from three mounts. Preserve the latter even if only
      // one or two survive thinning, without dimming the remaining sources.
      const opticalCount = !design && f.pattern === 'fan' && sources >= 3 ? Math.max(count, 3) : count;
      let j = this.first(group) + this.counts[group] * fxStride;
      for (let i = 0; i < count; i++) {
        // Subsample the actual bank used in review. Redistributing fewer
        // lights across its span would introduce new mounts and new angles.
        const index = count === mounts ? i : count === 1
          ? Math.floor(mounts / 2) : Math.round(i * (mounts - 1) / (count - 1));
        const row = mounts > 1 ? (2 * index) / (mounts - 1) - 1 : 0;
        const projector = design?.projectors[index];
        if (group === 2) {
          const base = (this.counts[group] + i) * 4;
          this.phrases[base / 2] = phrasing[f.phrasing ?? 'flow'];
          this.phrases[base / 2 + 1] = f.speed ? (t * show.bpm / 60) % 16 : 0;
          this.extras[base / 2] = f.divergence ?? 0;
          this.extras[base / 2 + 1] = f.chopRate ?? 0;
          this.scans[base] = f.rays ?? laserControls.rays;
          this.scans[base + 1] = f.opening ?? laserControls.opening;
          this.scans[base + 2] = f.incline ?? laserControls.incline;
          this.scans[base + 3] = f.spectrum ?? laserControls.spectrum;
          if (design && projector) {
            const center = projectionCenter(design, projector, t * show.bpm * f.speed / 60);
            this.scans[base] = center.x * venue.width;
            this.scans[base + 1] = center.y * venue.height;
            this.scans[base + 2] = design.depth * venue.depth;
          }
        }
        const pos = fxSourcePosition(f, index, mounts);
        const d = this.data;
        d[j++] = (projector?.x ?? pos.x) * venue.width;
        d[j++] = (projector?.y ?? pos.y) * venue.height;
        d[j++] = (projector?.z ?? pos.depth) * venue.depth;
        d[j++] = k;
        d[j++] = r;
        d[j++] = g;
        d[j++] = b;
        d[j++] = gain / Math.max(1, overlap);
        d[j++] = t * f.speed;
        d[j++] = f.spread;
        d[j++] = f.volume;
        d[j++] = sourceSeed(f, index);
        d[j++] = design ? 8 : pattern[f.pattern];
        d[j++] = design ? design.art.length : row;
        d[j++] = design ? Number(design.closed) : phase;
        d[j++] = group === 2 ? opticalCount : f.duration;
      }
      total += count;
      this.counts[group] = end;
    }
    return total;
  }
}

// Mix each source index into a stable phase without relying on frame time.
function sourceSeed(f: EffectClip, index: number) {
  let n = Math.imul(0x45d9f3b, f.seed ^ Math.imul(index + 1, 0x9e3779b9));
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) & 65535) / 65536;
}

type GL = WebGL2RenderingContext;
export class FxRenderer {
  readonly plan = new FxPlan();
  private time = 0;
  private readonly volume: Pass;
  private readonly detail: Pass;
  private readonly instances: WebGLBuffer;
  private readonly indices: WebGLBuffer;
  private readonly vaos: WebGLVertexArrayObject[] = [];

  constructor(private gl: GL) {
    this.volume = new Pass(gl, 'Stage atmosphere', bounds + '\n' + volumeVertex, air + '\n' + volumeFragment);
    this.detail = new Pass(gl, 'Stage particles', '#define LASER_MAX ' + limits[2] + '\n#define ART_MAX ' + projectionLimits.points + '\n' + detailVertex, [
      '#define MIST_MAX ' + limits[0], air, bounds, visibility, detailFragment,
    ].join('\n'));
    this.indices = gl.createBuffer()!;
    this.instances = gl.createBuffer()!;
    const triangles = new Uint16Array(maxQuads * 6);
    for (let i = 0; i < maxQuads; i++) {
      const j = i * 4;
      triangles.set([j, j + 1, j + 2, j + 2, j + 1, j + 3], i * 6);
    }
    for (const start of offsets) {
      const vao = attributes(gl, this.instances, [4, 4, 4, 4], 1);
      for (let i = 0; i < 4; i++)
        gl.vertexAttribPointer(i, 4, gl.FLOAT, false, fxStride * 4, start * fxStride * 4 + i * 16);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indices);
      this.vaos.push(vao);
    }
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW);
    gl.bufferData(gl.ARRAY_BUFFER, this.plan.data.byteLength, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
  }

  prepare(show: Show, time: number | undefined, black: boolean) {
    if (!this.plan.populate(show, time, black)) return;
    this.time = time ?? 0;
    const { gl, plan } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    for (let i = 0; i < 4; i++) {
      const n = plan.counts[i];
      if (n) gl.bufferSubData(gl.ARRAY_BUFFER, plan.first(i) * 4, plan.data, plan.first(i), n * fxStride);
    }
  }

  // Dense material contributes scene-linear light and soft extinction before
  // the reflection pass. Thin ribbons and individual flakes retain full scene
  // resolution in the square-root encoded target immediately before bloom.
  draw(
    fine: boolean,
    show: Show,
    camera: Camera,
    geometry: Target,
    noise: WebGLTexture,
    tier: number,
    scale: number,
    haze: number,
    ambient: readonly number[],
    shadows: Shadows,
  ) {
    const { gl, plan } = this;
    const start = fine ? 2 : 0;
    if (!plan.counts[start] && !plan.counts[start + 1]) return;
    const pass = (fine ? this.detail : this.volume).use();
    pass.camera(camera, show.venue, geometry.w, geometry.h);
    pass.texture('uDepth', 0, geometry.textures[2]);
    pass.texture('uNoise', 6, noise);
    pass.float('uScale', scale);
    if (fine) {
      if (plan.counts[2]) {
        gl.uniform4fv(pass.u('uScan[0]'), plan.scans, 0, plan.counts[2] * 4);
        gl.uniform2fv(pass.u('uPhrase[0]'), plan.phrases, 0, plan.counts[2] * 2);
        gl.uniform2fv(pass.u('uBeamExtra[0]'), plan.extras, 0, plan.counts[2] * 2);
        if (plan.artLength) gl.uniform2fv(pass.u('uArt[0]'), plan.art, 0, plan.artLength * 2);
      }
      pass.float('uHaze', haze);
      pass.float('uAirTime', this.time);
      pass.float('uTempo', show.bpm / 60);
      const mist = plan.counts[2] ? plan.counts[0] : 0;
      pass.int('uMistCount', mist);
      if (mist) gl.uniform4fv(pass.u('uMist[0]'), plan.data, plan.first(0), mist * fxStride);
      pass.shadows(shadows);
    } else {
      gl.uniform3f(pass.u('uAmbient'), ambient[0], ambient[1], ambient[2]);
      pass.int('uSteps', [4, 6, 8, 11][tier]);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (let i = start; i < start + 2; i++) {
      const count = plan.counts[i];
      if (!count) continue;
      const rate = plan.rate(i, tier);
      if (fine) pass.float('uRate', rate);
      gl.bindVertexArray(this.vaos[i]);
      gl.drawElementsInstanced(gl.TRIANGLES, rate * 6, gl.UNSIGNED_SHORT, 0, count);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  destroy() {
    this.volume.destroy();
    this.detail.destroy();
    this.gl.deleteBuffer(this.instances);
    this.gl.deleteBuffer(this.indices);
    for (const vao of this.vaos) this.gl.deleteVertexArray(vao);
  }
}
