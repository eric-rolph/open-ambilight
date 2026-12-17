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
import { tessellateWallSurface, type WallSurface, type WallSurfacePattern } from '../wallSurfaces';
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
    // Radial hypnotic portal (LSZEE / REZZ / Martin Garrix)
    float rings = 0.5 + 0.5 * cos(r * 16. - t * 3.4);
    float spokes = 0.5 + 0.5 * cos(a * 6. + t * 0.8);
    float core = exp(-r * r * 2.2);
    vec3 col = mix(c0, c1, rings * 0.7 + spokes * 0.3) + c2 * core * 0.8;
    return col * (0.28 + 0.82 * energy) * smoothstep(1.35, 0.15, r);
  }
  if (pat == 3) {
    // V8T architectural grid / transparent echo frame (Martin Garrix / Anyma / Dom Dolla)
    vec2 g = abs(fract(uv * vec2(16., 8.)) - 0.5);
    float line = smoothstep(0.455, 0.495, max(g.x, g.y));
    float frame = smoothstep(0.93, 0.99, max(abs(p.x), abs(p.y)));
    float pulse = 0.5 + 0.5 * sin(t * 2.4 - r * 4.5);
    return mix(c0 * 0.03, c1 * 0.72, line * (0.45 + 0.55 * pulse)) + c2 * frame * 1.15;
  }
  if (pat == 4) {
    // Canyon horizon / sunset sky gradient (Lane 8 / GRiZ / Of The Trees)
    float h = smoothstep(0.95, 0.05, uv.y);
    float crest = exp(-pow((uv.y - 0.55 - 0.06 * sin(uv.x * 6.28 + t * 0.5)) * 7., 2.));
    return mix(c0, c1, h) * 0.65 + c2 * crest * (0.6 + 0.6 * energy);
  }
  if (pat == 5) {
    // Monolith brutalist light wings & horizontal architectural ribs (Justice / Anyma / Afterlife)
    float vWing = exp(-pow(abs(abs(p.x) - (0.16 + 0.55 * max(0., -p.y + 0.5))) * 6.5, 2.));
    float bars = 0.5 + 0.5 * cos(p.x * 18. - t * 3.2);
    float border = smoothstep(0.76, 0.96, max(abs(p.x), abs(p.y)));
    return mix(c0 * 0.42, c1, bars * 0.65) + c2 * (vWing * 0.9 + border * 0.95) * (0.6 + 0.5 * energy);
  }
  if (pat == 6) {
    // Atmospheric live IMAG concert camera feed: soft stage backlighting, bokeh flares & vignette
    float vig = smoothstep(1.38, 0.22, r);
    float rays = 0.5 + 0.5 * sin(a * 5. + t * 0.6) * smoothstep(1.2, 0.1, r);
    float bokeh1 = exp(-pow(length(p - vec2(-0.35, -0.32)) * 4.5, 2.));
    float bokeh2 = exp(-pow(length(p - vec2(0.38, -0.26)) * 4.2, 2.));
    float bokeh3 = exp(-pow(length(p - vec2(0.02, -0.45)) * 3.8, 2.));
    float horizon = smoothstep(0.45, -0.55, p.y);
    vec3 wash = mix(c0 * 0.45, c1 * 0.85, horizon) * (0.55 + 0.55 * energy);
    vec3 flares = c2 * (bokeh1 * 0.65 + bokeh2 * 0.55 + bokeh3 * 0.8 + rays * 0.22);
    float deckGlow = smoothstep(0.25, 0.95, p.y) * 0.35;
    return (wash + flares + c1 * deckGlow) * vig;
  }
  if (pat == 7) {
    // High-contrast strobe bars (Subtronics / Excision / Skrillex)
    float colIdx = floor(uv.x * 12.);
    float beat = fract(t * 2.5 + colIdx * 0.13);
    float hit = step(beat, 0.38 + 0.35 * energy);
    float border = smoothstep(0.84, 0.98, max(abs(p.x), abs(p.y)));
    return mix(c0 * 0.35, mix(c1, c2, hit), hit) + c2 * border * 0.65;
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
uniform float uTime, uEnergy, uBrightness;
uniform int uPattern;
uniform vec3 uC0, uC1, uC2;
layout(location=0) out vec4 base;
layout(location=1) out vec4 geometry;
${COMMON_PATTERN}
void main() {
  vec3 raw = uHasMedia == 1
    ? pow(texture(uMedia, vUV).rgb, vec3(2.0)) * uBrightness * 1.15
    : wallPattern(uPattern, vUV, uTime, uC0, uC1, uC2, uEnergy) * uBrightness * 0.88;
  // Subtle LED cabinet seam micro-grid
  vec2 tile = abs(fract(vUV * vec2(16., 8.)) - 0.5);
  float seam = 1. - 0.08 * smoothstep(0.47, 0.5, max(tile.x, tile.y));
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
uniform float uTime, uEnergy, uBrightness, uTransparency, uExposure;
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
  float opacity = (1. - uTransparency) * louver;
  float luma = max(col.r, max(col.g, col.b));
  // Transparent LEDs glow brightly where lit and stay near-invisible where dark (true blow-through!)
  float floorAlpha = uHasMedia == 1 ? 0.04 : 0.14;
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
}

export class WallSurfacesRenderer {
  private opaquePass: Pass;
  private transparentPass: Pass;
  private meshes: SurfaceMesh[] = [];
  private cacheKey = '';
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

  private clearMeshes() {
    const gl = this.gl;
    for (const m of this.meshes) {
      gl.deleteVertexArray(m.vao);
      gl.deleteBuffer(m.vbo);
      gl.deleteBuffer(m.ibo);
    }
    this.meshes = [];
  }

  prepare(show: Show, kinetic?: KineticEvaluation) {
    const list = show.wallSurfaces?.filter((s) => s.enabled !== false) ?? [];
    const hasKineticSurface = !!kinetic?.deltas.size && list.some((s) => s.parentPieceId && kinetic.deltas.has(s.parentPieceId));
    const key = hasKineticSurface ? '' : JSON.stringify([show.venue.width, show.venue.height, show.venue.depth, list]);
    if (key && key === this.cacheKey) return;
    this.cacheKey = key;
    this.clearMeshes();
    const gl = this.gl;
    for (const surface of list) {
      const delta = surface.parentPieceId ? kinetic?.deltas.get(surface.parentPieceId) : undefined;
      const geo = tessellateWallSurface(surface, show.venue, delta);
      const vbo = gl.createBuffer()!;
      const ibo = gl.createBuffer()!;
      const vao = attributes(gl, vbo, [3, 3, 2]);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, geo.vertices, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.indices, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      this.meshes.push({ surface, vao, vbo, ibo, count: geo.indices.length });
    }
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
    depthTex?: WebGLTexture,
  ) {
    const items = this.meshes.filter((m) => (m.surface.transparency >= 0.05) === transparent);
    if (!items.length) return;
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
    for (const m of items) {
      const useMedia = this.hasMedia && (m.surface.role === 'program' || m.surface.role === 'fascia');
      pass.int('uHasMedia', useMedia ? 1 : 0);
      pass.float('uBrightness', m.surface.brightness ?? 1.0);
      pass.int('uPattern', PATTERN_ID[m.surface.pattern ?? 'inherit']);
      if (transparent) pass.float('uTransparency', m.surface.transparency);
      gl.bindVertexArray(m.vao);
      gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);
    if (transparent) {
      gl.disable(gl.BLEND);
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
  ) {
    this.drawFiltered(this.opaquePass, false, show, camera, w, h, time, colors, energy, 0);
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
  ) {
    this.drawFiltered(this.transparentPass, true, show, camera, w, h, time, colors, energy, exposure, depthTex);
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
