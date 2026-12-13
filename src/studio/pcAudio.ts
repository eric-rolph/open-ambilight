const sharingHint =
  'In desktop Chrome or Edge, pick Entire Screen and enable system audio, or select a music tab and enable tab audio.';

function captureError(error: unknown) {
  const name = (error as DOMException)?.name;
  if (name === 'NotAllowedError' || name === 'AbortError')
    return 'Audio sharing was cancelled or blocked. ' + sharingHint;
  if (name === 'NotReadableError')
    return 'The system could not start capture. Check screen recording permissions or share a music tab.';
  if (name === 'InvalidStateError') return 'Open Studio in a foreground tab and click PC audio to start sharing.';
  return 'This browser cannot share PC audio. ' + sharingHint;
}

// Switching to a shared music tab can throttle Studio's animation clock.
// Request ordinary foreground playback in browsers with Conditional Focus.
function keepStudioVisible() {
  const Controller = (
    globalThis as unknown as {
      CaptureController?: new () => {
        setFocusBehavior(behavior: 'no-focus-change'): void;
      };
    }
  ).CaptureController;
  if (!Controller) return {};
  try {
    const controller = new Controller();
    controller.setFocusBehavior('no-focus-change');
    return { controller };
  } catch {
    return {};
  }
}

/** Audio-only analysis of a user-selected screen or tab. The stream is never played back. */
export class PCInput {
  readonly bins = new Uint8Array(256);
  private gain = 0;
  private closed = false;
  private constructor(
    private readonly context: AudioContext,
    private readonly stream: MediaStream,
    private readonly analyser: AnalyserNode,
  ) {
    this.track.onended = () => this.close();
  }
  private get track() {
    return this.stream.getAudioTracks()[0];
  }
  get running() {
    return !this.closed && this.track?.readyState !== 'ended' && this.context.state !== 'closed';
  }
  get interrupted() {
    return this.track?.muted || this.context.state !== 'running';
  }
  static async open() {
    const media = navigator.mediaDevices;
    if (!media?.getDisplayMedia || typeof AudioContext === 'undefined')
      throw Error('This browser cannot share PC audio. ' + sharingHint);

    // Unlock Web Audio and open the picker within the same user gesture. Creating the
    // context *after* the prompt can leave it suspended indefinitely.
    const context = new AudioContext({ sampleRate: 48000 });
    let stream: MediaStream | undefined;
    try {
      const unlocked = context.resume().then(
        () => true,
        () => false,
      );
      try {
        const options = {
          ...keepStudioVisible(),
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            suppressLocalAudioPlayback: false,
          },
          video: true,
          systemAudio: 'include',
          selfBrowserSurface: 'exclude',
        };
        try {
          stream = await media.getDisplayMedia(options);
        } catch (e) {
          if (!['TypeError', 'OverconstrainedError'].includes((e as DOMException)?.name)) throw e;
          stream = await media.getDisplayMedia({ video: true, audio: true });
        }
      } catch (error) {
        throw Error(captureError(error));
      }
      stream.getVideoTracks().forEach((track) => track.stop());
      const audio = stream.getAudioTracks()[0];
      if (!audio || audio.readyState === 'ended') throw Error('No audio track was shared. ' + sharingHint);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (
          !(await Promise.race([
            unlocked,
            new Promise<boolean>((resolve) => {
              timer = setTimeout(() => resolve(false), 2000);
            }),
          ]))
        )
          throw Error('Audio is blocked. Allow sound for this site and try PC audio again.');
      } finally {
        clearTimeout(timer);
      }
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.28;
      context.createMediaStreamSource(stream).connect(analyser);
      return new PCInput(context, stream, analyser);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => {});
      throw error;
    }
  }
  sample(gain: number) {
    // Match the launcher's 76 dB meter. Web Audio's Blackman window puts
    // a full-scale sine at about -13.6 dB, versus -3 dB on an RMS meter.
    if (gain !== this.gain) {
      this.gain = gain;
      const ceiling = -10.5 - 20 * Math.log10(Math.max(0.2, gain));
      this.analyser.maxDecibels = ceiling;
      this.analyser.minDecibels = ceiling - 76;
    }
    if (this.interrupted) this.bins.fill(0);
    else this.analyser.getByteFrequencyData(this.bins);
    return this.bins;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.stream.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    void this.context.close().catch(() => {});
  }
}
