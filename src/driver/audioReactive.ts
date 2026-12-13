import { AudioAnalysisFrame, AudioVisualizerStyle, RGB } from '../types';
import { clamp01, hsvToRgb } from '../engine/math';

export type AudioSourceKind = 'none' | 'mic' | 'system' | 'demo' | 'bridge';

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
  beatPhase: 0,
  barBeat: 0,
  barCount: 0,
  dominantPitch: 0.5,
  spectralCentroid: 0.4,
  silenceSec: 0,
};

export interface AgcOnsetState {
  agcPeak: number;
  bassAvg: number;
  midAvg: number;
  trebleAvg: number;
  // Adaptive per-band noise floors & dynamic peaks (eliminates mic rumble & loud-EDM pinning!)
  bassFloor: number;
  midFloor: number;
  trebleFloor: number;
  rawBassAvg: number;
  rawMidAvg: number;
  rawTrebleAvg: number;
  prevRawBass: number;
  prevRawMid: number;
  prevRawTreble: number;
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
  // PLL Beat-Grid Clock & Section Hysteresis (v5.0 Touring DSP)
  pllPhase: number; // 0..1 continuous phase-locked beat position
  barBeat: number; // 0..3 beat in current 4/4 bar
  barCount: number;
  lastAnalyzeMs: number;
  section: AudioAnalysisFrame['songSection'];
  sectionHoldUntilMs: number;
  dropHoldUntilMs: number;
  // Synesthesia pitch, timbre & inter-track afterglow
  smoothPitch: number;
  smoothCentroid: number;
  silenceStartMs: number | null;
}

export function createAgcOnsetState(): AgcOnsetState {
  return {
    agcPeak: 0.28,
    bassAvg: 0.12,
    midAvg: 0.12,
    trebleAvg: 0.08,
    bassFloor: 0.02,
    midFloor: 0.02,
    trebleFloor: 0.01,
    rawBassAvg: 0.1,
    rawMidAvg: 0.08,
    rawTrebleAvg: 0.05,
    prevRawBass: 0,
    prevRawMid: 0,
    prevRawTreble: 0,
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
    pllPhase: 0,
    barBeat: 0,
    barCount: 0,
    lastAnalyzeMs: 0,
    section: 'verse',
    sectionHoldUntilMs: 0,
    dropHoldUntilMs: 0,
    smoothPitch: 0.5,
    smoothCentroid: 0.4,
    silenceStartMs: null,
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

  // Exclude bin 0 (DC offset / sub-audible mic rumble) from kick calculation
  const rawSub = bandAvg(bins, Math.max(1, idx(1)), Math.max(3, idx(4)));
  const rawKick = bandAvg(bins, Math.max(1, idx(1)), Math.max(4, idx(8)));
  const rawSynth = bandAvg(bins, Math.max(4, idx(8)), Math.max(10, idx(22)));
  const rawVocal = bandAvg(bins, Math.max(10, idx(22)), Math.max(24, idx(58)));
  const rawAir = bandAvg(bins, Math.max(24, idx(58)), Math.max(48, idx(145)));
  const rawMid = rawSynth * 0.45 + rawVocal * 0.55;

  const rawMax = Math.max(rawSub, rawKick, rawSynth, rawVocal, rawAir);

  // Advance PLL Beat-Grid Clock continuously (stays locked even during brief drum dropouts!)
  const dtMs = state.lastAnalyzeMs > 0 ? Math.max(0, Math.min(120, nowMs - state.lastAnalyzeMs)) : 16.6;
  state.lastAnalyzeMs = nowMs;
  const beatPeriodMs = 60000 / Math.max(68, Math.min(180, state.bpmEstimate));
  state.pllPhase += dtMs / beatPeriodMs;
  if (state.pllPhase >= 1.0) {
    const wraps = Math.floor(state.pllPhase);
    state.pllPhase -= wraps;
    state.barBeat = (state.barBeat + wraps) % 4;
    if (state.barBeat === 0) state.barCount += wraps;
  }

  // Noise floor gate so complete silence triggers smooth Track-End Afterglow
  if (rawMax < 0.015) {
    state.kickHold *= 0.78;
    state.snareHold *= 0.78;
    state.hihatHold *= 0.78;
    state.buildTension *= 0.9;
    state.dropImpact *= 0.85;
    state.section = 'breakdown';
    if (state.silenceStartMs === null) state.silenceStartMs = nowMs;
    const silenceSec = Math.max(0, (nowMs - state.silenceStartMs) * 0.001);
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
      beatPhase: state.pllPhase,
      barBeat: state.barBeat,
      barCount: state.barCount,
      dominantPitch: state.smoothPitch,
      spectralCentroid: state.smoothCentroid,
      silenceSec,
    };
  }
  state.silenceStartMs = null;

  // Adaptive per-band noise floor tracker (drops fast to valleys, creeps slowly up to steady room hum)
  // This strips out constant mic/PC-fan low-end rumble so beats actually pump 0% -> 100%!
  state.bassFloor = rawKick < state.bassFloor ? state.bassFloor * 0.75 + rawKick * 0.25 : state.bassFloor * 0.992 + rawKick * 0.008;
  state.midFloor = rawMid < state.midFloor ? state.midFloor * 0.75 + rawMid * 0.25 : state.midFloor * 0.992 + rawMid * 0.008;
  state.trebleFloor = rawAir < state.trebleFloor ? state.trebleFloor * 0.75 + rawAir * 0.25 : state.trebleFloor * 0.992 + rawAir * 0.008;

  // Floor-subtracted dynamic band energies (never deadlocked by constant background hum!)
  const dynSub = Math.max(0, rawSub - state.bassFloor * 0.72);
  const dynBass = Math.max(0, rawKick - state.bassFloor * 0.72);
  const dynSynth = Math.max(0, rawSynth - state.midFloor * 0.65);
  const dynVocal = Math.max(0, rawVocal - state.midFloor * 0.65);
  const dynMid = Math.max(0, rawMid - state.midFloor * 0.65);
  const dynTreble = Math.max(0, rawAir - state.trebleFloor * 0.65);

  const dynMax = Math.max(dynSub, dynBass, dynSynth, dynVocal, dynTreble);

  // Automatic Gain Control (AGC) on dynamic signal above the room floor
  if (dynMax > state.agcPeak) {
    state.agcPeak = state.agcPeak * 0.55 + dynMax * 0.45;
  } else {
    state.agcPeak = Math.max(0.06, state.agcPeak * 0.992);
  }

  const sens = Math.max(0.25, sensitivity);
  const gain = (1.0 / Math.max(0.06, state.agcPeak)) * sens;

  const sub = clamp01(dynSub * gain);
  const bass = clamp01(dynBass * gain);
  const synth = clamp01(dynSynth * gain);
  const mid = clamp01(dynMid * gain);
  const vocal = clamp01(dynVocal * gain);
  const treble = clamp01(dynTreble * gain * 1.15);

  // UNCLAMPED pre-AGC rolling averages & spectral flux for deadlock-free onset detection!
  state.rawBassAvg = state.rawBassAvg * 0.92 + dynBass * 0.08;
  state.rawMidAvg = state.rawMidAvg * 0.92 + dynMid * 0.08;
  state.rawTrebleAvg = state.rawTrebleAvg * 0.91 + dynTreble * 0.09;

  const rawBassFlux = Math.max(0, dynBass - state.prevRawBass);
  const rawMidFlux = Math.max(0, dynMid - state.prevRawMid);
  const rawTrebleFlux = Math.max(0, dynTreble - state.prevRawTreble);

  state.prevRawBass = dynBass;
  state.prevRawMid = dynMid;
  state.prevRawTreble = dynTreble;

  state.bassAvg = state.bassAvg * 0.92 + bass * 0.08;
  state.midAvg = state.midAvg * 0.92 + mid * 0.08;
  state.trebleAvg = state.trebleAvg * 0.91 + treble * 0.09;

  let kickTrigger = 0;
  const kickRatio = dynBass / Math.max(0.015, state.rawBassAvg);
  if (kickRatio > 1.14 && rawBassFlux > state.rawBassAvg * 0.055 && nowMs - state.lastKickMs > 240) {
    kickTrigger = clamp01((kickRatio - 1.05) * 1.55 * sens + (rawBassFlux / Math.max(0.02, state.rawBassAvg)) * 1.2);
    const interval = nowMs - state.lastKickMs;
    if (interval >= 320 && interval <= 950) {
      state.kickIntervals.push(interval);
      if (state.kickIntervals.length > 8) state.kickIntervals.shift();
      const avgMs = state.kickIntervals.reduce((a, b) => a + b, 0) / state.kickIntervals.length;
      const rawBpm = 60000 / avgMs;
      state.bpmEstimate = Math.round(state.bpmEstimate * 0.7 + Math.max(70, Math.min(175, rawBpm)) * 0.3);
    }
    state.beatCount++;
    state.lastKickMs = nowMs;
    // PLL Phase Correction: pull beat clock gently toward exact downbeat (0.0) on each kick transient!
    const phaseErr = state.pllPhase > 0.5 ? state.pllPhase - 1.0 : state.pllPhase;
    state.pllPhase = (state.pllPhase - phaseErr * 0.45 + 1.0) % 1.0;
    if (Math.abs(phaseErr) > 0.25 && phaseErr > 0) {
      state.barBeat = (state.barBeat + 1) % 4;
      if (state.barBeat === 0) state.barCount++;
    }
  }

  let snareTrigger = 0;
  const snareRatio = dynMid / Math.max(0.012, state.rawMidAvg);
  if (snareRatio > 1.15 && rawMidFlux > state.rawMidAvg * 0.06 && nowMs - state.lastSnareMs > 140) {
    snareTrigger = clamp01((snareRatio - 1.05) * 1.6 * sens + (rawMidFlux / Math.max(0.02, state.rawMidAvg)) * 1.3);
    state.lastSnareMs = nowMs;
  }

  const trebleRatio = dynTreble / Math.max(0.01, state.rawTrebleAvg);
  const hihatTrigger =
    trebleRatio > 1.16 && rawTrebleFlux > state.rawTrebleAvg * 0.06
      ? clamp01((trebleRatio - 1.06) * 1.7 * sens)
      : 0;

  // Fast attack, musical decay envelopes so beats visibly punch on 10–60 FPS hardware
  state.kickHold = Math.max(kickTrigger, state.kickHold * 0.84);
  state.snareHold = Math.max(snareTrigger, state.snareHold * 0.82);
  state.hihatHold = Math.max(hihatTrigger, state.hihatHold * 0.78);

  const overall = clamp01(bass * 0.45 + mid * 0.35 + treble * 0.2);

  // Song-Section Director: tracks slow (4s) vs fast (0.3s) energy + rising upper-mid tension -> DROP!
  state.longEnergyAvg = state.longEnergyAvg * 0.992 + overall * 0.008;
  state.shortEnergyAvg = state.shortEnergyAvg * 0.88 + overall * 0.12;

  const isRisingMidTreble = (snareTrigger > 0.25 || hihatTrigger > 0.25) && mid + treble > bass * 0.95;
  if (isRisingMidTreble && state.shortEnergyAvg >= state.longEnergyAvg * 0.82) {
    state.buildTension = clamp01(state.buildTension + 0.065);
  } else if (overall > state.longEnergyAvg * 1.12 && bass < 0.52) {
    state.buildTension = clamp01(state.buildTension + 0.025);
  } else {
    state.buildTension = Math.max(0, state.buildTension - 0.014);
  }

  // Detect a massive DROP: sudden bass explosion after build tension OR huge jump over rolling average
  const bassSurge =
    (kickTrigger > 0.42 && bass > 0.55) ||
    (bass > 0.65 && state.shortEnergyAvg > state.longEnergyAvg * 1.28);
  if (bassSurge && (state.buildTension > 0.24 || state.shortEnergyAvg > state.longEnergyAvg * 1.32)) {
    state.dropImpact = 1.0;
    state.buildTension = 0;
    state.section = 'drop';
    state.barBeat = 0; // Align musical bar 1 cleanly to the DROP downbeat!
    state.pllPhase = 0;
    state.dropHoldUntilMs = nowMs + 4200;
    state.sectionHoldUntilMs = nowMs + 2400;
  } else {
    state.dropImpact *= 0.94;
    let candidateSection: AudioAnalysisFrame['songSection'];
    if (nowMs < state.dropHoldUntilMs && overall > 0.38) {
      candidateSection = 'drop';
    } else if (state.buildTension > 0.3) {
      candidateSection = 'build';
    } else if (overall < Math.max(0.22, state.longEnergyAvg * 0.65)) {
      candidateSection = 'breakdown';
    } else {
      candidateSection = 'verse';
    }
    // Section Hysteresis: prevent jittery mid-bar flicker between non-drop sections!
    if (candidateSection !== state.section) {
      if (candidateSection === 'build' || nowMs >= state.sectionHoldUntilMs) {
        state.section = candidateSection;
        state.sectionHoldUntilMs = nowMs + 1400;
      }
    }
  }

  // Pitch-Tracking Synesthesia: dominant melodic peak (log-scaled 170Hz..3.2kHz) + spectral centroid!
  const melLo = Math.max(2, idx(3));
  const melHi = Math.min(n - 1, Math.max(melLo + 4, idx(76)));
  let peakBin = melLo;
  let peakVal = 0;
  let weightedSum = 0;
  let magSum = 0;
  const centHi = Math.min(n, Math.max(melHi, idx(140)));
  for (let b = 1; b < centHi; b++) {
    const v = (bins[b] || 0) / 255;
    weightedSum += b * v;
    magSum += v;
    if (b >= melLo && b <= melHi) {
      // Gently weight upper harmonics slightly lower so fundamental synth/vocal note wins
      const score = v * (1.0 - ((b - melLo) / Math.max(1, melHi - melLo)) * 0.22);
      if (score > peakVal) {
        peakVal = score;
        peakBin = b;
      }
    }
  }
  if (peakVal > 0.06) {
    const logPos =
      (Math.log2(peakBin) - Math.log2(melLo)) / Math.max(0.1, Math.log2(melHi) - Math.log2(melLo));
    state.smoothPitch = state.smoothPitch * 0.78 + clamp01(logPos) * 0.22;
  }
  const rawCent = magSum > 0.02 ? weightedSum / (magSum * Math.max(1, centHi * 0.55)) : 0.4;
  state.smoothCentroid = state.smoothCentroid * 0.85 + clamp01(rawCent) * 0.15;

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
    beatPhase: state.pllPhase,
    barBeat: state.barBeat,
    barCount: state.barCount,
    dominantPitch: state.smoothPitch,
    spectralCentroid: state.smoothCentroid,
    silenceSec: 0,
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
  private lastError = '';
  private demoBins: Uint8Array | null = null;
  private onStateChange?: (running: boolean, source: AudioSourceKind) => void;

  constructor(onStateChange?: (running: boolean, source: AudioSourceKind) => void) {
    this.onStateChange = onStateChange;
  }

  public setOnStateChange(callback?: (running: boolean, source: AudioSourceKind) => void): void {
    this.onStateChange = callback;
  }

  public getLastError(): string {
    return this.lastError;
  }

  private async attachStream(stream: MediaStream, sourceKind: AudioSourceKind): Promise<boolean> {
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      stream.getTracks().forEach((t) => t.stop());
      this.lastError =
        'No audio track was shared. Pick "Entire Screen" and check "Also share system audio" at the bottom-left.';
      return false;
    }
    this.stream = stream;
    this.audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    if (this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume();
      } catch {
        // ignore resume error
      }
    }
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
    this.lastError = '';
    audioTracks[0].onended = () => this.stop();
    this.onStateChange?.(true, sourceKind);
    return true;
  }

  public async start(): Promise<boolean> {
    this.lastError = '';
    if (!navigator.mediaDevices?.getUserMedia) {
      this.lastError = 'Microphone capture is not available in this browser view.';
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false,
      });
      return await this.attachStream(stream, 'mic');
    } catch (err: any) {
      const name = err?.name || 'Error';
      this.lastError =
        name === 'NotAllowedError'
          ? 'Microphone permission was denied.'
          : `Microphone unavailable (${err?.message || name}).`;
      console.warn('Microphone audio permission denied or unavailable:', err);
      this.stop();
      return false;
    }
  }

  /**
   * Capture Windows PC / Spotify Desktop or browser tab audio via getDisplayMedia.
   * Falls back cleanly to plain constraints if a browser rejects systemAudio hints,
   * and optionally falls back to Microphone if embedded webview blocks getDisplayMedia.
   */
  public async startSystemAudio(allowMicFallback = true): Promise<boolean> {
    this.lastError = '';
    const md = navigator.mediaDevices as any;
    if (!md || typeof md.getDisplayMedia !== 'function') {
      if (allowMicFallback) {
        const micOk = await this.start();
        if (micOk) {
          this.lastError = 'Embedded browser blocked PC screen-audio picker — using Mic/Input instead. Open in Chrome/Edge for direct digital Spotify capture.';
          return true;
        }
      }
      this.lastError =
        'PC/Spotify screen-audio capture requires Chrome or Edge (blocked in embedded browser tabs). Open https://eric-rolph.github.io/open-ambilight/ in Chrome/Edge, or use Sim Beat!';
      return false;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await md.getDisplayMedia({
          video: true,
          audio: true,
          systemAudio: 'include',
        });
      } catch (firstErr: any) {
        // Retry with minimal standard constraints if browser rejects non-standard systemAudio key
        if (firstErr?.name === 'TypeError' || firstErr?.name === 'OverconstrainedError') {
          stream = await md.getDisplayMedia({ video: true, audio: true });
        } else {
          throw firstErr;
        }
      }

      // Release unneeded video track while retaining the shared system/tab audio track
      stream.getVideoTracks().forEach((t: MediaStreamTrack) => t.stop());
      const ok = await this.attachStream(stream, 'system');
      if (!ok) {
        this.stop();
        return false;
      }
      return true;
    } catch (err: any) {
      const name = err?.name || 'Error';
      const msg = err?.message || name;
      console.warn('System/tab audio capture failed:', err);

      // In embedded Electron/webview tabs, getDisplayMedia throws NotSupportedError / "Not supported"
      const isUnsupported =
        name === 'NotSupportedError' ||
        /not supported/i.test(msg) ||
        /not implemented/i.test(msg);

      if (isUnsupported && allowMicFallback) {
        const micOk = await this.start();
        if (micOk) {
          this.lastError =
            'This embedded tab blocks PC screen-audio capture — switched to Mic/Input! Open in Chrome or Edge for direct digital Spotify audio.';
          return true;
        }
      }

      this.lastError =
        name === 'NotAllowedError'
          ? 'Screen/Spotify audio picker was cancelled or blocked by this browser. Open in Chrome/Edge (pick Entire Screen + check "Also share system audio") or click 🥁 Sim Beat!'
          : `PC/Spotify audio unavailable (${msg}). Open in Chrome/Edge for direct Spotify capture or click 🥁 Sim Beat!`;
      this.stop();
      return false;
    }
  }

  /**
   * Built-in 128 BPM concert beat simulator (Verse -> Build-Up -> Drop) so Beat FX &
   * all 32,256 Red Rocks looks can be tested anywhere with zero browser permissions.
   */
  public startDemoBeat(): boolean {
    this.stop();
    this.demoBins = new Uint8Array(256);
    this.dataArray = this.demoBins;
    this.agcState = createAgcOnsetState();
    this.sourceKind = 'demo';
    this.isActive = true;
    this.lastError = '';
    this.onStateChange?.(true, 'demo');
    return true;
  }

  /**
   * Enable zero-popup pure digital PC audio streamed from bridge.py GET /api/audio.
   */
  public startBridgeAudio(): boolean {
    this.stop();
    this.demoBins = new Uint8Array(256);
    this.dataArray = this.demoBins;
    this.agcState = createAgcOnsetState();
    this.sourceKind = 'bridge';
    this.isActive = true;
    this.lastError = '';
    this.onStateChange?.(true, 'bridge');
    return true;
  }

  public feedBridgeBins(bins: number[]): void {
    if (this.sourceKind !== 'bridge' || !this.demoBins || bins.length === 0) return;
    const len = Math.min(this.demoBins.length, bins.length);
    for (let i = 0; i < len; i++) {
      this.demoBins[i] = Math.max(0, Math.min(255, Math.round(bins[i])));
    }
  }

  private fillDemoSpectrum(nowMs: number): void {
    if (!this.demoBins) return;
    const t = nowMs * 0.001;
    const beat = (t * 128) / 60; // 128 BPM
    const beatFrac = beat % 1;
    const bar = Math.floor(beat / 4) % 16; // 16-bar musical cycle: 0..7 verse, 8..11 build, 12..15 drop
    const isBuild = bar >= 8 && bar < 12;
    const isDrop = bar >= 12;

    const kickEnv = Math.exp(-beatFrac * (isDrop ? 5.5 : 7.5)) * (isDrop ? 1.0 : isBuild ? 0.35 : 0.72);
    const snareBeat = isBuild ? (beat * (bar >= 10 ? 4 : 2)) % 1 : ((beat + 1) % 2) / 2;
    const snareEnv =
      isBuild
        ? Math.exp(-snareBeat * 7.0) * (0.55 + ((bar - 8) / 4) * 0.45)
        : Math.exp(-Math.min(snareBeat, 1 - snareBeat) * 14.0) * (isDrop ? 0.95 : 0.65);
    const hihatFrac = (beat * 2) % 1;
    const hihatEnv = Math.exp(-hihatFrac * 10.0) * (isDrop ? 0.9 : isBuild ? 0.85 : 0.45);
    const vocalWave = 0.35 + 0.35 * Math.sin(t * 2.1) + 0.2 * Math.sin(t * 5.3);

    for (let i = 0; i < 256; i++) {
      let v = 0.05;
      if (i < 8) v = kickEnv * 0.95;
      else if (i < 22) v = kickEnv * 0.4 + vocalWave * (isDrop ? 0.8 : 0.45);
      else if (i < 58) v = snareEnv * 0.85 + vocalWave * 0.45;
      else if (i < 145) v = hihatEnv * 0.82 + (isBuild ? 0.25 : 0.05);
      this.demoBins[i] = Math.max(0, Math.min(255, Math.round(v * 255)));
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
    this.demoBins = null;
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
    if (!this.isActive || !this.dataArray) {
      this.lastAnalysis = EMPTY_AUDIO_ANALYSIS;
      return EMPTY_AUDIO_ANALYSIS;
    }
    if (this.sourceKind === 'demo') {
      this.fillDemoSpectrum(nowMs);
    } else if (this.sourceKind === 'bridge') {
      // dataArray already populated by feedBridgeBins()
    } else if (this.analyser) {
      (this.analyser as any).getByteFrequencyData(this.dataArray);
    } else {
      return EMPTY_AUDIO_ANALYSIS;
    }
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
    if (!this.isActive || !this.dataArray) {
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
    const binCount = this.dataArray.length;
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
