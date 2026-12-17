import { matrixColumn, matrixGrid } from '../engine/matrixWiring';
import { fullscreen, Pass, Target } from '../studio/gpu/gl';
import type { Show } from '../studio/model';
import { Display, type Frame } from './display';
import { festivalScreen, panelStride, wallLayout } from './panelPlot';

// Each emitter gets an aligned 4×4 square in the atlas. Adjacent cells may
// belong to completely different cabinets, but every derivative quad stays
// within one cell. Row zero in the GPU readback is the first wire address.
// Resolve on the GPU. Read one RGBA8 texel per emitter, never the 16×
// larger supersampled image. Explicit taps avoid filter precision differences.
const average = `uniform sampler2D atlas;
out vec4 color;
void main(){
  ivec2 corner=ivec2(gl_FragCoord.xy)*4;
  vec3 rgb=vec3(0.);
  for(int j=0;j<4;j++) for(int i=0;i<4;i++)
    rgb+=texelFetch(atlas,corner+ivec2(i,j),0).rgb;
  color=vec4(rgb/16.,1.);
}`;

/** Compile normalized image footprints in cable order. A partial row has
 * exactly its wired cells. Locks are in the same local axes as the Stage. */
export function emitterLayout(show: Show) {
  const active = show.fixtures.filter((f) => f.kind === 'matrix' && f.enabled);
  if (!active.length) throw Error('Enable a rectangular matrix for the wall render.');
  if (active.some((f) => 'projection' in f && f.projection))
    throw Error('Custom emitter paths cannot sample rectangular wall crops.');
  const layout = wallLayout(show);
  const count = active.reduce((n, f) => n + f.ledCount, 0);
  if (!Number.isInteger(count) || count < 1 || count > 250000)
    throw Error('Check the number of wall emitters.');
  const sites = new Float32Array(6 * count);
  const rgb = new Map<string, Uint8Array>();
  let k = 0;
  for (const [i, tile] of active.entries()) {
    const { id, uv } = layout[i];
    if (
      tile.id !== id ||
      rgb.has(id) ||
      !Number.isInteger(tile.ledCount) ||
      tile.ledCount < 1 ||
      !uv.every(Number.isFinite)
    )
      throw Error('Check the wall layout for ' + tile.name + '.');
    const [u, v, xu, xv, yu, yv] = uv;
    const { columns, rows } = matrixGrid(tile);
    for (let j = 0; j < tile.ledCount; j++) {
      const x = (matrixColumn(j, columns) + 0.5) / columns - 0.5;
      const y = (Math.floor(j / columns) + 0.5) / rows - 0.5;
      sites[k++] = u + xu * x + yu * y;
      sites[k++] = v + xv * x + yv * y;
      sites[k++] = xu / columns;
      sites[k++] = xv / columns;
      sites[k++] = yu / rows;
      sites[k++] = yv / rows;
    }
    rgb.set(id, new Uint8Array(3 * tile.ledCount));
  }
  return { sites, count, layout, rgb, festival: festivalScreen(show) };
}

/** Offline clean feed only. The shader keeps the generators, palette, mask,
 * gain, phase and music response. Stage mesh, cabinet seams and specialist
 * overlays are scenic. The caller owns routing and lighting arbitration. */
export function wallSampler(show: Show) {
  const { sites, count, layout, rgb, festival } = emitterLayout(show);
  const width = Math.ceil(Math.sqrt(count)),
    height = Math.ceil(count / width);
  if (typeof OffscreenCanvas === 'undefined')
    throw Error('Rendering the video wall needs OffscreenCanvas and WebGL 2.');
  const gl = new OffscreenCanvas(width, height).getContext('webgl2', {
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!gl) throw Error('Enable WebGL 2 for the offline wall render.');
  const release = () => gl.getExtension('WEBGL_lose_context')?.loseContext();
  try {
    gl.disable(gl.DITHER);
    const atlas = new Target(gl, 4 * width, 4 * height, 'rgba');
    const surface = new Display(gl, 'emitters');
    const resolve = new Pass(gl, 'Wall emitter average', fullscreen, average);

    // One pair of float texels per wire address. One fullscreen draw avoids
    // the per-instance overhead on software WebGL renderers.
    const footprints = new Float32Array(width * height * 8);
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < 6; j++) footprints[i * 8 + j] = sites[i * 6 + j];
    }
    const texture = gl.createTexture();
    if (!texture) throw Error('Could not allocate the wall wiring buffer.');
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width * 2, height, 0, gl.RGBA, gl.FLOAT, footprints);
    const pixels = new Uint8Array(4 * width * height);
    const levels = new Float32Array(layout.length).fill(1);
    let disposed = false;

    return {
      /** Borrowed buffers are overwritten on the next call. */
      sample(frame: Frame): ReadonlyMap<string, Uint8Array> {
        if (disposed || gl.isContextLost()) throw Error('The wall renderer closed. Render again.');
        if (frame.photo || frame.source || frame.rgb || frame.slot || frame.mix)
          throw Error('Only procedural wall frames without media or flash can be sampled.');
        const plot = frame.plot;
        if (plot) {
          if (plot.instances.length !== panelStride * layout.length || festival !== plot.festival)
            throw Error('The wall cabinet count or surface changed. Render again.');
          for (let i = 0; i < layout.length; i++) {
            const at = panelStride * i;
            const level = plot.instances[at + 3];
            if (!(level >= 0 && level <= 1)) throw Error('Invalid wall fader on ' + layout[i].id + '.');
            levels[i] = level;
            for (let j = 0; j < 6; j++)
              if (Math.fround(layout[i].uv[j]) !== plot.instances[at + 8 + j])
                throw Error('The wall crop changed. Render again.');
          }
        } else if (!festival) throw Error('The wall frame is missing its cabinet layout.');

        atlas.bind();
        gl.clear(gl.COLOR_BUFFER_BIT);
        const pass = surface.prepare(frame);

        pass.texture('cells', 6, texture);
        pass.draw();
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, width, height);
        resolve.use().texture('atlas', 0, atlas.color);
        resolve.draw();
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        if (gl.getError() !== gl.NO_ERROR || gl.isContextLost())
          throw Error('Could not read the rendered wall. Check GPU availability and retry.');

        let offset = 0,
          n = 0;
        for (const bytes of rgb.values()) {
          const level = levels[n++];
          for (let j = 0; j < bytes.length; j += 3, offset += 4) {
            bytes[j] = Math.round(pixels[offset] * level);
            bytes[j + 1] = Math.round(pixels[offset + 1] * level);
            bytes[j + 2] = Math.round(pixels[offset + 2] * level);
          }
        }
        return rgb;
      },
      destroy() {
        if (disposed) return;
        disposed = true;
        gl.deleteTexture(texture);
        resolve.destroy();
        surface.destroy();
        atlas.destroy();
        release();
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
