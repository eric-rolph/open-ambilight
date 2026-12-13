import { AudioAnalysisFrame, AudioVisualizerStyle, RGB } from '../types';
import { clamp01, hsvToRgb } from '../engine/math';

export type AudioSourceKind = 'none' | 'mic' | 'system';

export const EMPTY_AUDIO_ANALYSIS: AudioAnalysisFrame = {
  active: false,
  bass: 0,
  mid: 0,
  treble: 0,
  bands5: [0, 0, 0, 0, 0],
  kickOnset: 0,
  snareOnset: 0,
  hihatOnset: 0,
  overall: 0,
  songSection: 'breakdown',
  buildTension: 0,
  dropImpact: 0,
  beatCount: 0,
  bpmEstimate: 120,
};

export interface AgcOnsetState {
  agcPeak: number;
  bassAvg: number;
  midAvg: number;
  trebleAvg: number;
  prevBass: number;
  prevMid: number;
  prevTreble: number;
  kickHold: number;
  snareHold: number;
  hihatHold: number;
  lastKickMs: number;
  lastSnareMs: number;
  // Musical phrase & song-section tracking
  longEnergyAvg: number;
  shortEnergyAvg: number;
  buildTension: number;
  dropImpact: number;
  beatCount: number;
  bpmEstimate: number;
  kickIntervals: number[];
  section: AudioAnalysisFrame['songSection'];
  dropHoldUntilMs: number;
}

export function createAgcOnsetState(): AgcOnsetState {
  return {
    agcPeak: 0.28,
    bassAvg: 0.12,
    midAvg: 0.12,
    trebleAvg: 0.08,
    prevBass: 0,
    prevMid: 0,
    prevTreble: 0,
    kickHold: 0,
    snareHold: 0,
    hihatHold: 0,
    lastKickMs: -1000,
    lastSnareMs: -1000,
    longEnergyAvg: 0.25,
    shortEnergyAvg: 0.25,
    buildTension: 0,
    dropImpact: 0,
    beatCount: 0,
    bpmEstimate: 120,
    kickIntervals: [],
    section: 'verse',
    dropHoldUntilMs: 0,
  };
}

function bandAvg(bins: ArrayLike<number>, start: number, end: number): number {
  const hi = Math.min(bins.length, end);
  const lo = Math.max(0, Math.min(start, hi - 1));
  let sum = 0;
  let count = 0;
  for (let i = lo; i < hi; i++) {
    sum += (bins[i] || 0) / 255;
    count++;
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Pure, testable AGC + spectral-flux onset analyzer.
 * Automatically adapts to quiet (15%) or loud (100%) Spotify playback and extracts
 * crisp kick, snare, and hi-hat transients.
 */
export function analyzeSpectrumBins(
  bins: ArrayLike<number>,
  sensitivity: number,
  state: AgcOnsetState,
  nowMs: number
): AudioAnalysisFrame {
  const n = bins.length;
  if (n === 0) return EMPTY_AUDIO_ANALYSIS;

  // Scale indices proportionally so both 128-bin and 256-bin FFTs work identically
  const scale = n / 256;
  const idx = (b: number) => Math.max(0, Math.min(n, Math.round(b * scale)));

  const rawSub = bandAvg(bins, idx(0), Math.max(2, idx(4)));
  const rawKick = bandAvg(bins, idx(1), Math.max(4, idx(8)));
  const rawSynth = bandAvg(bins, Math.max(4, idx(8)), Math.max(10, idx(22)));
  const rawVocal = bandAvg(bins, Math.max(10, idx(22)), Math.max(24, idx(58)));
  const rawAir = bandAvg(bins, Math.max(24, idx(58)), Math.max(48, idx(145)));

  const rawMax = Math.max(rawSub, rawKick, rawSynth, rawVocal, rawAir);

  // Automatic Gain Control (AGC): tracks recent loudness ceiling with gentle decay
  if (rawMax > state.agcPeak) {
    state.agcPeak = state.agcPeak * 0.65 + rawMax * 0.35;
  } else {
    state.agcPeak = Math.max(0.14, state.agcPeak * 0.994);
  }

  // Noise floor gate so complete silence stays dark
  if (rawMax < 0.018) {
    state.kickHold *= 0.78;
    state.snareHold *= 0.78;
    state.hihatHold *= 0.78;
    state.buildTension *= 0.9;
    state.dropImpact *= 0.85;
    state.section = 'breakdown';
    return {
      active: true,
      bass: 0,
      mid: 0,
      treble: 0,
      bands5: [0, 0, 0, 0, 0],
      kickOnset: state.kickHold,
      snareOnset: state.snareHold,
      hihatOnset: state.hihatHold,
      overall: 0,
      songSection: 'breakdown',
      buildTension: state.buildTension,
      dropImpact: state.dropImpact,
      beatCount: state.beatCount,
      bpmEstimate: state.bpmEstimate,
    };
  }

  const gain = (1.0 / Math.max(0.14, state.agcPeak)) * Math.max(0.25, sensitivity);
  const sub = clamp01(rawSub * gain);
  const bass = clamp01(rawKick * gain);
  const synth = clamp01(rawSynth * gain);
  const mid = clamp01((rawSynth * 0.45 + rawVocal * 0.55) * gain);
  const vocal = clamp01(rawVocal * gain);
  const treble = clamp01(rawAir * gain * 1.15);

  // Rolling baseline per band for adaptive beat detection
  state.bassAvg = state.bassAvg * 0.94 + bass * 0.06;
  state.midAvg = state.midAvg * 0.94 + mid * 0.06;
  state.trebleAvg = state.trebleAvg * 0.93 + treble * 0.07;

  // Spectral flux (positive rising edge) + ratio over rolling average
  const bassFlux = Math.max(0, bass - state.prevBass);
  const midFlux = Math.max(0, mid - state.prevMid);
  const trebleFlux = Math.max(0, treble - state.prevTreble);

  state.prevBass = bass;
  state.prevMid = mid;
  state.prevTreble = treble;

  let kickTrigger = 0;
  if (bass > state.bassAvg * 1.18 + 0.05 && bassFlux > 0.04 && nowMs - state.lastKickMs > 160) {
    kickTrigger = clamp01((bass - state.bassAvg) * 2.2 + bassFlux * 2.0);
    const interval = nowMs - state.lastKickMs;
    if (interval >= 320 && interval <= 950) {
      state.kickIntervals.push(interval);
      if (state.kickIntervals.length > 8) state.kickIntervals.shift();
      const avgMs = state.kickIntervals.reduce((a, b) => a + b, 0) / state.kickIntervals.length;
      const rawBpm = 60000 / avgMs;
      state.bpmEstimate = Math.round(state.bpmEstimate * 0.75 + Math.max(70, Math.min(175, rawBpm)) * 0.25);
    }
    state.beatCount++;
    state.lastKickMs = nowMs;
  }

  let snareTrigger = 0;
  if (mid > state.midAvg * 1.16 + 0.04 && midFlux > 0.035 && nowMs - state.lastSnareMs > 110) {
    snareTrigger = clamp01((mid - state.midAvg) * 2.2 + midFlux * 2.1);
    state.lastSnareMs = nowMs;
  }

  const hihatTrigger =
    treble > state.trebleAvg * 1.15 + 0.03 && trebleFlux > 0.025
      ? clamp01((treble - state.trebleAvg) * 2.5 + trebleFlux * 2.4)
      : 0;

  // Fast attack, musical decay envelopes so beats visibly punch on 10–60 FPS hardware
  state.kickHold = Math.max(kickTrigger, state.kickHold * 0.84);
  state.snareHold = Math.max(snareTrigger, state.snareHold * 0.82);
  state.hihatHold = Math.max(hihatTrigger, state.hihatHold * 0.78);

  const overall = clamp01(bass * 0.45 + mid * 0.35 + treble * 0.2);

  // Song-Section Director: tracks slow (4s) vs fast (0.3s) energy + rising upper-mid tension -> DROP!
  state.longEnergyAvg = state.longEnergyAvg * 0.992 + overall * 0.008;
  state.shortEnergyAvg = state.shortEnergyAvg * 0.88 + overall * 0.12;

  const isRisingMidTreble = mid + treble > bass * 1.15 && (snareTrigger > 0.25 || hihatTrigger > 0.25);
  if (isRisingMidTreble && state.shortEnergyAvg >= state.longEnergyAvg * 0.85) {
    state.buildTension = clamp01(state.buildTension + 0.045);
  } else if (overall > state.longEnergyAvg * 1.15 && bass < 0.45) {
    state.buildTension = clamp01(state.buildTension + 0.02);
  } else {
    state.buildTension = Math.max(0, state.buildTension - 0.015);
  }

  // Detect a massive DROP: sudden bass explosion after build tension OR huge jump over rolling average
  const bassSurge = bass > 0.65 && (kickTrigger > 0.45 || state.shortEnergyAvg > state.longEnergyAvg * 1.32);
  if (bassSurge && (state.buildTension > 0.28 || state.shortEnergyAvg > state.longEnergyAvg * 1.38)) {
    state.dropImpact = 1.0;
    state.buildTension = 0;
    state.section = 'drop';
    state.dropHoldUntilMs = nowMs + 4200;
  } else {
    state.dropImpact *= 0.94;
    if (nowMs < state.dropHoldUntilMs && overall > 0.42) {
      state.section = 'drop';
    } else if (state.buildTension > 0.35) {
      state.section = 'build';
    } else if (overall < Math.max(0.24, state.longEnergyAvg * 0.65)) {
      state.section = 'breakdown';
    } else {
      state.section = 'verse';
    }
  }

  return {
    active: true,
    bass,
    mid,
    treble,
    bands5: [sub, bass, synth, vocal, treble],
    kickOnset: clamp01(state.kickHold),
    snareOnset: clamp01(state.snareHold),
    hihatOnset: clamp01(state.hihatHold),
    overall,
    songSection: state.section,
    buildTension: state.buildTension,
    dropImpact: state.dropImpact,
    beatCount: state.beatCount,
    bpmEstimate: state.bpmEstimate,
  };
}

export class AudioReactiveDriver {
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private stream: MediaStream | null = null;
  private dataArray: Uint8Array | null = null;
  private isActive = false;
  private sourceKind: AudioSourceKind = 'none';
  private beatLevel = 0;
  private waveHistory: RGB[] = [];
  private agcState: AgcOnsetState = createAgcOnsetState();
  private lastAnalysis: AudioAnalysisFrame = EMPTY_AUDIO_ANALYSIS;
  private onStateChange?: (running: boolean, source: AudioSourceKind) => void;

  constructor(onStateChange?: (running: boolean, source: AudioSourceKind) => void) {
    this.onStateChange = onStateChange;
  }

  public setOnStateChange(callback?: (running: boolean, source: AudioSourceKind) => void): void {
    this.onStateChange = callback;
  }

  private attachStream(stream: MediaStream, sourceKind: AudioSourceKind): boolean {
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }
    this.stream = stream;
    this.audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const source = this.audioCtx.createMediaStreamSource(new MediaStream(audioTracks));
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.65;
    source.connect(this.analyser);
    this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
    this.waveHistory = [];
    this.agcState = createAgcOnsetState();
    this.sourceKind = sourceKind;
    this.isActive = true;
    audioTracks[0].onended = () => this.stop();
    this.onStateChange?.(true, sourceKind);
    return true;
  }

  public async start(): Promise<boolean> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      return this.attachStream(stream, 'mic');
    } catch (err) {
      console.warn('Microphone audio permission denied or unavailable:', err);
      this.stop();
      return false;
    }
  }

  /**
   * Capture Windows PC / Spotify Desktop or browser tab audio via getDisplayMedia.
   * For the Windows Spotify desktop app: select "Entire Screen" + check "Also share system audio".
   */
  public async startSystemAudio(): Promise<boolean> {
    try {
      const stream = await (navigator.mediaDevices as any).getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        systemAudio: 'include',
      });
      // Release unneeded video track while retaining the shared system/tab audio track
      stream.getVideoTracks().forEach((t: MediaStreamTrack) => t.stop());
      if (!this.attachStream(stream, 'system')) {
        alert(
          'No audio track was shared! For the Spotify desktop app, pick "Entire Screen" and check "Also share system audio" at the bottom-left of the dialog.'
        );
        this.stop();
        return false;
      }
      return true;
    } catch (err) {
      console.warn('System/tab audio capture cancelled or unavailable:', err);
      this.stop();
      return false;
    }
  }

  public stop(): void {
    const wasActive = this.isActive;
    this.isActive = false;
    this.sourceKind = 'none';
    this.lastAnalysis = EMPTY_AUDIO_ANALYSIS;
    if (this.stream) {
      this.stream.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      this.stream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.analyser = null;
    this.dataArray = null;
    this.waveHistory = [];
    if (wasActive) {
      this.onStateChange?.(false, 'none');
    }
  }

  public getRunning(): boolean {
    return this.isActive;
  }

  public getSourceKind(): AudioSourceKind {
    return this.sourceKind;
  }

  public getLastAnalysis(): AudioAnalysisFrame {
    return this.lastAnalysis;
  }

  /**
   * Samples current FFT bins once per animation frame and computes AGC-normalized
   * 5-band levels + kick/snare/hi-hat onset transients.
   */
  public analyzeFrame(sensitivity = 1.0, nowMs = performance.now()): AudioAnalysisFrame {
    if (!this.isActive || !this.analyser || !this.dataArray) {
      this.lastAnalysis = EMPTY_AUDIO_ANALYSIS;
      return EMPTY_AUDIO_ANALYSIS;
    }
    (this.analyser as any).getByteFrequencyData(this.dataArray);
    this.lastAnalysis = analyzeSpectrumBins(this.dataArray, sensitivity, this.agcState, nowMs);
    this.beatLevel = Math.max(this.lastAnalysis.kickOnset, this.lastAnalysis.bass * 0.75);
    return this.lastAnalysis;
  }

  /**
   * Backwards-compatible helper returning live kick/bass punch (0..1).
   */
  public getBassBeatEnergy(sensitivity = 1.0): number {
    const a = this.analyzeFrame(sensitivity);
    if (!a.active) return 0;
    return clamp01(a.kickOnset * 0.8 + a.bass * 0.35);
  }

  public sampleFrame(
    numLeds: number,
    sensitivity = 1.0,
    t = 0.0,
    style: AudioVisualizerStyle = 'spectrum',
    stripSegments?: number[]
  ): RGB[] {
    const pixels: RGB[] = new Array(numLeds);
    for (let i = 0; i < numLeds; i++) pixels[i] = [0, 0, 0];
    if (!this.isActive || !this.analyser || !this.dataArray) {
      return pixels;
    }

    const analysis = this.analyzeFrame(sensitivity);
    const { bass, mid: midE, treble: treb, bands5 } = analysis;

    if (style === 'bands') {
      const segs =
        stripSegments && stripSegments.length > 0 && stripSegments.reduce((a, b) => a + b, 0) === numLeds
          ? stripSegments
          : [
              Math.floor(numLeds / 5),
              Math.floor(numLeds / 5),
              Math.floor(numLeds / 5),
              Math.floor(numLeds / 5),
              numLeds - 4 * Math.floor(numLeds / 5),
            ];
      const bandColors: RGB[] = [
        [1.0, 0.08, 0.35], // Sub-Bass
        [1.0, 0.45, 0.04], // Kick / Bass
        [0.06, 0.92, 0.48], // Synths / Mids
        [0.05, 0.78, 1.0], // Vocals
        [0.68, 0.35, 1.0], // Treble / Air
      ];

      let offset = 0;
      for (let s = 0; s < segs.length; s++) {
        const len = Math.max(1, segs[s]);
        const bandIdx = Math.min(4, Math.floor((s / Math.max(1, segs.length)) * 5));
        const level = bands5[bandIdx];
        const col = bandColors[bandIdx];
        const fill = level * len;

        for (let i = 0; i < len && offset + i < numLeds; i++) {
          const dist = fill - i;
          const v = dist >= 1 ? 1.0 : dist > 0 ? dist : 0.04;
          const isPeak = dist > -0.8 && dist <= 0.8 && level > 0.12;
          pixels[offset + i] = isPeak
            ? [clamp01(col[0] * 0.6 + 0.4), clamp01(col[1] * 0.6 + 0.4), clamp01(col[2] * 0.6 + 0.4)]
            : [col[0] * v, col[1] * v, col[2] * v];
        }
        offset += len;
      }
      return pixels;
    }

    const mid = Math.floor(numLeds / 2);

    if (style === 'wave') {
      const hue = (0.85 - bass * 0.35 + treb * 0.25 + t * 0.04) % 1.0;
      const energy = clamp01(bass * 0.65 + midE * 0.35 + treb * 0.2);
      const centerColor: RGB = hsvToRgb(hue < 0 ? hue + 1 : hue, 0.95, energy);
      this.waveHistory.unshift(centerColor);
      if (this.waveHistory.length > mid + 1) this.waveHistory.pop();

      for (let i = 0; i < mid; i++) {
        const c = this.waveHistory[i] ?? [0, 0, 0];
        const fade = 1 - (i / Math.max(1, mid)) * 0.45;
        const rgb: RGB = [c[0] * fade, c[1] * fade, c[2] * fade];
        pixels[mid - 1 - i] = rgb;
        if (mid + i < numLeds) pixels[mid + i] = rgb;
      }
      return pixels;
    }

    if (style === 'vu') {
      const level = clamp01(this.beatLevel * 0.75 + midE * 0.4);
      const lit = Math.round(level * mid);
      for (let i = 0; i < lit; i++) {
        const frac = i / Math.max(1, mid);
        const col: RGB =
          frac < 0.55 ? [0.05, 0.92, 0.45] :
          frac < 0.82 ? [0.98, 0.72, 0.08] :
                        [0.98, 0.14, 0.42];
        pixels[mid - 1 - i] = col;
        if (mid + i < numLeds) pixels[mid + i] = col;
      }
      return pixels;
    }

    // Dual-sided frequency spectrum
    const binCount = this.analyser.frequencyBinCount;
    for (let i = 0; i < mid; i++) {
      const binIdx = Math.floor((i / Math.max(1, mid)) * (binCount * 0.6));
      const val = ((this.dataArray[binIdx] || 0) / 255) * sensitivity;
      const hue = (0.75 - (i / Math.max(1, mid)) * 0.75 + t * 0.05) % 1.0;
      const rgb = hsvToRgb(hue, 0.95, clamp01(val));
      const bassFlash = i < 8 ? analysis.kickOnset * 0.85 : 0;
      const r = clamp01(rgb[0] + bassFlash);
      const g = clamp01(rgb[1] + bassFlash * 0.2);
      const b = clamp01(rgb[2] + bassFlash * 0.5);
      pixels[mid - 1 - i] = [r, g, b];
      if (mid + i < numLeds) pixels[mid + i] = [r, g, b];
    }
    return pixels;
  }
}
