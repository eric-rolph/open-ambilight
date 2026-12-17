import uniforms from './view.glsl?raw';
import type { Camera } from './camera';
import type { Venue } from '../model';

type GL = WebGL2RenderingContext;
export type Shadows = { casters: Float32Array; oriented: Float32Array };
export const fullscreen = `out vec2 uv;
void main(){
    uv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
    gl_Position=vec4(uv*2.-1.,0.,1.);
}`;

const header =
  '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n' + uniforms + '\n';
function checked<T>(value: T | null): T {
  if (!value) throw Error('WebGL allocation failed.');
  return value;
}
export class Pass {
  readonly program: WebGLProgram;
  private uniforms = new Map<string, WebGLUniformLocation | null>();
  constructor(
    readonly gl: GL,
    name: string,
    vert: string,
    frag: string,
  ) {
    const p = (this.program = checked(gl.createProgram()));
    const compile = (type: number, source: string) => {
      const shader = checked(gl.createShader(type));
      gl.shaderSource(shader, source.startsWith('#version') ? source : header + source);
      gl.compileShader(shader);
      gl.attachShader(p, shader);
      gl.deleteShader(shader);
      return shader;
    };
    const vs = compile(gl.VERTEX_SHADER, vert),
      fs = compile(gl.FRAGMENT_SHADER, frag);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const error = [name, gl.getProgramInfoLog(p), gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs)]
        .filter(Boolean)
        .join(' ');
      gl.deleteProgram(p);
      throw Error(error);
    }
  }
  use() {
    this.gl.useProgram(this.program);
    return this;
  }
  u(name: string) {
    if (!this.uniforms.has(name)) this.uniforms.set(name, this.gl.getUniformLocation(this.program, name));
    return this.uniforms.get(name)!;
  }
  float(name: string, f: number) {
    this.gl.uniform1f(this.u(name), f);
  }
  int(name: string, i: number) {
    this.gl.uniform1i(this.u(name), i);
  }
  shadows({ casters, oriented }: Shadows) {
    this.int('uCasterCount', casters.length / 6);
    if (casters.length) this.gl.uniform3fv(this.u('uCasters[0]'), casters);
    this.int('uOrientedCount', oriented.length / 16);
    if (oriented.length) this.gl.uniform4fv(this.u('uOriented[0]'), oriented);
  }
  texture(name: string, unit: number, t: WebGLTexture) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    this.int(name, unit);
  }
  camera(c: Camera, v: Venue, w: number, h: number) {
    const gl = this.gl;
    gl.uniformMatrix4fv(this.u('uVP'), false, c.vp);
    gl.uniform3fv(this.u('uRight'), c.right);
    gl.uniform3fv(this.u('uDown'), c.down);
    gl.uniform3fv(this.u('uForward'), c.forward);
    gl.uniform3fv(this.u('uEye'), c.eye);
    gl.uniform3f(this.u('uSize'), v.width, v.height, v.depth);
    gl.uniform2f(this.u('uResolution'), w, h);
    gl.uniform2f(this.u('uPlanes'), c.near, c.far);
    this.float('uFocal', c.focal);
  }
  draw() {
    this.gl.bindVertexArray(null);
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }
  destroy() {
    this.gl.deleteProgram(this.program);
  }
}

export function randomTexture(gl: GL) {
  const data = new Uint8Array(128 * 128);
  let seed = 1297;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 16807) % 2147483647;
    data[i] = seed & 255;
  }
  const t = checked(gl.createTexture());
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 128, 128, 0, gl.RED, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return t;
}

export class Target {
  readonly textures: WebGLTexture[] = [];
  readonly fbo: WebGLFramebuffer;
  get color() {
    return this.textures[0];
  }
  constructor(
    readonly gl: GL,
    readonly w: number,
    readonly h: number,
    kind: 'geometry' | 'hdr' | 'rgba',
  ) {
    this.fbo = checked(gl.createFramebuffer());
    this.bind();
    const add = (format: number, attachment: number, linear = false) => {
      const t = checked(gl.createTexture());
      this.textures.push(t);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, linear ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, t, 0);
    };
    add(kind === 'hdr' ? gl.RGBA16F : gl.RGBA8, gl.COLOR_ATTACHMENT0, kind !== 'geometry');
    if (kind === 'geometry') {
      add(gl.RGBA8, gl.COLOR_ATTACHMENT1);
      add(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      this.destroy();
      throw Error('Unsupported WebGL ' + kind + ' surface.');
    }
  }
  bind() {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.fbo);
    this.gl.viewport(0, 0, this.w, this.h);
  }
  destroy() {
    for (const t of this.textures) this.gl.deleteTexture(t);
    this.gl.deleteFramebuffer(this.fbo);
  }
}

export function attributes(gl: GL, buffer: WebGLBuffer, layout: number[], divisor = 0) {
  const vao = checked(gl.createVertexArray());
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  const stride = layout.reduce((s, n) => s + n, 0) * 4;
  let offset = 0;
  layout.forEach((size, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, offset);
    gl.vertexAttribDivisor(i, divisor);
    offset += size * 4;
  });
  return vao;
}
