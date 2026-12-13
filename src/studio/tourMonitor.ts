import { DEMO_RATE, NIGHTFALL_LENGTH } from './nightfall';

// The desk transport stays paused. Opt-in audio uses a private loop clock
// shared with both visualizations. Switching rigs never restarts the cue.
export class TourMonitor {
  private context?: AudioContext;
  private node?: AudioBufferSourceNode;
  private worker?: Worker;
  private started = 0;
  private generation = 0;
  constructor(
    private readonly bpm: number,
    private readonly duration: number,
    private buffer?: AudioBuffer,
  ) {}
  get active() {
    return !!this.node;
  }
  get loading() {
    return !!this.worker;
  }
  seconds() {
    return this.node ? Math.max(0, this.node.context.currentTime - this.started) : undefined;
  }
  private halt() {
    if (this.node) {
      this.node.stop();
      this.node.disconnect();
      this.node = undefined;
    }
  }
  cancel() {
    this.halt();
    this.generation++;
    this.worker?.terminate();
    this.worker = undefined;
  }
  close() {
    this.cancel();
    void this.context?.close().catch(() => {});
    this.buffer = undefined;
  }
  prepare(ready: () => void, fail: () => void) {
    this.cancel();
    const token = this.generation;
    const context = (this.context ??= new AudioContext());
    const failed = () => {
      if (token === this.generation) {
        this.cancel();
        fail();
      }
    };
    const resume = context.resume();
    const play = () => {
      void resume
        .then(() => {
          if (token === this.generation) ready();
        })
        .catch(failed);
    };
    if (this.buffer) {
      play();
      return;
    }
    void resume.catch(failed);
    const worker = (this.worker = new Worker(new URL('./nightfall.worker.ts', import.meta.url), {
      type: 'module',
    }));
    worker.onmessage = ({ data }: MessageEvent<Float32Array[]>) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      worker.terminate();
      try {
        const out = context.createBuffer(2, data[0].length, DEMO_RATE);
        data.forEach((data, i) => out.getChannelData(i).set(data));
        this.buffer = out;
        play();
      } catch {
        failed();
      }
    };
    worker.onerror = failed;
    worker.postMessage(Math.round(this.bpm));
  }
  loop(start: number, length: number, age: number) {
    this.halt();
    if (!this.buffer || !this.context || length <= 0) return;
    const rate = this.buffer.duration / this.duration;
    if (rate < 0.25 || rate > 4 || start + length > this.duration + 0.0001)
      throw Error('The rehearsal loop is outside this track.');
    const node = this.context.createBufferSource();
    node.buffer = this.buffer;
    node.playbackRate.value = rate;
    node.loop = true;
    node.loopStart = start * rate;
    node.loopEnd = Math.min(this.buffer.duration, (start + length) * rate);
    node.connect(this.context.destination);
    const at = this.context.currentTime;
    node.start(at, (start + (age % length)) * rate);
    this.started = at - (age % length);
    this.node = node;
  }
}
export function canMonitor(showSeconds: number, buffer?: AudioBuffer) {
  const speed = (buffer?.duration ?? NIGHTFALL_LENGTH) / showSeconds;
  return speed >= 0.25 && speed <= 4;
}
