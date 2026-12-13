import { readVisual } from './referenceReader';
import type { Show } from './model';
import type { Visual } from './referenceMetrics';

export type Readout = { visual: Visual; renderer: string; size: [number, number] };
type Capture = { show: Show; at: number; receive: (shot: Readout) => void; fail: (e: unknown) => void };
let taking: Capture | undefined;
/** Call synchronously right after scene.render. WebGL discards its drawing buffer
 * on presentation. No readbacks run during normal preview or playback. */
export function readReferencePreview(show: Show, at: number, black: boolean) {
  const job = taking;
  if (!job || show !== job.show || Math.abs(at - job.at) > 0.00001) return;
  try {
    if (black) throw Error('Blackout is active. Measurement stopped.');
    const gpu = document.querySelector<HTMLCanvasElement>('#stage-gpu');
    const canvas = gpu && !gpu.hidden ? gpu : document.querySelector<HTMLCanvasElement>('#scene');
    if (!canvas?.width || !canvas.height) throw Error('Stage preview unavailable.');
    const visual = readVisual(canvas, { x: 0, y: 0, w: 1, h: 1 });
    job.receive({
      visual,
      renderer: canvas === gpu ? 'WebGL 2' : 'Canvas 2D',
      size: [canvas.width, canvas.height],
    });
  } catch (e) {
    job.fail(e);
  }
}
export function capturePreview(show: Show, at: number, signal: AbortSignal): Promise<Readout> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail(Error('Stage preview timed out. Keep Studio visible.')), 5000);
    const stop = () => fail(signal.reason);
    function done() {
      taking = undefined;
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
    function fail(e: unknown) {
      done();
      reject(e);
    }
    signal.addEventListener('abort', stop, { once: true });
    taking = {
      show,
      at,
      fail,
      receive(value) {
        done();
        resolve(value);
      },
    };
  });
}
