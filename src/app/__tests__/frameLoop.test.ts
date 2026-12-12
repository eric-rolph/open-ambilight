import { describe, expect, it, vi } from 'vitest';
import {
  AnimationScheduler,
  FpsCounter,
  FrameLoopController,
  FrameSources,
  FrameTelemetry,
  MAX_FRAME_DELTA_SECONDS,
  resolveAppFrame,
} from '../frameLoop';
import { createDefaultSettings } from '../settings';
import { RGB, SceneMeta } from '../../types';

const SCENES: SceneMeta[] = [
  {
    id: 'nerf_duel',
    name: 'Nerf Dart Dueling Blasters',
    category: 'arcade-action',
    defaultDuration: 24,
    description: 'Blaster duel',
  },
  {
    id: 'mario',
    name: 'Super Mario Bros.',
    category: 'retro-game',
    defaultDuration: 24,
    description: 'Mario run',
  },
];

function createFrameSources(): FrameSources {
  return {
    scenes: SCENES,
    engine: {
      renderPlaylist: vi.fn((t: number, dur: number) => {
        const idx = Math.floor((t % (SCENES.length * dur)) / dur);
        return {
          pixels: [
            [1, 0, 0],
            [0, 1, 0],
          ] as RGB[],
          currentScene: SCENES[idx] ?? SCENES[0],
        };
      }),
      renderScene: vi.fn((): RGB[] => [
        [0, 0, 1],
        [1, 1, 0],
      ]),
    },
    sampleScreenFrame: vi.fn((n: number): RGB[] => new Array(n).fill([0.1, 0.2, 0.3])),
    sampleAudioFrame: vi.fn((n: number): RGB[] => new Array(n).fill([0.9, 0.2, 0.8])),
  };
}

describe('FpsCounter', () => {
  it('emits FPS once the 1000ms window elapses and resets frame count', () => {
    const counter = new FpsCounter(0, 1000);
    expect(counter.recordFrame(200)).toBeNull();
    expect(counter.recordFrame(500)).toBeNull();
    expect(counter.recordFrame(1000)).toBe(3);
    expect(counter.recordFrame(1500)).toBeNull();
    expect(counter.recordFrame(2000)).toBe(2);
  });

  it('scales emitted FPS accurately by the actual elapsed window duration', () => {
    const counter = new FpsCounter(0, 1000);
    // 6 frames spanning 2000ms -> 3 FPS (not 6 FPS)
    expect(counter.recordFrame(100)).toBeNull();
    expect(counter.recordFrame(200)).toBeNull();
    expect(counter.recordFrame(300)).toBeNull();
    expect(counter.recordFrame(400)).toBeNull();
    expect(counter.recordFrame(500)).toBeNull();
    expect(counter.recordFrame(2000)).toBe(3);

    // Background tab resume after 60s with a single frame -> 0 FPS
    expect(counter.recordFrame(62000)).toBe(0);

    // Custom 500ms sampling window: 25 frames in 500ms -> 50 FPS
    const halfSecCounter = new FpsCounter(0, 500);
    for (let i = 1; i < 25; i++) {
      expect(halfSecCounter.recordFrame(i * 20)).toBeNull();
    }
    expect(halfSecCounter.recordFrame(500)).toBe(50);
  });
});

describe('resolveAppFrame', () => {
  it('resolves playlist mode with scene title, counter, and progress percentage', () => {
    const settings = createDefaultSettings();
    settings.activeMode = 'playlist';
    settings.sceneDuration = 20;
    const sources = createFrameSources();

    const frame = resolveAppFrame(settings, 25, sources);
    expect(frame.title).toBe('Super Mario Bros.');
    expect(frame.statusText).toBe('Scene 2 of 2');
    expect(frame.progressPercent).toBeCloseTo(25, 5);
  });

  it('resolves locked scene mode', () => {
    const settings = createDefaultSettings();
    settings.activeMode = 'scene';
    settings.selectedSceneId = 'mario';
    const sources = createFrameSources();

    const frame = resolveAppFrame(settings, 4, sources);
    expect(frame.title).toBe('Super Mario Bros.');
    expect(frame.statusText).toBe('Scene 2 of 2 (Locked)');
    expect(frame.progressPercent).toBe(100);
    expect(sources.engine.renderScene).toHaveBeenCalledWith('mario', 4);
  });

  it('resolves solid color mode across all LEDs', () => {
    const settings = createDefaultSettings();
    settings.activeMode = 'solid';
    settings.ledCount = 4;
    settings.solidColor = '#ff0080';
    const sources = createFrameSources();

    const frame = resolveAppFrame(settings, 0, sources);
    expect(frame.pixels).toHaveLength(4);
    expect(frame.pixels[0][0]).toBeCloseTo(1, 5);
    expect(frame.pixels[0][1]).toBe(0);
    expect(frame.pixels[0][2]).toBeCloseTo(128 / 255, 5);
    expect(frame.title).toBe('Static Solid Color: #FF0080');
    expect(frame.statusText).toBe('Solid Color Mode');
    expect(frame.progressPercent).toBe(100);
  });

  it('resolves 3-sided and 4-sided screen mirroring modes', () => {
    const settings = createDefaultSettings();
    settings.activeMode = 'screen';
    settings.ledCount = 12;
    settings.fourSidedMonitor = false;
    const sources = createFrameSources();

    const three = resolveAppFrame(settings, 1, sources);
    expect(three.pixels).toHaveLength(12);
    expect(three.statusText).toBe('3-Sided Screen Mirror');
    expect(sources.sampleScreenFrame).toHaveBeenCalledWith(12, settings.screenSmoothing, false);

    settings.fourSidedMonitor = true;
    const four = resolveAppFrame(settings, 2, sources);
    expect(four.statusText).toBe('4-Sided Screen Mirror');
  });

  it('resolves audio reactive mode with active visualizer style', () => {
    const settings = createDefaultSettings();
    settings.activeMode = 'audio';
    settings.ledCount = 8;
    settings.audioStyle = 'wave';
    settings.audioSensitivity = 1.5;
    const sources = createFrameSources();

    const frame = resolveAppFrame(settings, 7.5, sources);
    expect(frame.pixels).toHaveLength(8);
    expect(frame.statusText).toBe('Audio Reactive (wave)');
    expect(sources.sampleAudioFrame).toHaveBeenCalledWith(8, 1.5, 7.5, 'wave');
  });
});

describe('FrameLoopController', () => {
  it('advances simulatedTime on tick, freezes time while paused, and applies calibration to preview', () => {
    const settings = createDefaultSettings();
    settings.activeMode = 'playlist';
    settings.sceneDuration = 20;
    settings.brightness = 0.7;
    settings.reverseStrip = true;
    settings.whiteBalance = [0.5, 1.0, 1.0];

    const sources = createFrameSources();
    const preview = { render: vi.fn() };
    const transport = { dispatchFrame: vi.fn() };
    const telemetryEvents: FrameTelemetry[] = [];

    let fakeNow = 1000;
    const scheduler: AnimationScheduler = {
      requestFrame: vi.fn(() => 1),
      cancelFrame: vi.fn(),
      now: () => fakeNow,
    };

    const loop = new FrameLoopController({
      settings,
      sources,
      preview,
      transport,
      onTelemetry: (t) => telemetryEvents.push(t),
      scheduler,
    });

    // Advance 200ms -> simulatedTime = 0.2s (within MAX_FRAME_DELTA_SECONDS)
    loop.tick(1200);
    expect(loop.getSimulatedTime()).toBeCloseTo(0.2, 5);
    // Preview pixels should be reversed and white-balance scaled
    expect(preview.render).toHaveBeenCalledWith(
      [
        [0, 1, 0],
        [0.5, 0, 0],
      ],
      0.7
    );
    // Raw frame pixels go to transport (transport encodes calibration itself)
    expect(transport.dispatchFrame).toHaveBeenCalledWith(
      [
        [1, 0, 0],
        [0, 1, 0],
      ],
      settings
    );
    expect(telemetryEvents[0].fps).toBeNull();

    // Pause freezes simulatedTime while FPS still ticks over 1000ms window
    expect(loop.togglePause()).toBe(true);
    loop.tick(2000);
    expect(loop.getSimulatedTime()).toBeCloseTo(0.2, 5);
    expect(telemetryEvents[1].fps).toBe(2);

    // Resume continues advancing time
    expect(loop.togglePause()).toBe(false);
    loop.tick(2250);
    expect(loop.getSimulatedTime()).toBeCloseTo(0.45, 5);
  });

  it('clamps large background timestamp jumps to MAX_FRAME_DELTA_SECONDS', () => {
    const loop = new FrameLoopController({
      settings: createDefaultSettings(),
      sources: createFrameSources(),
      preview: { render: vi.fn() },
      transport: { dispatchFrame: vi.fn() },
      scheduler: {
        requestFrame: vi.fn(() => 1),
        cancelFrame: vi.fn(),
        now: () => 1000,
      },
    });

    // Simulate returning from a backgrounded tab after 60,000ms
    loop.tick(61000);
    expect(loop.getSimulatedTime()).toBeCloseTo(MAX_FRAME_DELTA_SECONDS, 5);

    // Custom maxDeltaSeconds override is honored
    const customLoop = new FrameLoopController({
      settings: createDefaultSettings(),
      sources: createFrameSources(),
      preview: { render: vi.fn() },
      transport: { dispatchFrame: vi.fn() },
      maxDeltaSeconds: 0.1,
      scheduler: {
        requestFrame: vi.fn(() => 1),
        cancelFrame: vi.fn(),
        now: () => 0,
      },
    });

    customLoop.tick(60000);
    expect(customLoop.getSimulatedTime()).toBeCloseTo(0.1, 5);
  });

  it('steps playlist time in playlist mode and switches selectedSceneId in other modes', () => {
    const settings = createDefaultSettings();
    settings.activeMode = 'playlist';
    settings.sceneDuration = 24;
    const sources = createFrameSources();

    const loop = new FrameLoopController({
      settings,
      sources,
      preview: { render: vi.fn() },
      transport: { dispatchFrame: vi.fn() },
      scheduler: {
        requestFrame: vi.fn(() => 1),
        cancelFrame: vi.fn(),
        now: () => 0,
      },
    });

    const playlistStep = loop.stepScene(1);
    expect(playlistStep.modeChangedToScene).toBe(false);
    expect(loop.getSimulatedTime()).toBe(24);

    settings.activeMode = 'solid';
    settings.selectedSceneId = 'nerf_duel';
    const lockedStep = loop.stepScene(1);
    expect(lockedStep).toEqual({
      modeChangedToScene: true,
      selectedSceneId: 'mario',
    });
    expect(settings.selectedSceneId).toBe('mario');
  });

  it('starts and cancels the requestAnimationFrame loop cleanly', () => {
    const callbacks: Array<(now: number) => void> = [];
    const cancelFrame = vi.fn();
    const scheduler: AnimationScheduler = {
      requestFrame: vi.fn((cb) => {
        callbacks.push(cb);
        return callbacks.length;
      }),
      cancelFrame,
      now: () => 100,
    };

    const preview = { render: vi.fn() };
    const loop = new FrameLoopController({
      settings: createDefaultSettings(),
      sources: createFrameSources(),
      preview,
      transport: { dispatchFrame: vi.fn() },
      scheduler,
    });

    loop.start();
    loop.start(); // idempotent
    expect(callbacks).toHaveLength(1);

    callbacks[0](116);
    expect(preview.render).toHaveBeenCalledTimes(1);
    expect(callbacks).toHaveLength(2);

    loop.stop();
    expect(cancelFrame).toHaveBeenCalledWith(2);

    // Late callback after stop does nothing
    callbacks[1](132);
    expect(preview.render).toHaveBeenCalledTimes(1);
  });
});
