/**
 * WebGL 2 Multi-Surface & Transparent Blow-Through LED Wall Renderer.
 *
 * - Opaque surfaces (transparency < 0.05) write to the scene G-buffer (Surface 10)
 *   so they occlude rear beams and reflect cleanly in the brushed stage deck.
 * - Transparent blow-through surfaces (ROE Vanish V8T at 0.50, Eric Prydz HOLO
 *   at 0.80) render in an alpha/additive post-beam pass with depth-test ON and
 *   depth-write OFF so moving-head beams and Red Rocks sandstone shine straight
 *   through the physical pixel-pitch LED screen grid!
 */
import type { Show } from '../model';
import type { KineticEvaluation } from '../kineticRig';
import type { SetPiece } from '../scenic';
import { tessellateWallSurface, type WallFeedRole, type WallSurface, type WallSurfacePattern } from '../wallSurfaces';
import type { Camera } from './camera';
import { attributes, Pass } from './gl';

type GL = WebGL2RenderingContext;

const PATTERN_ID: Record<WallSurfacePattern, number> = {
  inherit: 0,
  prism: 1,
  radial: 2,
  grid: 3,
  horizon: 4,
  monolith: 5,
  imag: 6,
  strobeBars: 7,
  fractal: 8,
};

const VS = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUV;
out vec3 vNormal;
out vec2 vUV;
out vec3 vWorld;
void main() {
  vWorld = aPos;
  vNormal = aNormal;
  vUV = aUV;
  gl_Position = uVP * vec4(aPos, 1.);
}
`;

const COMMON_PATTERN = `
vec3 wallPattern(int pat, vec2 uv, float t, vec3 c0, vec3 c1, vec3 c2, float energy) {
  vec2 p = uv * 2. - 1.;
  float r = length(p);
  float a = atan(p.y, p.x);
  if (pat == 1) {
    // Spectral prism ribbons (ODESZA / Seven Lions / GRiZ)
    float wave = sin(p.x * 5.2 + t * 1.4 + sin(p.y * 3.1 - t * 0.9));
    float band = 0.5 + 0.5 * wave;
    vec3 col = mix(c0, mix(c1, c2, 0.5 + 0.5 * sin(p.y * 4. - t)), band);
    return col * (0.45 + 0.55 * energy);
  }
  if (pat == 2) {
    // Ethereal holographic portal (Eric Prydz HOLO / orbital gauze) — open airy core + luminous rings
    float ring1 = exp(-pow((r - 0.62 - 0.05 * sin(t * 1.4)) * 18., 2.));
    float ring2 = exp(-pow((r - 0.38 + 0.04 * cos(t * 1.9)) * 22., 2.));
    float arc = pow(0.5 + 0.5 * cos(a * 6. - t * 1.1), 4.) * exp(-pow((r - 0.50) * 10., 2.));
    float mist = exp(-pow((r - 0.52) * 3.8, 2.)) * 0.22;
    vec3 col = c0 * mist + c1 * (ring1 * 0.9 + arc * 0.85) + c2 * (ring2 * 1.15);
    return col * (0.35 + 0.75 * energy) * smoothstep(1.08, 0.72, r);
  }
  if (pat == 3) {
    // V8T architectural grid / transparent echo frame (Martin Garrix / Anyma / Dom Dolla)
    vec2 g = abs(fract(uv * vec2(16., 8.)) - 0.5);
    float line = smoothstep(0.472, 0.496, max(g.x, g.y));
    float frame = smoothstep(0.955, 0.996, max(abs(p.x), abs(p.y)));
    float pulse = 0.5 + 0.5 * sin(t * 2.2 - r * 4.2);
    return mix(c0 * 0.008, c1 * 0.46, line * (0.32 + 0.52 * pulse)) + c2 * frame * 0.92;
  }
  if (pat == 4) {
    // Canyon horizon / sunset sky gradient (Lane 8 / GRiZ / Of The Trees)
    float h = smoothstep(0.95, 0.05, uv.y);
    float crest = exp(-pow((uv.y - 0.55 - 0.06 * sin(uv.x * 6.28 + t * 0.5)) * 7., 2.));
    return mix(c0, c1, h) * 0.65 + c2 * crest * (0.6 + 0.6 * energy);
  }
  if (pat == 5) {
    // Sculpted monolith light blades (Justice / Anyma) — dark anodized core + razor neon wings & rim
    float blade = exp(-pow(p.y * 5.2, 2.)) * (0.55 + 0.45 * cos(p.x * 10. - t * 2.4));
    float chev = exp(-pow((abs(p.x) - 0.42 - 0.28 * p.y) * 9.5, 2.));
    float border = smoothstep(0.84, 0.97, max(abs(p.x), abs(p.y)));
    return c0 * 0.06 + c1 * (blade * 0.72 + chev * 0.55) + c2 * (border * 0.95 + blade * 0.35) * (0.55 + 0.55 * energy);
  }
  if (pat == 6) {
    // Moody cinematic concert IMAG feed — letterboxed dark frame, horizon silhouette & anamorphic lens streak
    float letterbox = smoothstep(0.96, 0.80, abs(p.y)) * smoothstep(0.97, 0.84, abs(p.x));
    float horizon = exp(-pow((p.y + 0.08) * 3.2, 2.));
    float streak = exp(-pow((p.y + 0.08 - 0.06 * sin(t * 0.7)) * 16., 2.)) * exp(-p.x * p.x * 1.8);
    float stageGlow = smoothstep(0.65, -0.35, p.y) * exp(-p.x * p.x * 1.4);
    float bokeh1 = exp(-pow(length(p - vec2(-0.28, -0.26)) * 5.5, 2.));
    float bokeh2 = exp(-pow(length(p - vec2(0.32, -0.20)) * 5.2, 2.));
    float rim = smoothstep(0.90, 0.98, max(abs(p.x), abs(p.y))) * 0.35;
    vec3 feed = (c0 * 0.14 * stageGlow + c1 * horizon * 0.58 + c2 * (streak * 0.72 + (bokeh1 + bokeh2) * 0.42)) * (0.45 + 0.65 * energy);
    return feed * letterbox + c1 * rim * 0.45;
  }
  if (pat == 7) {
    // Sculpted jewel diamond pods — obsidian negative-space core + luminous crystal bezel & beat pulse
    float edgeDist = max(abs(p.x), abs(p.y));
    float bezel = smoothstep(0.76, 0.96, edgeDist);
    float innerDiamond = exp(-pow((r - 0.42) * 14., 2.));
    float beat = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(t * 3.1 + p.x * 2.5), 2.);
    return c0 * 0.05 + c1 * innerDiamond * beat * 0.72 + c2 * bezel * (0.55 + 0.55 * energy);
  }
  if (pat == 8) {
    // Symmetrical generative fractal geometry (Tipper / Fractaled Visions)
    vec2 q = abs(p);
    for (int i = 0; i < 3; i++) {
      q = abs(fract(q * 1.85 + vec2(0.15 * sin(t * 0.4), 0.15 * cos(t * 0.35))) - 0.5);
    }
    float edge = smoothstep(0.06, 0.01, min(q.x, q.y));
    float box = smoothstep(0.32, 0.28, max(q.x, q.y));
    return mix(c0 * 0.15, c1, box * 0.6) + c2 * edge * (0.8 + 0.5 * energy);
  }
  // 0: Inherit cue palette with smooth concert aura
  float wave = 0.5 + 0.5 * sin(p.x * 3.1 + t * 1.1) * cos(p.y * 2.4 - t * 0.7);
  float glow = exp(-r * r * 1.1);
  return mix(c0, mix(c1, c2, glow), wave) * (0.35 + 0.75 * energy);
}
`;

const OPAQUE_FS = `
in vec3 vNormal;
in vec2 vUV;
in vec3 vWorld;
uniform sampler2D uMedia;
uniform int uHasMedia;
uniform float uTime, uEnergy, uBrightness, uMix;
uniform int uPattern;
uniform vec3 uC0, uC1, uC2;
layout(location=0) out vec4 base;
layout(location=1) out vec4 geometry;
${COMMON_PATTERN}
void main() {
  // Subtle LED cabinet seam micro-grid
  vec2 tile = abs(fract(vUV * vec2(16., 8.)) - 0.5);
  float seam = 1. - 0.08 * smoothstep(0.47, 0.5, max(tile.x, tile.y));
  if (uMix <= 0.015) {
    // Powered-down brushed gunmetal LED cabinet matching trusses & line-array hardware
    float rim = smoothstep(0.88, 0.99, max(abs(vUV.x * 2. - 1.), abs(vUV.y * 2. - 1.)));
    base = vec4((vec3(0.082, 0.088, 0.106) + vec3(0.045) * rim) * seam, 1.);
    geometry = vec4(normalize(vNormal) * 0.5 + 0.5, 3. / 255.);
    return;
  }
  vec3 raw = (uHasMedia == 1
    ? pow(texture(uMedia, vUV).rgb, vec3(2.0)) * uBrightness * 1.15
    : wallPattern(uPattern, vUV, uTime, uC0, uC1, uC2, uEnergy) * uBrightness * 0.88) * uMix;
  base = vec4(clamp(sqrt(max(raw * seam, 0.)), 0., 1.), 1.);
  geometry = vec4(normalize(vNormal) * 0.5 + 0.5, 10. / 255.);
}
`;

const TRANSPARENT_FS = `
in vec3 vNormal;
in vec2 vUV;
in vec3 vWorld;
uniform sampler2D uDepth;
uniform sampler2D uMedia;
uniform int uHasMedia;
uniform float uTime, uEnergy, uBrightness, uTransparency, uExposure, uMix;
uniform int uPattern;
uniform vec3 uC0, uC1, uC2;
out vec4 pixel;
${COMMON_PATTERN}
void main() {
  float sceneZ = viewDepth(texture(uDepth, gl_FragCoord.xy / uResolution).r);
  float fragZ = dot(vWorld - uEye, uForward);
  if (fragZ > sceneZ + 0.02) discard;
  vec3 col = uHasMedia == 1
    ? pow(texture(uMedia, vUV).rgb, vec3(2.0)) * uBrightness * 1.25
    : wallPattern(uPattern, vUV, uTime, uC0, uC1, uC2, uEnergy) * uBrightness * 0.95;
  // Physical V8T / HOLO blow-through LED pitch louvers (horizontal scan bars + open gaps)
  float louver = 0.72 + 0.28 * smoothstep(0.15, 0.45, abs(fract(vUV.y * 96.) - 0.5));
  float opacity = (1. - uTransparency) * louver * uMix;
  float luma = max(col.r, max(col.g, col.b));
  // Transparent LEDs glow brightly where lit and stay near-invisible where dark (true blow-through!)
  float floorAlpha = uHasMedia == 1 ? 0.03 : 0.08;
  float alpha = clamp(opacity * (floorAlpha + (1. - floorAlpha) * smoothstep(0.02, 0.42, luma)), 0., 0.94);
  vec3 lit = sqrt(clamp(col * exp2(uExposure) * 0.55, 0., 1.));
  pixel = vec4(lit * alpha, alpha);
}
`;

interface SurfaceMesh {
  surface: WallSurface;
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  count: number;
  dynamic: boolean;
  shape: WallSurface['shape'];
  vw: number;
  vh: number;
  vd: number;
  sx: number;
  sy: number;
  sz: number;
  sw: number;
  sh: number;
  sd: number;
  yaw: number;
  pitch: number;
  roll: number;
  curveDegrees: number;
  parentPieceId: string;
  hasParent: boolean;
  px: number;
  py: number;
  pz: number;
  dY: number;
  dX: number;
  dZ: number;
  dPitch: number;
  dRoll: number;
  dYaw: number;
}

export class WallSurfacesRenderer {
  private opaquePass: Pass;
  private transparentPass: Pass;
  private meshes: SurfaceMesh[] = [];
  private mediaTex: WebGLTexture | null = null;
  private hasMedia = false;

  constructor(private gl: GL) {
    this.opaquePass = new Pass(gl, 'LED Surfaces Opaque', VS, OPAQUE_FS);
    this.transparentPass = new Pass(gl, 'LED Surfaces Transparent', VS, TRANSPARENT_FS);
    this.mediaTex = gl.createTexture();
    if (this.mediaTex) {
      gl.bindTexture(gl.TEXTURE_2D, this.mediaTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
  }

  /** Stream a live video, ImageBitmap, or canvas frame into GPU texture memory for program LED surfaces. */
  uploadMedia(source?: TexImageSource) {
    if (!source || !this.mediaTex) {
      this.hasMedia = false;
      return;
    }
    const gl = this.gl;
    try {
      gl.bindTexture(gl.TEXTURE_2D, this.mediaTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.bindTexture(gl.TEXTURE_2D, null);
      this.hasMedia = true;
    } catch {
      this.hasMedia = false;
    }
  }

  private deleteMesh(m: SurfaceMesh) {
    const gl = this.gl;
    gl.deleteVertexArray(m.vao);
    gl.deleteBuffer(m.vbo);
    gl.deleteBuffer(m.ibo);
  }

  private clearMeshes() {
    for (const m of this.meshes) this.deleteMesh(m);
    this.meshes = [];
  }

  prepare(show: Show, kinetic?: KineticEvaluation, baseSet?: SetPiece[]) {
    const rawList = show.wallSurfaces;
    if (!rawList?.length) {
      if (this.meshes.length) this.clearMeshes();
      return;
    }
    const list: WallSurface[] = [];
    let needsBaseMap = false;
    for (const s of rawList) {
      if (s.enabled === false) continue;
      list.push(s);
      if (s.parentPieceId) needsBaseMap = true;
    }
    if (!list.length) {
      if (this.meshes.length) this.clearMeshes();
      return;
    }

    const gl = this.gl;
    const prevById = new Map<string, SurfaceMesh>();
    for (const m of this.meshes) prevById.set(m.surface.id, m);

    const baseById = needsBaseMap && baseSet?.length ? new Map(baseSet.map((p) => [p.id, p])) : undefined;
    const vw = show.venue.width;
    const vh = show.venue.height;
    const vd = show.venue.depth;
    const nextMeshes: SurfaceMesh[] = [];
    let reboundArrayBuffer = false;

    for (const surface of list) {
      const parentPieceId = surface.parentPieceId ?? '';
      const delta = parentPieceId ? kinetic?.deltas.get(parentPieceId) : undefined;
      const parent = parentPieceId ? baseById?.get(parentPieceId) : undefined;
      const hasParent = !!parent;
      const px = parent ? parent.x : 0;
      const py = parent ? parent.y : 0;
      const pz = parent ? parent.z : 0;
      const dynamic = !!parentPieceId;
      const yaw = surface.yaw ?? 0;
      const pitch = surface.pitch ?? 0;
      const roll = surface.roll ?? 0;
      const curveDegrees = surface.curveDegrees ?? 75;
      const dY = delta?.liftY ?? 0;
      const dX = delta?.slideX ?? 0;
      const dZ = delta?.slideZ ?? 0;
      const dPitch = delta?.pitch ?? 0;
      const dRoll = delta?.roll ?? 0;
      const dYaw = delta?.yaw ?? 0;

      const prev = prevById.get(surface.id);
      if (prev) prevById.delete(surface.id);

      const staticMatch =
        !!prev &&
        prev.dynamic === dynamic &&
        prev.shape === surface.shape &&
        prev.vw === vw &&
        prev.vh === vh &&
        prev.vd === vd &&
        prev.sx === surface.x &&
        prev.sy === surface.y &&
        prev.sz === surface.z &&
        prev.sw === surface.width &&
        prev.sh === surface.height &&
        prev.sd === surface.depth &&
        prev.yaw === yaw &&
        prev.pitch === pitch &&
        prev.roll === roll &&
        prev.curveDegrees === curveDegrees &&
        prev.parentPieceId === parentPieceId &&
        prev.hasParent === hasParent &&
        (!hasParent || (prev.px === px && prev.py === py && prev.pz === pz));

      const deltaMatch =
        staticMatch &&
        prev.dY === dY &&
        prev.dX === dX &&
        prev.dZ === dZ &&
        prev.dPitch === dPitch &&
        prev.dRoll === dRoll &&
        prev.dYaw === dYaw;

      if (deltaMatch) {
        prev.surface = surface;
        nextMeshes.push(prev);
        continue;
      }

      const parentOrigin: [number, number, number] | undefined = hasParent ? [px, py, pz] : undefined;
      const geo = tessellateWallSurface(surface, show.venue, delta, parentOrigin);

      if (prev && prev.dynamic && dynamic && prev.shape === surface.shape) {
        gl.bindBuffer(gl.ARRAY_BUFFER, prev.vbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, geo.vertices);
        reboundArrayBuffer = true;
        prev.surface = surface;
        prev.vw = vw;
        prev.vh = vh;
        prev.vd = vd;
        prev.sx = surface.x;
        prev.sy = surface.y;
        prev.sz = surface.z;
        prev.sw = surface.width;
        prev.sh = surface.height;
        prev.sd = surface.depth;
        prev.yaw = yaw;
        prev.pitch = pitch;
        prev.roll = roll;
        prev.curveDegrees = curveDegrees;
        prev.parentPieceId = parentPieceId;
        prev.hasParent = hasParent;
        prev.px = px;
        prev.py = py;
        prev.pz = pz;
        prev.dY = dY;
        prev.dX = dX;
        prev.dZ = dZ;
        prev.dPitch = dPitch;
        prev.dRoll = dRoll;
        prev.dYaw = dYaw;
        nextMeshes.push(prev);
        continue;
      }

      if (prev) this.deleteMesh(prev);

      const vbo = gl.createBuffer()!;
      const ibo = gl.createBuffer()!;
      const vao = attributes(gl, vbo, [3, 3, 2]);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, geo.vertices, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.indices, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      reboundArrayBuffer = true;
      nextMeshes.push({
        surface,
        vao,
        vbo,
        ibo,
        count: geo.indices.length,
        dynamic,
        shape: surface.shape,
        vw,
        vh,
        vd,
        sx: surface.x,
        sy: surface.y,
        sz: surface.z,
        sw: surface.width,
        sh: surface.height,
        sd: surface.depth,
        yaw,
        pitch,
        roll,
        curveDegrees,
        parentPieceId,
        hasParent,
        px,
        py,
        pz,
        dY,
        dX,
        dZ,
        dPitch,
        dRoll,
        dYaw,
      });
    }

    if (reboundArrayBuffer) gl.bindBuffer(gl.ARRAY_BUFFER, null);
    for (const stale of prevById.values()) this.deleteMesh(stale);
    this.meshes = nextMeshes;
  }

  private drawFiltered(
    pass: Pass,
    transparent: boolean,
    show: Show,
    camera: Camera,
    w: number,
    h: number,
    time: number,
    colors: [number[], number[], number[]],
    energy: number,
    exposure: number,
    roleMix?: Partial<Record<WallFeedRole, number>>,
    depthTex?: WebGLTexture,
  ) {
    let any = false;
    for (const m of this.meshes) {
      if ((m.surface.transparency >= 0.05) === transparent) {
        any = true;
        break;
      }
    }
    if (!any) return;
    const gl = this.gl;
    pass.use().camera(camera, show.venue, w, h);
    pass.float('uTime', time);
    pass.float('uEnergy', energy);
    gl.uniform3f(pass.u('uC0'), colors[0][0], colors[0][1], colors[0][2]);
    gl.uniform3f(pass.u('uC1'), colors[1][0], colors[1][1], colors[1][2]);
    gl.uniform3f(pass.u('uC2'), colors[2][0], colors[2][1], colors[2][2]);
    if (this.mediaTex) pass.texture('uMedia', 1, this.mediaTex);
    if (transparent) {
      pass.float('uExposure', exposure);
      if (depthTex) pass.texture('uDepth', 0, depthTex);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    for (const m of this.meshes) {
      if ((m.surface.transparency >= 0.05) !== transparent) continue;
      const mix = roleMix?.[m.surface.role] ?? 1;
      if (transparent && mix <= 0.008) continue;
      const useMedia = this.hasMedia && (m.surface.role === 'program' || m.surface.role === 'fascia');
      pass.int('uHasMedia', useMedia ? 1 : 0);
      pass.float('uBrightness', m.surface.brightness ?? 1.0);
      pass.float('uMix', mix);
      pass.int('uPattern', PATTERN_ID[m.surface.pattern ?? 'inherit']);
      if (transparent) pass.float('uTransparency', m.surface.transparency);
      gl.bindVertexArray(m.vao);
      gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);
    if (transparent) {
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
    }
  }

  drawOpaque(
    show: Show,
    camera: Camera,
    w: number,
    h: number,
    time: number,
    colors: [number[], number[], number[]],
    energy: number,
    roleMix?: Partial<Record<WallFeedRole, number>>,
  ) {
    this.drawFiltered(this.opaquePass, false, show, camera, w, h, time, colors, energy, 0, roleMix);
  }

  drawTransparent(
    show: Show,
    camera: Camera,
    w: number,
    h: number,
    time: number,
    colors: [number[], number[], number[]],
    energy: number,
    exposure: number,
    depthTex: WebGLTexture,
    roleMix?: Partial<Record<WallFeedRole, number>>,
  ) {
    this.drawFiltered(this.transparentPass, true, show, camera, w, h, time, colors, energy, exposure, roleMix, depthTex);
  }

  destroy() {
    this.clearMeshes();
    if (this.mediaTex) {
      this.gl.deleteTexture(this.mediaTex);
      this.mediaTex = null;
    }
    this.opaquePass.destroy();
    this.transparentPass.destroy();
  }
}
