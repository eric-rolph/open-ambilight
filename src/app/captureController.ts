import { AudioVisualizerStyle, RGB } from '../types';

export interface ScreenCaptureLike {
  start(): Promise<boolean>;
  stop(): void;
  getRunning(): boolean;
  setOnStateChange?(callback?: (running: boolean) => void): void;
  sampleFrame(numLeds: number, smoothingAlpha?: number, fourSides?: boolean): RGB[];
}

export interface AudioCaptureLike {
  start(): Promise<boolean>;
  startSystemAudio(): Promise<boolean>;
  stop(): void;
  getRunning(): boolean;
  setOnStateChange?(callback?: (running: boolean) => void): void;
  sampleFrame(
    numLeds: number,
    sensitivity?: number,
    t?: number,
    style?: AudioVisualizerStyle
  ): RGB[];
}

export interface CaptureStateCallbacks {
  onScreenStateChange?: (running: boolean) => void;
  onAudioStateChange?: (running: boolean) => void;
}

export class CaptureController {
  private readonly screenDriver: ScreenCaptureLike;
  private readonly audioDriver: AudioCaptureLike;
  private isTogglingScreen = false;
  private isTogglingAudio = false;
  private onScreenStateChange?: (running: boolean) => void;
  private onAudioStateChange?: (running: boolean) => void;

  constructor(
    screenDriver: ScreenCaptureLike,
    audioDriver: AudioCaptureLike,
    callbacks?: CaptureStateCallbacks
  ) {
    this.screenDriver = screenDriver;
    this.audioDriver = audioDriver;
    this.onScreenStateChange = callbacks?.onScreenStateChange;
    this.onAudioStateChange = callbacks?.onAudioStateChange;

    this.screenDriver.setOnStateChange?.((running) => {
      this.onScreenStateChange?.(running);
    });
    this.audioDriver.setOnStateChange?.((running) => {
      this.onAudioStateChange?.(running);
    });
  }

  public setOnScreenStateChange(callback?: (running: boolean) => void): void {
    this.onScreenStateChange = callback;
  }

  public setOnAudioStateChange(callback?: (running: boolean) => void): void {
    this.onAudioStateChange = callback;
  }

  public isScreenRunning(): boolean {
    return this.screenDriver.getRunning();
  }

  public isAudioRunning(): boolean {
    return this.audioDriver.getRunning();
  }

  public async toggleScreenCapture(): Promise<boolean> {
    if (this.isTogglingScreen) {
      return this.screenDriver.getRunning();
    }
    this.isTogglingScreen = true;
    try {
      if (this.screenDriver.getRunning()) {
        this.screenDriver.stop();
        return false;
      }
      const started = await this.screenDriver.start();
      return started && this.screenDriver.getRunning();
    } catch {
      this.screenDriver.stop();
      return false;
    } finally {
      this.isTogglingScreen = false;
    }
  }

  public async toggleMicrophoneAudio(): Promise<boolean> {
    if (this.isTogglingAudio) {
      return this.audioDriver.getRunning();
    }
    this.isTogglingAudio = true;
    try {
      if (this.audioDriver.getRunning()) {
        this.audioDriver.stop();
        return false;
      }
      const started = await this.audioDriver.start();
      return started && this.audioDriver.getRunning();
    } catch {
      this.audioDriver.stop();
      return false;
    } finally {
      this.isTogglingAudio = false;
    }
  }

  public async startSystemAudioCapture(): Promise<boolean> {
    if (this.isTogglingAudio) {
      return this.audioDriver.getRunning();
    }
    this.isTogglingAudio = true;
    try {
      if (this.audioDriver.getRunning()) {
        this.audioDriver.stop();
      }
      const started = await this.audioDriver.startSystemAudio();
      return started && this.audioDriver.getRunning();
    } catch {
      this.audioDriver.stop();
      return false;
    } finally {
      this.isTogglingAudio = false;
    }
  }

  public sampleScreenFrame(ledCount: number, smoothing: number, fourSided: boolean): RGB[] {
    return this.screenDriver.sampleFrame(ledCount, smoothing, fourSided);
  }

  public sampleAudioFrame(
    ledCount: number,
    sensitivity: number,
    t: number,
    style: AudioVisualizerStyle
  ): RGB[] {
    return this.audioDriver.sampleFrame(ledCount, sensitivity, t, style);
  }
}
