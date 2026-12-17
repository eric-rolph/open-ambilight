import {
  analyzeSpectrumBins,
  AudioReactiveDriver,
  createAgcOnsetState,
  EMPTY_AUDIO_ANALYSIS,
} from '../driver/audioReactive';
import { BridgeClientDriver } from '../driver/bridgeClient';
import type { AudioAnalysisFrame } from '../types';
import { DEMO_RATE, NIGHTFALL_LENGTH, Nightfall, SYNTH_STUDY } from './nightfall';
import { PCInput } from './pcAudio';
import { identifyAudio } from './audioIdentity';
import type { PlayerPlan } from './playerPackage';
import { PLAYER_AUDIO_BINS } from './playerAudio';
import { snapshotProbe } from './playerRenderer';
import type { SoundCloudTrack } from './soundCloudTrack';

export type StudioSource = 'demo' | 'file' | 'mic' | 'system' | 'bridge' | 'spotify';
export const isLauncher = () => globalThis.location?.origin === 'http://127.0.0.1:5191';

type RecordingSpec = {
  url: string;
  title: string;
  duration: number;
  bpm: number;
  offset: number;
  sha256: string;
  playing: boolean;
  peaks: Float32Array;
  analysis?: (seconds: number, sensitivity: number) => AudioAnalysisFrame;
};
type Recording = {
  spec: RecordingSpec;
  cancel: AbortController;
  pending: boolean;
  buffer?: AudioBuffer;
};

const PEAK_COUNT = 1024;
const titles = {
  demo: SYNTH_STUDY,
  file: 'Local track',
  mic: 'Microphone',
  system: 'PC audio',
  bridge: 'Bridge input',
  spotify: 'Spotify Desktop',
};
const now = () => performance.now() / 1000;

// The silent demo never creates an AudioContext. Its overview follows the score envelopes.
function scorePeaks(score: Nightfall): Float32Array {
  return Float32Array.from({ length: PEAK_COUNT }, (_, i) => {
    const a = score.analysis((i * NIGHTFALL_LENGTH) / PEAK_COUNT, 1);
    return Math.min(1, 0.04 + a.overall * 0.8 + a.kickOnset * 0.21 + a.bands5[0] * 0.15);
  });
}

// Preserve peaks across every channel, even if stereo inputs are out of phase.
// Periodically yield to keep drawing and cue output responsive during a large import.
async function filePeaks(buffer: AudioBuffer, cancelled: () => boolean): Promise<Float32Array> {
  const peaks = new Float32Array(PEAK_COUNT);
  let max = 0,
    since = performance.now();
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < PEAK_COUNT; i++) {
      const from = Math.floor((i * channel.length) / PEAK_COUNT);
      const end = Math.max(from + 1, Math.floor(((i + 1) * channel.length) / PEAK_COUNT));
      let peak = peaks[i];
      for (let j = from; j < end; j++) peak = Math.max(peak, Math.abs(channel[j]));
      peaks[i] = peak;
      max = Math.max(max, peak);
      if (performance.now() - since > 8) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (cancelled()) return peaks;
        since = performance.now();
      }
    }
  }
  if (max > 0) for (let i = 0; i < peaks.length; i++) peaks[i] /= max;
  return peaks;
}

function openContext() {
  if (typeof AudioContext === 'undefined') throw new Error('Audio playback requires Web Audio support.');
  return new AudioContext();
}

// An automatic transition may not have a fresh activation. Some browsers keep
// resume() pending until the next gesture. Hand control back to GO instead of
// starting the discarded attempt later or waiting forever in the standby state.
async function resumeForPlay(context: AudioContext) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const started = await Promise.race([
      context.resume().then(() => context.state === 'running'),
      new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => resolve(false), 2000);
      }),
    ]);
    return started;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/** Playback output is downstream of the FFT, so muting monitors never cuts the light show. */
class Playback {
  readonly gain: GainNode;
  readonly analyser: AnalyserNode;
  readonly spectrum = new Uint8Array(256);
  buffer?: AudioBuffer;
  node?: AudioBufferSourceNode;

  constructor(readonly context: AudioContext) {
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = this.spectrum.length * 2;
    this.analyser.smoothingTimeConstant = 0.5;
    this.gain = context.createGain();
    this.analyser.connect(this.gain).connect(context.destination);
  }

  start(offset: number, loop: boolean, muted: boolean, loopEnd?: number) {
    this.stop();
    if (!this.buffer) return;
    this.node = this.context.createBufferSource();
    this.node.buffer = this.buffer;
    this.node.loop = loop;
    if (loopEnd !== undefined) this.node.loopEnd = loopEnd;
    this.gain.gain.cancelScheduledValues(this.context.currentTime);
    this.gain.gain.value = muted ? 0 : 1;
    this.node.connect(this.analyser);
    this.node.start(0, offset);
  }

  stop() {
    this.node?.stop();
    this.node?.disconnect();
    this.node = undefined;
  }

  close() {
    this.stop();
    void this.context.close().catch(() => {});
  }
}

/** One transport for rehearsal, local tracks and live FFT feeds. All public times are seconds. */
export class StudioAudio {
  private score = new Nightfall();
  private clockTrack = false;
  private snapshot?: {
    mode: PlayerPlan['mode'];
    beatSha256?: string;
    bins?: Uint8Array;
    gain: number;
    probe?: ReturnType<typeof snapshotProbe>;
    bpm: number;
    offset: number;
  };
  get playerTrack() {
    return this.snapshot;
  }
  private picked?: File;
  get pickedFile() {
    return this.picked;
  }
  get silentClock() {
    return this.clockTrack;
  }
  private mix?: Worker;
  private recording?: Recording;
  /** The selected score's identity even before decoding. Only pickedFile
   * identifies an actual verified recording for exports and relinking. */
  get recordingHash() {
    return this.recording?.spec.sha256;
  }
  private playback?: Playback;
  private driver?: AudioReactiveDriver;
  private pc?: PCInput;
  private heardAt = -Infinity;
  private readonly bridge = new BridgeClientDriver();
  private bridgeUrl = 'http://localhost:8080';
  private nextPoll = 0;
  private bridgeLastSeen = 0;
  // Uncompressed dynamics for the director, before the level follower normalizes quiet passages.
  meter?: ArrayLike<number>;
  get inputStatus() {
    if (this.seekable) return this.title;
    const label = titles[this.source];
    if (!this.playing) return label + ' · Paused';
    if (this.pc?.interrupted) return label + ' · Sharing muted';
    return label + (performance.now() - this.heardAt > 1250 ? ' · Waiting for sound' : ' · Listening');
  }
  get gridOffset() {
    return this.beatOffset;
  }
  restoreGrid(bpm: number, offset: number) {
    if (this.source === 'file') {
      this.override = 0;
      this.adoptGrid(bpm, offset);
    }
  }
  get fileBuffer() {
    return this.source === 'file' ? this.recording?.buffer ?? this.playback?.buffer : undefined;
  }

  private revision = 0;
  private agc = createAgcOnsetState();
  private last = EMPTY_AUDIO_ANALYSIS;
  private position = 0;
  private length = NIGHTFALL_LENGTH;
  private started = now();
  private repeat = true;
  private override = 0;
  private beatOffset = 0;
  private taps: number[] = [];

  source: StudioSource = 'demo';
  title = titles.demo;
  peaks: Float32Array = scorePeaks(this.score);
  sensitivity = 1;
  private stream?: SoundCloudTrack;
  private running = true;
  get playing() {
    return this.stream?.playing ?? this.running;
  }
  set playing(playing: boolean) {
    this.running = playing;
  }
  get streaming() {
    return !!this.stream;
  }
  /** A streaming widget supplies a clock only. Never treat it as a decoded recording or Nightfall. */
  attachStream(stream: SoundCloudTrack) {
    if (!this.clockTrack || this.snapshot || this.stream) throw Error('Open the concert clock first.');
    stream.seek(this.time);
    stream.loop = this.repeat;
    this.stream = stream;
    this.muted = false;
  }
  muted = true;
  loading = false;

  constructor(private readonly onError: (message: string) => void = () => {}) {}

  get seekable() {
    return this.source === 'demo' || this.source === 'file';
  }
  get duration() {
    return this.length;
  }

  setLiveDuration(seconds: number, position?: number) {
    if (
      this.seekable ||
      (seconds === this.length && position === undefined) ||
      !Number.isFinite(seconds) ||
      seconds < 1
    )
      return;
    this.position =
      position === undefined ? this.time % seconds : Math.min(seconds - 0.001, Math.max(0, position));
    this.started = this.clock();
    this.length = seconds;
  }
  get bpm() {
    if (this.clockTrack) return this.override;
    return this.source === 'demo' ? this.score.bpm : this.override || this.last.bpmEstimate;
  }
  get manualTempo() {
    return this.source === 'demo' || !!this.override;
  }
  get loop() {
    return this.repeat;
  }
  set loop(enabled: boolean) {
    if (this.stream) this.stream.loop = enabled;
    this.position = this.time;
    this.started = this.clock();
    this.repeat = enabled;
    if (this.playback?.node) this.playback.node.loop = enabled;
  }

  private clock() {
    // Buffered music uses the DAC-bound audio clock. Silent and captured sources use monotonic time.
    return this.playback?.node ? this.playback.context.currentTime : now();
  }

  get time() {
    return this.stream?.time ?? this.positionAt(this.clock());
  }

  // Only the silent demonstration runs on the display clock. A delayed
  // callback must not stretch a sweep and then rush its next frame. Once
  // playback starts the audio context remains the timing authority.
  frameTime(timestampMs: number) {
    return (this.recording || (this.source === 'demo' && !this.silentClock)) && !this.playback?.node
      ? this.positionAt(timestampMs / 1000)
      : this.time;
  }

  private positionAt(seconds: number) {
    if (!this.playing) return this.position;
    const t = this.position + Math.max(0, seconds - this.started);
    return this.repeat ? t % this.duration : Math.min(t, this.duration);
  }

  /** Select a new source atomically. Older pickers and decodes cannot replace a newer selection. */
  async select(source: StudioSource, input?: File | string): Promise<boolean> {
    return this.open(source, input, false);
  }

  /** Start a scored recording immediately. Background decoding belongs to the
   * recording, not a play request, so pause and seek never cancel it. */
  startRecording(spec: RecordingSpec): Promise<boolean> {
    this.pause();
    this.release();
    this.picked = undefined;
    this.source = 'file';
    this.clockTrack = false;
    this.title = spec.title;
    this.position = 0;
    this.length = spec.duration;
    this.peaks = spec.peaks;
    this.taps = [];
    this.restoreGrid(spec.bpm, spec.offset);
    this.last = EMPTY_AUDIO_ANALYSIS;
    this.agc = createAgcOnsetState();
    this.repeat = this.muted = true;
    this.recording = { spec, cancel: new AbortController(), pending: false };
    if (spec.playing) this.start();
    return this.loadRecording(this.recording);
  }

  private async loadRecording(recording: Recording) {
    const { spec, cancel } = recording;
    recording.pending = true;
    try {
      const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(45000)]);
      const response = await fetch(spec.url, { signal });
      if (!response.ok) throw Error('Audio unavailable.');
      const bytes = await response.arrayBuffer();
      signal.throwIfAborted();
      const file = new File([bytes], spec.title + '.mp3', { type: 'audio/mpeg', lastModified: 0 });
      const id = await identifyAudio(file, bytes, signal);
      signal.throwIfAborted();
      if (id.sha256 !== spec.sha256) throw Error('Unexpected recording.');
      // No output device or autoplay permission needed until the speaker is clicked.
      const context = new OfflineAudioContext(2, 1, 48000);
      const buffer = await context.decodeAudioData(bytes);
      signal.throwIfAborted();
      if (!Number.isFinite(buffer.duration) || Math.abs(buffer.duration - spec.duration) > 0.1)
        throw Error('Unexpected recording length.');
      const peaks = await filePeaks(buffer, () => signal.aborted);
      signal.throwIfAborted();
      this.peaks = peaks;
      this.picked = file;
      recording.buffer = buffer;
      this.joinRecording();
      return true;
    } catch {
      if (!cancel.signal.aborted) {
        this.muted = true;
        this.onError(spec.title + ' audio unavailable. Lights continue. Click the speaker to retry.');
      }
      return false;
    } finally {
      recording.pending = false;
    }
  }

  /** Decoding and speaker activation can finish in either order. Join at
   * the live position, including any intervening seeks or loop points. */
  private joinRecording() {
    const output = this.playback;
    if (!output || output.node || !this.recording?.buffer || this.muted) return;
    output.buffer = this.recording.buffer;
    if (!this.playing || output.context.state !== 'running') return;
    this.position = this.time;
    if (this.position >= this.duration) this.pause();
    else this.start();
  }

  private async enableRecording(output: Playback, recording: Recording) {
    if (!recording.pending && !recording.buffer) void this.loadRecording(recording);
    if (output.context.state !== 'running') {
      const resumed = await resumeForPlay(output.context);
      if (output !== this.playback || this.muted) return;
      if (!resumed) {
        this.setMuted(true);
        this.onError('Allow audio playback in this tab to listen.');
        return;
      }
    }
    this.joinRecording();
  }

  private async spectrum(source: StudioSource, url: string, opening = false) {
    if (!isLauncher()) return null;
    if (source !== 'spotify') return this.bridge.fetchAudioSpectrum(url);
    try {
      const response = await fetch('http://127.0.0.1:5192/api/spotify', {
        method: 'POST',
        headers: { 'X-Studio-Input': 'spotify' },
        cache: 'no-store',
        signal: AbortSignal.timeout(opening ? 6500 : 500),
      });
      if (!response.ok) return null;
      const result = await response.json();
      if (!Array.isArray(result.bins)) return null;
      return {
        active: result.active === true,
        bins: result.bins as number[],
        device: titles.spotify,
        error: String(result.error || ''),
      };
    } catch {
      return null;
    }
  }

  private async open(
    source: StudioSource,
    input: File | string | undefined,
    resume: boolean,
  ): Promise<boolean> {
    const request = ++this.revision;
    const stale = () => request !== this.revision;
    this.loading = true;
    let playback: Playback | undefined;
    let driver: AudioReactiveDriver | undefined;
    let pc: PCInput | undefined;
    let title = titles[source];
    let peaks: Float32Array = new Float32Array();
    const bridgeUrl = typeof input === 'string' && input.trim() ? input.trim() : this.bridgeUrl;
    try {
      if (source === 'file') {
        if (!input || typeof input === 'string') throw new Error('Choose a local audio file first.');
        playback = new Playback(openContext());
        // Resume in the initiating gesture, before the asynchronous file read and decode.
        await playback.context.resume();
        if (stale()) return false;
        const data = await input.arrayBuffer();
        if (stale()) return false;
        await identifyAudio(input, data);
        if (stale()) return false;
        try {
          playback.buffer = await playback.context.decodeAudioData(data);
        } catch {
          throw new Error(
            'Could not decode this track. Try a WAV, MP3 or another browser-supported audio format.',
          );
        }
        if (stale()) return false;
        if (playback.buffer.duration < 1 || playback.buffer.duration > 86400)
          throw Error('Select a track between one second and 24 hours long.');
        peaks = await filePeaks(playback.buffer, stale);
        title = input.name;
      } else if (source === 'demo') {
        peaks = scorePeaks(this.score);
      } else if (source === 'system') {
        pc = await PCInput.open();
      } else {
        driver = new AudioReactiveDriver();
        if (source === 'bridge' || source === 'spotify') {
          if (!isLauncher())
            throw Error('This input needs the Windows launcher. Use PC audio to share music here.');
          const probe = await this.spectrum(source, bridgeUrl, true);
          if (source === 'spotify' && !probe)
            throw Error('Use the Studio Windows launcher to enable Spotify Desktop input.');
          if (!probe?.active || probe.bins.length !== 256)
            throw new Error(probe?.error || 'No audio received. Check the bridge address and input.');
          title = probe.device || title;
          driver.startBridgeAudio();
          driver.feedBridgeBins(probe.bins);
        } else {
          if (source !== 'mic' || !(await driver.start()))
            throw Error(driver.getLastError() || 'Unsupported music source.');
        }
      }
      if (stale()) return false;
      this.release();
      this.source = source;
      this.clockTrack = false;
      this.picked = source === 'file' && typeof input === 'object' ? input : undefined;
      this.heardAt = -Infinity;
      this.pc = pc;
      pc = undefined;
      this.meter = undefined;
      this.title = title;
      this.peaks = peaks;
      this.length = playback?.buffer?.duration ?? (resume ? this.length : NIGHTFALL_LENGTH);
      this.playback = playback;
      this.driver = driver;
      playback = undefined;
      driver = undefined;
      if (source === 'bridge' || source === 'spotify') {
        this.bridgeUrl = bridgeUrl;
        this.nextPoll = this.bridgeLastSeen = performance.now();
      }
      if (!resume) {
        this.override = this.beatOffset = this.position = 0;
        this.taps = [];
      }
      this.muted = source !== 'file';
      this.last = EMPTY_AUDIO_ANALYSIS;
      this.agc = createAgcOnsetState();
      this.start();
      return true;
    } catch (error) {
      if (!stale()) this.onError(error instanceof Error ? error.message : 'Audio input unavailable.');
      return false;
    } finally {
      driver?.stop();
      pc?.close();
      playback?.close();
      if (!stale()) this.loading = false;
    }
  }

  /** A checked player snapshot has no monitor audio. Keep its spectrum in this
   * session so the timeline and Director can use it through successive edits. */
  usePlayerTrack({ show, mode, audio, sensitivity }: PlayerPlan, bins: Uint8Array) {
    const recording = audio === 'recording';
    const probe = recording ? snapshotProbe(show, bins, sensitivity) : undefined;
    this.pause();
    this.release();
    this.picked = undefined;
    this.source = 'demo';
    this.muted = true;
    this.clockTrack = audio !== 'nightfall';
    this.title = recording ? 'Recorded analysis' : this.clockTrack ? 'Show clock' : titles.demo;
    this.position = 0;
    this.repeat = false;
    this.length = this.clockTrack ? show.duration : NIGHTFALL_LENGTH;
    this.last = EMPTY_AUDIO_ANALYSIS;
    this.taps = [];
    this.sensitivity = sensitivity;
    this.override = 0;
    this.setBpm(show.bpm);
    this.beatOffset = show.beatOffset ?? 0;
    this.snapshot = {
      mode,
      beatSha256: show.beatSha256,
      bins: recording ? bins : undefined,
      gain: sensitivity,
      probe,
      bpm: this.override,
      offset: this.beatOffset,
    };
    this.peaks = this.clockTrack ? new Float32Array(PEAK_COUNT) : scorePeaks(this.score);
    if (recording) {
      // Draw a summary of the spectrum in the ruler. Bound the cost even for multi-hour files.
      const frames = bins.length / PLAYER_AUDIO_BINS;
      const stride = Math.max(1, Math.floor(frames / (PEAK_COUNT * 16)));
      for (let i = 0; i < frames; i += stride) {
        let energy = 0;
        const start = i * PLAYER_AUDIO_BINS;
        for (let k = 0; k < 64; k++) energy += bins[start + k] ** 2;
        const x = Math.floor((i * PEAK_COUNT) / frames);
        this.peaks[x] = Math.max(this.peaks[x], Math.sqrt(energy / 64) / 255);
      }
    }
  }

  clearPlayerTrack() {
    if (!this.snapshot) return;
    this.pause();
    this.release();
    this.clockTrack = false;
    this.position = this.override = this.beatOffset = 0;
    this.title = titles.demo;
    this.length = NIGHTFALL_LENGTH;
    this.peaks = scorePeaks(this.score);
    this.muted = true;
  }

  /** Prepare a detached deck. Decoding never starts a monitor or changes the main transport. */
  async standby(
    source: 'demo' | 'file' | 'clock',
    duration: number,
    bpm: number,
    offset: number,
    file?: File,
  ) {
    this.pause();
    this.release();
    this.repeat = false;
    this.position = 0;
    this.muted = true;
    this.clockTrack = source === 'clock';
    this.picked = undefined;
    this.source = source === 'file' ? 'file' : 'demo';
    this.title = source === 'clock' ? 'Show clock' : titles[source];
    this.override = this.beatOffset = 0;
    this.taps = [];
    this.last = EMPTY_AUDIO_ANALYSIS;
    this.agc = createAgcOnsetState();
    this.peaks = new Float32Array();
    if (source === 'file') {
      if (!file) throw Error('Relink this song to a music file.');
      const revision = this.revision;
      const output = new Playback(openContext());
      this.playback = output;
      this.loading = true;
      try {
        const data = await file.arrayBuffer();
        if (this.revision !== revision) throw Error('Cancelled');
        await identifyAudio(file, data);
        if (this.revision !== revision) throw Error('Cancelled');
        output.buffer = await output.context.decodeAudioData(data);
        if (this.revision !== revision) throw Error('Cancelled');
        if (Math.abs(output.buffer.duration - duration) > 0.1)
          throw Error(
            'Audio length differs from the cue list. Relink the original music or generate a new score.',
          );
        const peaks = await filePeaks(output.buffer, () => this.revision !== revision);
        if (this.revision !== revision) throw Error('Cancelled');
        this.peaks = peaks;
        this.length = output.buffer.duration;
        this.picked = file;
        this.title = file.name;
        this.adoptGrid(bpm, offset);
      } catch (error) {
        if (this.playback === output) this.release();
        throw error;
      } finally {
        if (this.revision === revision) this.loading = false;
      }
    } else {
      this.setBpm(bpm);
      this.length = this.clockTrack ? duration : NIGHTFALL_LENGTH;
      if (this.clockTrack) this.beatOffset = Number.isFinite(offset) ? offset : 0;
      else this.peaks = scorePeaks(this.score);
    }
  }

  private start() {
    if (this.position >= this.duration) this.position = 0;
    if (this.recording && this.playback?.context.state !== 'running') this.playback?.stop();
    else this.playback?.start(this.position, this.repeat, this.muted, this.recording?.spec.duration);
    this.started = this.clock();
    this.playing = true;
  }

  /** Wait for audio permission before starting the decoded demo at the
   * requested time. The speaker still joins at the current preview time. */
  async playRecordingAt(seconds: number, current: () => boolean) {
    const buffer = this.recording?.buffer;
    if (!buffer || !Number.isFinite(seconds) || seconds < 0 || seconds >= this.duration) return false;
    const output = this.playback ??= new Playback(openContext());
    const request = this.revision;
    if (output.context.state !== 'running' && !(await resumeForPlay(output.context)))
      throw Error('Allow audio in this tab to hear the recording.');
    if (output !== this.playback || request !== this.revision || !current()) return false;
    this.pause();
    this.seek(seconds);
    output.buffer = buffer;
    this.muted = false;
    this.start();
    return true;
  }

  async play() {
    if (this.playing || this.loading) return;
    if (this.recording) {
      this.start();
      if (!this.muted && this.playback && this.playback.context.state !== 'running')
        void this.enableRecording(this.playback, this.recording);
      return;
    }
    if (this.source === 'file' && !this.fileBuffer) return;
    if (this.stream) return this.stream.play();
    if (!this.seekable) return this.open(this.source, this.bridgeUrl, true);
    if (this.playback && this.playback.context.state !== 'running') {
      const request = this.revision;
      const resumed = await resumeForPlay(this.playback.context);
      if (request !== this.revision || this.playing) return;
      if (!resumed) {
        this.onError('Playback blocked. Allow audio in this tab and press Play or GO again.');
        return;
      }
    }
    this.start();
  }

  pause() {
    this.revision++;
    this.loading = false;
    this.position = this.time;
    this.stream?.pause();
    this.playing = false;
    this.playback?.stop();
    this.driver?.stop();
    this.driver = undefined;
    this.pc?.close();
    this.pc = undefined;
    this.meter = undefined;
    if (!this.seekable) this.last = EMPTY_AUDIO_ANALYSIS;
  }

  seek(seconds: number) {
    if (!this.seekable || !Number.isFinite(seconds)) return;
    if (this.stream) return this.stream.seek(seconds);
    this.position = Math.min(this.duration, Math.max(0, seconds));
    this.agc = createAgcOnsetState();
    this.last = EMPTY_AUDIO_ANALYSIS;
    if (!this.playing) return;
    if (this.position === this.duration && !this.repeat) {
      this.started = this.clock();
      this.pause();
    } else {
      this.start();
    }
  }

  private mixDemo() {
    const output = this.playback!;
    this.mix?.terminate();
    const worker = new Worker(new URL('./nightfall.worker.ts', import.meta.url), { type: 'module' });
    this.mix = worker;
    worker.onmessage = ({ data }: MessageEvent<Float32Array[]>) => {
      if (worker !== this.mix) return;
      worker.terminate();
      this.mix = undefined;
      output.buffer = output.context.createBuffer(2, data[0].length, DEMO_RATE);
      data.forEach((channel, i) => output.buffer!.getChannelData(i).set(channel));
      this.position = this.time;
      if (this.playing) this.start();
    };
    worker.onerror = () => {
      if (worker !== this.mix) return;
      worker.terminate();
      this.mix = undefined;
      this.muted = true;
      this.onError('Could not mix ' + SYNTH_STUDY + '. Silent rehearsal is still available.');
    };
    worker.postMessage(this.score.bpm);
  }

  setMuted(muted: boolean) {
    if (this.stream) {
      this.stream.setMuted(muted);
      this.muted = muted;
      return;
    }
    if (
      this.clockTrack ||
      !this.seekable ||
      muted === this.muted ||
      (this.source === 'file' && !this.fileBuffer && !this.recording)
    )
      return;
    try {
      if (!this.playback) this.playback = new Playback(openContext());
      const output = this.playback;
      if (!muted && this.recording) {
        this.muted = false;
        void this.enableRecording(output, this.recording);
      } else if (!muted && output.context.state !== 'running') {
        void output.context.resume().catch(() => {
          if (output !== this.playback) return;
          this.setMuted(true);
          this.onError('Allow audio playback in this tab to listen.');
        });
      }
      if (!muted && !output.buffer && !this.mix && !this.recording) this.mixDemo();
      output.gain.gain.setTargetAtTime(muted ? 0 : 1, output.context.currentTime, 0.008);
      this.muted = muted;
    } catch {
      this.onError('Unable to enable playback in this browser.');
    }
  }

  /** A scanned beat grid has its own pickup and often a fractional rate. Preserve a manual correction. */
  adoptGrid(bpm: number, offset: number) {
    if (this.source !== 'file' || this.manualTempo || !Number.isFinite(offset) || !(bpm >= 40 && bpm <= 240))
      return;
    this.override = bpm;
    this.beatOffset = offset;
  }

  setBpm(value: number) {
    if (!Number.isFinite(value)) return;
    if (this.clockTrack) {
      this.override = value <= 0 ? 128 : Math.min(240, Math.max(40, value));
      if (!this.snapshot) this.beatOffset = 0;
      return;
    }
    const bpm = value <= 0 ? 128 : Math.min(240, Math.max(40, Math.round(value)));
    if (this.source !== 'demo') {
      this.override = value > 0 ? bpm : 0;
      this.beatOffset = 0;
      return;
    }
    if (this.score.bpm === bpm) return;
    this.position = this.time;
    this.playback?.stop();
    this.started = this.clock();
    this.score = new Nightfall(bpm);
    this.peaks = scorePeaks(this.score);
    if (this.playback) {
      this.playback.buffer = undefined;
      this.mix?.terminate();
      this.mix = undefined;
      if (!this.muted) this.mixDemo();
    }
  }

  tap() {
    const ms = performance.now();
    const gap = ms - (this.taps.at(-1) ?? -Infinity);
    if (gap > 1500) this.taps = [];
    if (gap < 250) return this.bpm;
    this.taps.push(ms);
    if (this.taps.length > 7) this.taps.shift();
    if (this.taps.length > 1) {
      const intervals = this.taps
        .slice(1)
        .map((v, i) => v - this.taps[i])
        .sort((a, b) => a - b);
      const middle = intervals.length / 2;
      const median = (intervals[Math.floor(middle)] + intervals[Math.ceil(middle) - 1]) / 2;
      this.setBpm(60000 / median);
      if (this.clockTrack || this.source !== 'demo') this.beatOffset = this.time % (60 / this.bpm);
    }
    return this.bpm;
  }

  private pollBridge(driver: AudioReactiveDriver, ms: number) {
    if (ms - this.bridgeLastSeen > 1500) {
      this.pause();
      this.last = EMPTY_AUDIO_ANALYSIS;
      this.onError(
        this.source === 'spotify'
          ? 'Spotify input stopped. Check desktop playback and press Play to reconnect.'
          : 'Bridge audio stopped. Check the PC input and press Play to reconnect.',
      );
      return;
    }
    if (ms < this.nextPoll) return;
    this.nextPoll = Infinity;
    void this.spectrum(this.source, this.bridgeUrl).then((result) => {
      if (driver !== this.driver) return;
      this.nextPoll = ms + (this.source === 'spotify' ? 18 : 33);
      if (result?.active && result.bins.length === 256) {
        this.bridgeLastSeen = performance.now();
        if (this.source === 'spotify') this.meter = result.bins;
        driver.feedBridgeBins(result.bins);
      }
    });
  }

  tick(continuousLive = false, time = this.time): AudioAnalysisFrame {
    if (
      !this.stream && this.playing && !this.repeat &&
      time >= this.duration && (!continuousLive || this.seekable)
    )
      this.pause();
    if (this.clockTrack) {
      const track = this.snapshot;
      if (track?.bins && track.gain !== this.sensitivity) {
        track.probe = snapshotProbe(
          { beatSha256: track.beatSha256, duration: this.length }, track.bins, this.sensitivity,
        );
        track.gain = this.sensitivity;
      }
      const sample = track?.probe?.sample(time) ?? EMPTY_AUDIO_ANALYSIS;
      // Keep the original measured grid until an operator changes tempo or pickup.
      if (track?.probe?.measured && track.bpm === this.override && track.offset === this.beatOffset) return sample;
      return this.grid(sample, time);
    }
    if (this.source === 'demo') return this.score.analysis(time, this.sensitivity);
    if (this.recording?.spec.analysis) {
      this.last = this.recording.spec.analysis(time, this.sensitivity);
      return this.override ? this.grid(this.last, time) : this.last;
    }
    if (!this.playing) return this.last;
    const ms = performance.now();
    if (this.pc) {
      if (!this.pc.running) {
        this.pause();
        this.onError('PC audio sharing ended. Press Play to share again.');
        return this.last;
      }
      const bins = this.pc.sample(this.sensitivity);
      this.meter = bins;
      this.last = analyzeSpectrumBins(bins, 1, this.agc, ms);
    } else if (this.driver) {
      if (!this.driver.getRunning()) {
        this.pause();
        this.last = EMPTY_AUDIO_ANALYSIS;
        this.onError('Audio sharing ended. Press Play to reconnect.');
        return this.last;
      }
      if (this.source === 'bridge' || this.source === 'spotify') this.pollBridge(this.driver, ms);
      if (!this.driver) return this.last;
      this.last = this.driver.analyzeFrame(this.sensitivity, ms);
    } else if (this.playback) {
      this.playback.analyser.getByteFrequencyData(this.playback.spectrum);
      this.last = analyzeSpectrumBins(this.playback.spectrum, this.sensitivity, this.agc, ms);
    }
    if (!this.seekable && this.last.overall > 0.015) this.heardAt = ms;
    if (this.override) this.last = this.grid(this.last, time);
    return this.last;
  }

  private grid(frame: AudioAnalysisFrame, time: number): AudioAnalysisFrame {
    const beat = Math.max(0, ((time - this.beatOffset) * this.override) / 60);
    return {
      ...frame,
      bpmEstimate: this.override,
      beatCount: Math.floor(beat),
      beatPhase: beat % 1,
      barBeat: Math.floor(beat) % 4,
      barCount: Math.floor(beat / 4),
    };
  }

  private release() {
    this.recording?.cancel.abort();
    this.recording = undefined;
    this.stream?.dispose();
    this.stream = undefined;
    this.snapshot = undefined;
    this.pc?.close();
    this.pc = undefined;
    this.mix?.terminate();
    this.mix = undefined;
    this.driver?.stop();
    this.driver = undefined;
    this.playback?.close();
    this.playback = undefined;
  }

  dispose() {
    this.pause();
    this.release();
    this.picked = undefined;
  }
}
