import { describe, expect, it, vi } from 'vitest';
import {
  AudioCaptureLike,
  CaptureController,
  ScreenCaptureLike,
} from '../captureController';
import { AudioVisualizerStyle, RGB } from '../../types';

function createMocks() {
  let screenRunning = false;
  let audioRunning = false;
  let onScreenChange: ((running: boolean) => void) | undefined;
  let onAudioChange: ((running: boolean) => void) | undefined;

  const setScreenRunning = (next: boolean) => {
    const prev = screenRunning;
    screenRunning = next;
    if (prev !== next) {
      onScreenChange?.(next);
    }
  };

  const setAudioRunning = (next: boolean) => {
    const prev = audioRunning;
    audioRunning = next;
    if (prev !== next) {
      onAudioChange?.(next);
    }
  };

  const screen: ScreenCaptureLike = {
    start: vi.fn(async () => {
      setScreenRunning(true);
      return true;
    }),
    stop: vi.fn(() => {
      setScreenRunning(false);
    }),
    getRunning: () => screenRunning,
    setOnStateChange: vi.fn((cb?: (running: boolean) => void) => {
      onScreenChange = cb;
    }),
    sampleFrame: vi.fn((numLeds: number): RGB[] => new Array(numLeds).fill([0.2, 0.4, 0.6])),
  };

  const audio: AudioCaptureLike = {
    start: vi.fn(async () => {
      setAudioRunning(true);
      return true;
    }),
    startSystemAudio: vi.fn(async () => {
      setAudioRunning(true);
      return true;
    }),
    stop: vi.fn(() => {
      setAudioRunning(false);
    }),
    getRunning: () => audioRunning,
    setOnStateChange: vi.fn((cb?: (running: boolean) => void) => {
      onAudioChange = cb;
    }),
    sampleFrame: vi.fn((numLeds: number): RGB[] => new Array(numLeds).fill([0.8, 0.1, 0.5])),
  };

  return {
    screen,
    audio,
    triggerScreenTrackEnded: () => screen.stop(),
    triggerAudioTrackEnded: () => audio.stop(),
  };
}

describe('CaptureController', () => {
  it('toggles screen capture start and stop cleanly', async () => {
    const { screen, audio } = createMocks();
    const controller = new CaptureController(screen, audio);

    expect(controller.isScreenRunning()).toBe(false);
    expect(await controller.toggleScreenCapture()).toBe(true);
    expect(controller.isScreenRunning()).toBe(true);
    expect(screen.start).toHaveBeenCalledTimes(1);

    expect(await controller.toggleScreenCapture()).toBe(false);
    expect(controller.isScreenRunning()).toBe(false);
    expect(screen.stop).toHaveBeenCalledTimes(1);
  });

  it('returns false when screen capture start is cancelled or denied', async () => {
    const { screen, audio } = createMocks();
    vi.mocked(screen.start).mockResolvedValueOnce(false);
    const controller = new CaptureController(screen, audio);

    expect(await controller.toggleScreenCapture()).toBe(false);
    expect(controller.isScreenRunning()).toBe(false);
  });

  it('toggles microphone audio capture and restarts cleanly for system audio', async () => {
    const { screen, audio } = createMocks();
    const controller = new CaptureController(screen, audio);

    expect(await controller.toggleMicrophoneAudio()).toBe(true);
    expect(audio.start).toHaveBeenCalledTimes(1);

    // Switching to system audio stops active microphone session first
    expect(await controller.startSystemAudioCapture()).toBe(true);
    expect(audio.stop).toHaveBeenCalledTimes(1);
    expect(audio.startSystemAudio).toHaveBeenCalledTimes(1);

    // Toggling mic while running stops active audio session
    expect(await controller.toggleMicrophoneAudio()).toBe(false);
    expect(audio.stop).toHaveBeenCalledTimes(2);
  });

  it('forwards screen and audio sampling parameters accurately', () => {
    const { screen, audio } = createMocks();
    const controller = new CaptureController(screen, audio);

    const screenPixels = controller.sampleScreenFrame(60, 0.4, true);
    expect(screenPixels).toHaveLength(60);
    expect(screen.sampleFrame).toHaveBeenCalledWith(60, 0.4, true);

    const style: AudioVisualizerStyle = 'vu';
    const audioPixels = controller.sampleAudioFrame(45, 1.8, 12.5, style);
    expect(audioPixels).toHaveLength(45);
    expect(audio.sampleFrame).toHaveBeenCalledWith(45, 1.8, 12.5, 'vu');
  });

  it('catches rejected start() and startSystemAudio() and calls stop() cleanly', async () => {
    const { screen, audio } = createMocks();
    const controller = new CaptureController(screen, audio);

    vi.mocked(screen.start).mockRejectedValueOnce(new Error('Permission dismissed'));
    expect(await controller.toggleScreenCapture()).toBe(false);
    expect(screen.stop).toHaveBeenCalledTimes(1);
    expect(controller.isScreenRunning()).toBe(false);

    vi.mocked(audio.start).mockRejectedValueOnce(new Error('Mic denied'));
    expect(await controller.toggleMicrophoneAudio()).toBe(false);
    expect(audio.stop).toHaveBeenCalledTimes(1);
    expect(controller.isAudioRunning()).toBe(false);

    vi.mocked(audio.startSystemAudio).mockRejectedValueOnce(new Error('No tab audio'));
    expect(await controller.startSystemAudioCapture()).toBe(false);
    expect(audio.stop).toHaveBeenCalledTimes(2);
    expect(controller.isAudioRunning()).toBe(false);
  });

  it('cleans up active microphone session when switching to system audio fails', async () => {
    const { screen, audio } = createMocks();
    const controller = new CaptureController(screen, audio);

    expect(await controller.toggleMicrophoneAudio()).toBe(true);
    expect(controller.isAudioRunning()).toBe(true);

    vi.mocked(audio.startSystemAudio).mockRejectedValueOnce(new Error('Tab share cancelled'));
    expect(await controller.startSystemAudioCapture()).toBe(false);
    expect(audio.stop).toHaveBeenCalledTimes(2); // once before switch, once in catch cleanup
    expect(controller.isAudioRunning()).toBe(false);
  });

  it('guards against concurrent toggleScreenCapture and audio capture calls', async () => {
    const { screen, audio } = createMocks();
    let resolveScreen!: (value: boolean) => void;
    let resolveAudio!: (value: boolean) => void;

    vi.mocked(screen.start).mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveScreen = resolve;
        })
    );
    vi.mocked(audio.start).mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveAudio = resolve;
        })
    );

    const controller = new CaptureController(screen, audio);

    const firstScreen = controller.toggleScreenCapture();
    const secondScreen = controller.toggleScreenCapture();
    expect(screen.start).toHaveBeenCalledTimes(1);
    expect(await secondScreen).toBe(false);

    resolveScreen(false);
    expect(await firstScreen).toBe(false);

    // Guard resets in finally so subsequent calls proceed
    expect(await controller.toggleScreenCapture()).toBe(true);
    expect(screen.start).toHaveBeenCalledTimes(2);

    const firstAudio = controller.toggleMicrophoneAudio();
    const concurrentSystem = controller.startSystemAudioCapture();
    expect(audio.start).toHaveBeenCalledTimes(1);
    expect(audio.startSystemAudio).not.toHaveBeenCalled();
    expect(await concurrentSystem).toBe(false);

    resolveAudio(false);
    expect(await firstAudio).toBe(false);

    // Guard resets in finally so subsequent calls proceed
    expect(await controller.startSystemAudioCapture()).toBe(true);
    expect(audio.startSystemAudio).toHaveBeenCalledTimes(1);
  });

  it('propagates native track onended stop notifications to registered state listeners', async () => {
    const { screen, audio, triggerScreenTrackEnded, triggerAudioTrackEnded } = createMocks();
    const onScreenChange = vi.fn();
    const onAudioChange = vi.fn();

    const controller = new CaptureController(screen, audio);
    controller.setOnScreenStateChange(onScreenChange);
    controller.setOnAudioStateChange(onAudioChange);

    expect(await controller.toggleScreenCapture()).toBe(true);
    expect(onScreenChange).toHaveBeenLastCalledWith(true);

    // Simulate browser native "Stop sharing" firing track.onended -> driver.stop()
    triggerScreenTrackEnded();
    expect(controller.isScreenRunning()).toBe(false);
    expect(onScreenChange).toHaveBeenLastCalledWith(false);

    expect(await controller.toggleMicrophoneAudio()).toBe(true);
    expect(onAudioChange).toHaveBeenLastCalledWith(true);

    triggerAudioTrackEnded();
    expect(controller.isAudioRunning()).toBe(false);
    expect(onAudioChange).toHaveBeenLastCalledWith(false);
  });
});
