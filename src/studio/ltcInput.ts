import { LtcDecoder, type LtcFrame } from './ltc';
import { fps, framesPerDay, rates, type Rate } from './timecode';
import workletUrl from './ltcInput.worklet.js?url&no-inline';

export interface LtcSettings {
  deviceId: string;
  /** 1-based audio input channel. */
  channel: number;
  rate: Rate;
  /** Frame label corresponding to show time zero. */
  origin: number;
  /** Milliseconds. Positive values advance the show relative to the reader. */
  trim: number;
}

type State = 'waiting' | 'locking' | 'locked' | 'reverse' | 'pre-roll' | 'end' | 'held' | 'stopped';
type Block = { samples?: Float32Array; end: number; channels: number };
const timeout = 250;

function validate(settings: LtcSettings) {
  const { rate, channel, deviceId, origin, trim } = settings;
  if (!rates.includes(rate)) throw Error('Choose the rate of the LTC source.');
  if (!Number.isInteger(channel) || channel < 1 || channel > 32 || typeof deviceId !== 'string')
    throw Error('Select an audio input and channel 1–32.');
  if (!Number.isInteger(origin) || origin < 0 || origin >= framesPerDay(rate))
    throw Error('Enter a show start within the timecode day.');
  if (!Number.isFinite(trim) || Math.abs(trim) > 5000) throw Error('Enter a trim between −5000 and 5000 ms.');
}

function captureError(error: unknown) {
  const name = (error as DOMException)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return Error('Allow audio input for this site, then choose Follow LTC again.');
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return Error('Input unavailable. Refresh devices and choose a connected input.');
  if (name === 'NotReadableError')
    return Error('The input is busy or disconnected. Check your audio interface.');
  return error instanceof Error ? error : Error('Could not start the LTC input.');
}

/** A frame-confirmed chase. Never synthesize positions from the local clock. */
export class LtcInput {
  readonly locateId = undefined;
  readonly offset: number;
  private readonly decoder: LtcDecoder;
  private readonly track: MediaStreamTrack;
  private readonly source: MediaStreamAudioSourceNode;
  private readonly sink: AudioWorkletNode;
  private closed = false;
  private reason = '';
  private last?: LtcFrame;
  private candidate?: LtcFrame;
  private received = -Infinity;
  private packetTime = -Infinity;
  private end?: number;
  private channels = 0;
  private level = 0;

  private constructor(
    readonly settings: Readonly<LtcSettings>,
    private readonly fallback: number,
    private readonly context: AudioContext,
    private readonly stream: MediaStream,
  ) {
    this.offset = settings.origin / fps(settings.rate);
    this.decoder = new LtcDecoder(settings.rate, context.sampleRate);
    this.track = stream.getAudioTracks()[0];
    this.channels = this.track.getSettings().channelCount ?? 0;
    if (this.channels && this.channels < settings.channel)
      throw Error('Input has ' + this.channels + ' channel(s). Choose an available channel.');
    this.source = context.createMediaStreamSource(stream);
    // Zero outputs is intentional. Timecode must never reach the monitors.
    this.sink = new AudioWorkletNode(context, 'studio-ltc-channel', {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCountMode: 'max',
      channelInterpretation: 'discrete',
      processorOptions: { channel: settings.channel },
    });
    this.source.connect(this.sink);
    this.sink.port.onmessage = (event: MessageEvent<Block>) => {
      if (this.closed) return;
      this.sink.port.postMessage(1);
      try {
        this.receive(event.data, performance.now());
      } catch {
        this.dispose('Decoder stopped. Reconnect the LTC input.');
      }
    };
    this.sink.onprocessorerror = () => this.dispose('Audio processor stopped. Reconnect the LTC input.');
    this.track.onended = () => this.dispose('Audio input disconnected.');
    this.track.onmute = () => this.interrupt('Audio input muted.');
    context.onstatechange = () => {
      if (context.state === 'closed') this.dispose('Audio context closed.');
      else if (context.state !== 'running') this.interrupt('Audio input suspended.');
    };
    window.addEventListener('pagehide', this.close);
  }

  /** Called only by the panel's explicit Follow action. If permission is
   * still outstanding on cancellation, discard the eventual stream. */
  static async open(settings: LtcSettings, fallback: number | (() => number), signal: AbortSignal) {
    validate(settings);
    signal.throwIfAborted();
    const media = navigator.mediaDevices;
    if (
      !media?.getUserMedia ||
      typeof AudioContext === 'undefined' ||
      typeof AudioWorkletNode === 'undefined'
    )
      throw Error('Use a secure browser with audio input and AudioWorklet support.');
    const options = Object.freeze({ ...settings });
    const context = new AudioContext({ latencyHint: 'interactive' });
    let stream: MediaStream | undefined;
    let canceled = false;
    let abort!: () => void;
    const cancellation = new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
    });
    try {
      const audio: MediaTrackConstraints = {
        channelCount: { ideal: Math.max(2, options.channel) },
        autoGainControl: false,
        noiseSuppression: false,
        echoCancellation: false,
      };
      if (options.deviceId) audio.deviceId = { exact: options.deviceId };
      const input = media.getUserMedia({ audio, video: false }).then((s) => {
        if (canceled) s.getTracks().forEach((track) => track.stop());
        else stream = s;
        return s;
      });
      const [captured] = await Promise.race([
        Promise.all([input, context.resume(), context.audioWorklet.addModule(workletUrl)]),
        cancellation,
      ]);
      signal.throwIfAborted();
      const track = captured.getAudioTracks()[0];
      if (!track || track.readyState === 'ended') throw Error('No live audio track on this input.');
      if (context.state !== 'running') throw Error('Audio input is paused. Allow audio and retry.');
      return new LtcInput(options, typeof fallback === 'number' ? fallback : fallback(), context, captured);
    } catch (error) {
      canceled = true;
      stream?.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => {});
      throw captureError(error);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  private interrupt(reason: string) {
    this.candidate = undefined;
    this.decoder.reset();
    this.reason = reason;
    this.level = 0;
    this.end = undefined;
  }

  private receive({ samples, channels, end }: Block, now: number) {
    this.channels = channels;
    if (!samples) return this.interrupt('No signal on channel ' + this.settings.channel + '.');
    if (this.track.muted || this.context.state !== 'running')
      return this.interrupt('Audio input interrupted.');
    const sampleRate = this.context.sampleRate;
    if (this.context.currentTime - end / sampleRate > timeout / 1000)
      return this.interrupt('Stale audio. Waiting for fresh frames.');
    if (this.end !== undefined && (end - samples.length !== this.end || now - this.packetTime > timeout))
      this.interrupt('Audio gap. Waiting for consecutive frames.');
    this.packetTime = now;
    this.end = end;
    this.level *= 0.87;
    for (const sample of samples) this.level = Math.max(this.level, Math.abs(sample));
    const day = framesPerDay(this.settings.rate);
    for (const frame of this.decoder.push(samples)) {
      const prior = this.candidate;
      this.candidate = frame;
      if (
        !prior ||
        prior.reverse !== frame.reverse ||
        frame.frame !== (prior.frame + (frame.reverse ? -1 : 1) + day) % day ||
        Math.abs(frame.start - prior.end) > 4
      ) {
        this.reason = 'Waiting for consecutive frames.';
        continue;
      }
      this.last = frame;
      this.received = now;
      this.reason = '';
    }
  }

  private seconds(duration: number) {
    if (!this.last) return this.fallback;
    const { rate, origin, trim } = this.settings;
    const day = framesPerDay(rate);
    // Choose the occurrence nearest the show so a late start can cross midnight.
    let frames = (this.last.frame - origin + day) % day;
    if (frames > (day + duration * fps(rate)) / 2) frames -= day;
    return frames / fps(rate) + trim / 1000;
  }

  position(duration: number) {
    return Math.max(0, Math.min(duration, this.seconds(duration)));
  }

  status(now: number, duration: number) {
    const time = this.seconds(duration);
    const stale = now - this.received > timeout;
    const silent = now - this.packetTime > timeout;
    let state: State;
    if (this.closed) state = this.reason ? 'held' : 'stopped';
    else if (!this.last) state = this.candidate && !silent ? 'locking' : 'waiting';
    else if (stale || this.reason) state = 'held';
    else if (time < 0) state = 'pre-roll';
    else if (time >= duration) state = 'end';
    else state = this.last.reverse ? 'reverse' : 'locked';
    return {
      state,
      code: this.last?.code ?? '',
      groups: this.last ? this.last.groups ?? '00000000' : '',
      level: silent ? 0 : this.level,
      channels: this.channels,
      position: this.position(duration),
      reason: this.reason || (state === 'held' ? 'Signal lost. Holding the last complete timecode.' : ''),
    };
  }

  label(now: number, duration: number) {
    const { state, code } = this.status(now, duration);
    return ['LTC', state === 'locked' ? '' : state, code, this.settings.rate].filter(Boolean).join(' ');
  }

  private dispose(reason = '') {
    if (this.closed) return;
    this.closed = true;
    this.interrupt(reason);
    window.removeEventListener('pagehide', this.close);
    this.track.onended = this.track.onmute = this.context.onstatechange = null;
    this.sink.onprocessorerror = this.sink.port.onmessage = null;
    this.sink.port.close();
    this.source.disconnect();
    this.sink.disconnect();
    this.stream.getTracks().forEach((track) => track.stop());
    void this.context.close().catch(() => {});
  }
  close = () => this.dispose();
}
