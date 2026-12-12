import { AppSettings, RGB, SceneMeta } from '../types';
import { hexToRgb } from '../engine/math';
import {
  applyPreviewCalibration,
  computePlaylistProgress,
  stepPlaylistTime,
  stepSelectedSceneId,
} from './presets';
import { FrameDispatchSettings } from './transportController';

export interface AnimationEngineLike {
  renderPlaylist(
    t: number,
    sceneDuration: number,
    crossfadeDuration: number
  ): { pixels: RGB[]; currentScene: SceneMeta };
  renderScene(sceneId: string, t: number): RGB[];
}

export interface FrameSources {
  engine: AnimationEngineLike;
  scenes: readonly SceneMeta[];
  sampleScreenFrame: (ledCount: number, smoothing: number, fourSided: boolean) => RGB[];
  sampleAudioFrame: (
    ledCount: number,
    sensitivity: number,
    t: number,
    style: AppSettings['audioStyle']
  ) => RGB[];
}

export interface ResolvedFrame {
  pixels: RGB[];
  title: string | null;
  statusText: string | null;
  progressPercent: number | null;
}

export interface FrameTelemetry {
  fps: number | null;
  title: string | null;
  statusText: string | null;
  progressPercent: number | null;
}

export interface StripPreviewLike {
  render(pixels: RGB[], brightness?: number): void;
}

export interface FrameDispatcherLike {
  dispatchFrame(pixels: RGB[], settings: FrameDispatchSettings): void;
}

export interface AnimationScheduler {
  requestFrame: (callback: (now: number) => void) => number;
  cancelFrame: (id: number) => void;
  now: () => number;
}

export const MAX_FRAME_DELTA_SECONDS = 0.25;

export class FpsCounter {
  private frameCount = 0;
  private lastSampleTime: number;
  private readonly windowMs: number;

  constructor(initialTime: number, windowMs = 1000) {
    this.lastSampleTime = initialTime;
    this.windowMs = windowMs;
  }

  public recordFrame(now: number): number | null {
    this.frameCount++;
    const elapsed = now - this.lastSampleTime;
    if (elapsed >= this.windowMs) {
      const fps = elapsed > 0 ? Math.round((this.frameCount * 1000) / elapsed) : this.frameCount;
      this.frameCount = 0;
      this.lastSampleTime = now;
      return fps;
    }
    return null;
  }

  public reset(now: number): void {
    this.frameCount = 0;
    this.lastSampleTime = now;
  }
}

export function resolveAppFrame(
  settings: AppSettings,
  simulatedTime: number,
  sources: FrameSources
): ResolvedFrame {
  if (settings.activeMode === 'playlist') {
    const res = sources.engine.renderPlaylist(
      simulatedTime,
      settings.sceneDuration,
      settings.crossfadeDuration
    );
    const { sceneIndex, progressRatio } = computePlaylistProgress(
      simulatedTime,
      settings.sceneDuration,
      sources.scenes.length
    );
    return {
      pixels: res.pixels,
      title: res.currentScene.name,
      statusText: `Scene ${sceneIndex + 1} of ${sources.scenes.length}`,
      progressPercent: progressRatio * 100,
    };
  }

  if (settings.activeMode === 'scene') {
    const pixels = sources.engine.renderScene(settings.selectedSceneId, simulatedTime);
    const sceneIndex = sources.scenes.findIndex((s) => s.id === settings.selectedSceneId);
    const found = sceneIndex >= 0 ? sources.scenes[sceneIndex] : null;
    return {
      pixels,
      title: found ? found.name : null,
      statusText: found ? `Scene ${sceneIndex + 1} of ${sources.scenes.length} (Locked)` : null,
      progressPercent: found ? 100 : null,
    };
  }

  if (settings.activeMode === 'solid') {
    const rgb = hexToRgb(settings.solidColor);
    const pixels: RGB[] = new Array(settings.ledCount).fill(rgb);
    return {
      pixels,
      title: `Static Solid Color: ${settings.solidColor.toUpperCase()}`,
      statusText: 'Solid Color Mode',
      progressPercent: 100,
    };
  }

  if (settings.activeMode === 'screen') {
    const pixels = sources.sampleScreenFrame(
      settings.ledCount,
      settings.screenSmoothing,
      settings.fourSidedMonitor
    );
    return {
      pixels,
      title: '🖥️ Screen Edge Ambilight Mirroring',
      statusText: settings.fourSidedMonitor ? '4-Sided Screen Mirror' : '3-Sided Screen Mirror',
      progressPercent: 100,
    };
  }

  if (settings.activeMode === 'audio') {
    const pixels = sources.sampleAudioFrame(
      settings.ledCount,
      settings.audioSensitivity,
      simulatedTime,
      settings.audioStyle
    );
    return {
      pixels,
      title: '🎵 Sound & Music Reactive Visualizer',
      statusText: `Audio Reactive (${settings.audioStyle})`,
      progressPercent: 100,
    };
  }

  return {
    pixels: new Array(settings.ledCount).fill([0, 0, 0] as RGB),
    title: null,
    statusText: null,
    progressPercent: null,
  };
}

export interface FrameLoopOptions {
  settings: AppSettings;
  sources: FrameSources;
  preview: StripPreviewLike;
  transport: FrameDispatcherLike;
  onTelemetry?: (telemetry: FrameTelemetry) => void;
  scheduler?: AnimationScheduler;
  maxDeltaSeconds?: number;
}

const defaultScheduler: AnimationScheduler = {
  requestFrame: (cb) => requestAnimationFrame(cb),
  cancelFrame: (id) => cancelAnimationFrame(id),
  now: () => performance.now(),
};

export class FrameLoopController {
  private readonly settings: AppSettings;
  private readonly sources: FrameSources;
  private readonly preview: StripPreviewLike;
  private readonly transport: FrameDispatcherLike;
  private readonly onTelemetry?: (telemetry: FrameTelemetry) => void;
  private readonly scheduler: AnimationScheduler;
  private readonly maxDeltaSeconds: number;
  private readonly fpsCounter: FpsCounter;

  private isPaused = false;
  private simulatedTime = 0;
  private lastNow: number;
  private rafId: number | null = null;
  private running = false;

  constructor(options: FrameLoopOptions) {
    this.settings = options.settings;
    this.sources = options.sources;
    this.preview = options.preview;
    this.transport = options.transport;
    this.onTelemetry = options.onTelemetry;
    this.scheduler = options.scheduler ?? defaultScheduler;
    this.maxDeltaSeconds =
      typeof options.maxDeltaSeconds === 'number' &&
      Number.isFinite(options.maxDeltaSeconds) &&
      options.maxDeltaSeconds >= 0
        ? options.maxDeltaSeconds
        : MAX_FRAME_DELTA_SECONDS;
    this.lastNow = this.scheduler.now();
    this.fpsCounter = new FpsCounter(this.lastNow);
  }

  public getPaused(): boolean {
    return this.isPaused;
  }

  public setPaused(paused: boolean): boolean {
    this.isPaused = paused;
    return this.isPaused;
  }

  public togglePause(): boolean {
    this.isPaused = !this.isPaused;
    return this.isPaused;
  }

  public getSimulatedTime(): number {
    return this.simulatedTime;
  }

  public setSimulatedTime(timeSeconds: number): void {
    this.simulatedTime = Math.max(0, timeSeconds);
  }

  public stepScene(delta: -1 | 1): { modeChangedToScene: boolean; selectedSceneId: string } {
    if (this.settings.activeMode === 'playlist') {
      this.simulatedTime = stepPlaylistTime(
        this.simulatedTime,
        this.settings.sceneDuration,
        this.sources.scenes.length,
        delta
      );
      return {
        modeChangedToScene: false,
        selectedSceneId: this.settings.selectedSceneId,
      };
    }

    this.settings.selectedSceneId = stepSelectedSceneId(
      this.settings.selectedSceneId,
      this.sources.scenes,
      delta
    );
    return {
      modeChangedToScene: true,
      selectedSceneId: this.settings.selectedSceneId,
    };
  }

  public tick(now: number): ResolvedFrame {
    const delta = Math.min(this.maxDeltaSeconds, Math.max(0, (now - this.lastNow) * 0.001));
    this.lastNow = now;
    if (!this.isPaused) {
      this.simulatedTime += delta;
    }

    const fps = this.fpsCounter.recordFrame(now);
    const frame = resolveAppFrame(this.settings, this.simulatedTime, this.sources);

    const previewPixels = applyPreviewCalibration(
      frame.pixels,
      this.settings.reverseStrip,
      this.settings.startOffset,
      this.settings.whiteBalance
    );
    this.preview.render(previewPixels, this.settings.brightness);
    this.transport.dispatchFrame(frame.pixels, this.settings);

    if (this.onTelemetry) {
      this.onTelemetry({
        fps,
        title: frame.title,
        statusText: frame.statusText,
        progressPercent: frame.progressPercent,
      });
    }

    return frame;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    const now = this.scheduler.now();
    this.lastNow = now;
    this.fpsCounter.reset(now);
    const loop = (timestamp: number) => {
      if (!this.running) return;
      this.rafId = this.scheduler.requestFrame(loop);
      this.tick(timestamp);
    };
    this.rafId = this.scheduler.requestFrame(loop);
  }

  public stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      this.scheduler.cancelFrame(this.rafId);
      this.rafId = null;
    }
  }
}
