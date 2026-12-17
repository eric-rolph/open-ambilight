import { wallSampler } from './emitterSample';
import { Display, type Frame } from './display';
import { panelPlot } from './panelPlot';
import type { Show } from '../studio/model';

// Independent clean feed readback. It renders one 64×32 full-frame image,
// with no knowledge of the cabinet UVs, physical wiring or export atlas.
self.onmessage = ({ data }: MessageEvent<{ show: Show; frames: Frame[] }>) => {
  const { show, frames } = data;
  const renderer = wallSampler(show);
  const gl = new OffscreenCanvas(64, 32).getContext('webgl2', { antialias: false })!;
  gl.disable(gl.DITHER);
  const reference = new Display(gl);
  const plot = panelPlot(show);
  const results = frames.map((frame) => {
    reference.draw(frame);
    const feed = new Uint8Array(64 * 32 * 4);
    gl.readPixels(0, 0, 64, 32, gl.RGBA, gl.UNSIGNED_BYTE, feed);
    const bytes = structuredClone(renderer.sample({ ...frame, plot }));
    return { feed, bytes };
  });
  const reject = (f: Frame) => {
    try {
      renderer.sample(f);
      return false;
    } catch {
      return true;
    }
  };
  const f = { ...frames[0], plot };
  const guards = [
    reject({ ...f, photo: { age: 0, power: 1, kind: 1, seed: 4 } }),
    reject({ ...f, slot: 2 }),
    reject({ ...f, mix: 2 }),
    reject({ ...f, rgb: { data: new Uint8Array(4), width: 1, height: 1 } }),
    reject({ ...f, plot: undefined }),
  ];
  plot!.instances[3] = 0;
  const muted = !renderer.sample(f).get('plain')!.some(Boolean);
  plot!.instances[8] += 0.2;
  guards.push(reject(f));
  renderer.destroy();
  renderer.destroy();
  guards.push(reject(f));
  reference.destroy();
  self.postMessage({ results, guards, muted });
};
