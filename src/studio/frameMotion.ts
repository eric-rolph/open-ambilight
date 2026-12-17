import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { CadStageRenderer } from './cadStageRenderer';
import { motionTime, reviewPoint, reviewRange, scoreTime, type ReviewMode } from './frameClock';
import type { CueLoop } from './cadLoop';
import { type Show } from './model';
import { commonRecording } from './pairedFrames';
import { recordingAnalysis } from './nightfallRecording';
import {
  rehearsalPosition,
  type RehearsalCamera,
  type RehearsalRenderer,
  type RehearsalWallMode,
} from './rehearsalRender';
import { recordedWall, rehearsalSignal } from './replayMusic';
import type { MotionRequest, MotionResponse } from './replayMotion';
import type { ScoreRequest, ScoreResponse } from './scoreMotion.worker';
import type { TraceMusicData } from './outputTrace';
import type { PlaybackPair } from './replayFrames';
import type { AudioAnalysisFrame } from '../types';
import type { Frame } from './engine';

type Preview = {
  left: Show;
  draft: Show;
  source: Show;
  input: TraceMusicData;
  sample?: (at: number) => AudioAnalysisFrame;
  renderer: RehearsalRenderer;
  camera: RehearsalCamera;
  wall: RehearsalWallMode;
  mode: ReviewMode;
  report?: number;
  time: number;
  loop: CueLoop;
  speed: number;
  monitor?: AudioBuffer;
  layout(): string;
  paint(
    a: HTMLCanvasElement,
    b: HTMLCanvasElement | undefined,
    at: number,
    signal: string,
    playback?: PlaybackPair,
  ): void;
  progress(text: string): void;
  pause(message?: string): void;
};

// The review owns these canvases and its audio clock. Neither the desk's
// transport nor an output adapter participates in this detached preview.
export class FrameMotion {
  private worker?: Worker;
  private render?: CadStageRenderer;
  private audio?: AudioContext;
  private node?: AudioBufferSourceNode;
  private raf = 0;
  private left = document.createElement('canvas');
  private right = document.createElement('canvas');
  private diff = document.createElement('canvas');

  get active() {
    return !!this.worker;
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.worker?.terminate();
    this.worker = undefined;
    this.onLost = undefined;
    this.node?.stop();
    this.node?.disconnect();
    this.node = undefined;
  }

  dispose() {
    this.stop();
    this.render?.destroy();
    this.render = undefined;
    void this.audio?.close().catch(() => {});
    this.audio = undefined;
  }

  // Draw both sides in the same browser turn. Read back and measure full
  // resolution pixels only for the paused inspector.
  private difference(a: HTMLCanvasElement, b: HTMLCanvasElement) {
    const c = this.diff;
    if (c.width !== a.width || c.height !== a.height) {
      c.width = a.width;
      c.height = a.height;
    }
    const ctx = c.getContext('2d')!;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(a, 0, 0);
    ctx.globalCompositeOperation = 'difference';
    ctx.drawImage(b, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(c, 0, 0);
    ctx.globalAlpha = 0.5;
    ctx.drawImage(c, 0, 0);
    ctx.globalAlpha = 1;
    return c;
  }

  play(p: Preview) {
    this.stop();
    const { left, draft, mode, camera, report, renderer, monitor, speed } = p;
    const range = reviewRange(p.loop, p.time, mode === 'report' ? report : undefined);
    const pose = rehearsalPosition(left, draft, camera, renderer.seat);
    const music = rehearsalSignal(p.source, left, draft, p.input);
    const measured = commonRecording(left, draft);
    const worker = (this.worker =
      mode === 'score'
        ? new Worker(new URL('./scoreMotion.worker.ts', import.meta.url), { type: 'module' })
        : new Worker(new URL('./replayMotion.worker.ts', import.meta.url), { type: 'module' }));
    const current = () => this.worker === worker;
    const fail = (reason: string) => {
      if (current()) p.pause(reason);
    };
    worker.onerror = worker.onmessageerror = () => fail('Could not load the rehearsal worker.');
    let first = true,
      origin: number | undefined,
      requested = -1,
      done = false;
    let sound: AudioContext | undefined;
    // Only one request is in flight. Keep the same score sample we sent
    // to the worker until both sides have been presented.
    let scoreMusic: AudioAnalysisFrame | undefined;
    const now = () => (sound ? sound.currentTime : performance.now() / 1000);
    const request = () => {
      if (!current()) return;
      if (sound && sound.state !== 'running')
        return fail('The monitor stopped. Resume playback or mute the comparison.');
      const clock = motionTime(range, origin === undefined ? 0 : (now() - origin) * speed);
      const at =
        mode === 'score' || mode === 'take'
          ? scoreTime(clock.seconds, range.start, range.end)
          : clock.seconds;
      const pt = reviewPoint(draft, mode, at, range.end, report, false, range.start);
      if (pt.mode !== mode)
        return fail('No history tick in this interval. Choose Take · seek or widen the loop.');
      if (pt.time === requested) {
        if (clock.done) return p.pause();
        this.raf = requestAnimationFrame(advance);
        return;
      }
      done = clock.done;
      requested = pt.time;
      if (mode === 'score') {
        const audio =
          p.sample?.(requested) ?? (measured ? recordingAnalysis(requested, 1) : EMPTY_AUDIO_ANALYSIS);
        scoreMusic = recordedWall(left, draft, music.audio) ? audio : undefined;
        worker.postMessage({
          time: requested,
          audio,
          ...(first && { setup: { left, right: draft } }),
        } satisfies ScoreRequest);
      } else {
        worker.postMessage(
          first
            ? ({
                kind: 'start',
                left,
                right: draft,
                music,
                mode,
                report,
                time: requested,
              } satisfies MotionRequest)
            : ({ kind: 'sample', time: requested } satisfies MotionRequest),
        );
      }
      first = false;
    };
    function advance() {
      try {
        request();
      } catch (e) {
        fail((e as Error).message);
      }
    }
    const present = (data: { time: number; before: Frame; after: Frame }, playback?: PlaybackPair) => {
      const { time, before, after } = data;
      if (time !== requested) throw Error('Comparison times no longer match. Seek again.');
      let a = this.left,
        b = this.right,
        source: string;
      if (pose) {
        this.render ??= new CadStageRenderer(a, b, (reason) => {
          this.render = undefined;
          this.left = document.createElement('canvas');
          this.right = document.createElement('canvas');
          if (this.active) this.onLost?.(reason);
        });
        source = this.render.draw(
          left,
          draft,
          before,
          after,
          pose,
          before.fxTime ?? time,
          true,
          true,
          p.wall,
          playback ? playback.wallMusic : scoreMusic,
        );
      } else {
        const pixels = renderer.pixelPair(left, draft, before, after);
        a = pixels.before;
        b = pixels.after;
        source = pixels.source;
      }
      if (p.layout() === 'diff') p.paint(this.difference(a, b), undefined, time, source, playback);
      else p.paint(a, b, time, source, playback);
      if (!current()) return;
      if (origin === undefined) {
        origin = now();
        if (sound && monitor) {
          const node = (this.node = sound.createBufferSource());
          const scale = monitor.duration / p.source.duration;
          node.buffer = monitor;
          node.playbackRate.value = scale * speed;
          node.loop = range.repeat;
          node.loopStart = range.start * scale;
          node.loopEnd = range.end * scale;
          node.connect(sound.destination);
          node.start(origin, range.at * scale);
          if (!range.repeat) node.stop(origin + (range.end - range.at) / speed);
        }
      }
      if (done) return p.pause();
      this.raf = requestAnimationFrame(advance);
    };
    this.onLost = fail;
    worker.onmessage = ({ data }: MessageEvent<MotionResponse | ScoreResponse>) => {
      if (!current()) return;
      if ('error' in data) return fail(data.error);
      if ('progress' in data)
        return p.progress(
          'Replaying ' + data.progress.done.toLocaleString() + ' / ' + data.progress.total.toLocaleString(),
        );
      try {
        if ('pair' in data) present(data.pair, data.pair);
        else present(data);
      } catch (e) {
        fail((e as Error).message);
      }
    };
    if (monitor) {
      sound = this.audio ??= new AudioContext();
      void sound
        .resume()
        .then(advance)
        .catch(() => fail('Monitor unavailable. Mute the comparison and retry.'));
    } else advance();
  }
  private onLost?: (reason: string) => void;
}
