import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudioAudio } from '../audio';
import { DEMO_RATE, NIGHTFALL_LENGTH, Nightfall } from '../nightfall';
import { AudioReactiveDriver, EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { reference } from '../audioIdentity';
import { BridgeClientDriver } from '../../driver/bridgeClient';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fakeClock() {
  let ms = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => ms);
  return (seconds: number) => {
    ms += seconds * 1000;
  };
}

function fakePlayback() {
  const first = new Float32Array(2048),
    second = new Float32Array(2048);
  first[0] = -0.5;
  first[330] = -0.25;
  second[2047] = 0.75;
  const decoded = { duration: 12, numberOfChannels: 2, getChannelData: (c: number) => [first, second][c] };
  const start = vi.fn(),
    stop = vi.fn(),
    close = vi.fn(async () => {});
  const gain = { value: 0, cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() };
  const decode = vi.fn(async () => decoded);
  const device = { state: 'running', resume: vi.fn(async () => {}) };
  class Context {
    get state() {
      return device.state;
    }
    get currentTime() {
      return performance.now() / 1000;
    }
    close = close;
    resume = device.resume;
    decodeAudioData = decode;
    createGain = () => ({ gain, connect: vi.fn() });
    createBufferSource = () => ({ start, stop, connect: vi.fn(), disconnect: vi.fn() });
    createAnalyser = () => ({
      connect: (destination: unknown) => destination,
      getByteFrequencyData: (bins: Uint8Array) => bins.fill(219, 1, 8),
    });
  }
  vi.stubGlobal('AudioContext', Context);
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = decode;
    },
  );
  const file = { name: 'concert.wav', arrayBuffer: async () => new ArrayBuffer(1) } as File;
  return { start, stop, close, gain, decode, decoded, file, device };
}

describe('Scored demo recording', () => {
  const spec = {
    url: './demo.mp3',
    title: 'Nightfall',
    sha256: '2bb8bf7259c4ea0edaef5b8552247e06dde993959d3d33e4a2b32f32e1144c0a',
    duration: 12,
    playing: true,
    offset: 0.12,
    bpm: 120,
    peaks: new Float32Array([0.7]),
    analysis: (time: number, gain: number) => ({ ...EMPTY_AUDIO_ANALYSIS, bass: (time / 12) * gain }),
  };

  it('starts on the display clock, joins the recording on gesture and retains the scored analysis', async () => {
    const advance = fakeClock(),
      { start, decoded, gain } = fakePlayback();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('track')));
    const audio = new StudioAudio();
    const opening = audio.startRecording(spec);
    expect(audio.recordingHash).toBe(spec.sha256);
    expect(audio.pickedFile).toBeUndefined();
    expect(audio.peaks).toBe(spec.peaks);
    expect(audio.source).toBe('file');
    expect(audio.duration).toBe(spec.duration);
    expect(audio.loading).toBe(false);
    expect(audio.muted).toBe(true);
    advance(2.5);
    expect(audio.frameTime(2100)).toBe(2.1);
    expect(audio.tick().bass).toBeCloseTo(2.5 / 12);
    expect(await opening).toBe(true);
    expect(audio.fileBuffer).toBe(decoded);
    expect(audio.peaks[1023]).toBe(1);
    expect(audio.pickedFile?.lastModified).toBe(0);
    expect(reference(audio.pickedFile!)).toEqual({ name: 'Nightfall.mp3', size: 5, sha256: spec.sha256 });
    expect(start).not.toHaveBeenCalled();
    audio.setMuted(false);
    expect(start).toHaveBeenCalledWith(0, 2.5);
    expect(audio.frameTime(2200)).toBe(2.5);
    audio.seek(6);
    audio.sensitivity = 1.5;
    expect(audio.tick().bass).toBe(0.75);
    expect(audio.tick().beatPhase).toBeCloseTo(0.76);
    audio.setMuted(true);
    expect(gain.setTargetAtTime).toHaveBeenCalledWith(0, 2.5, 0.008);
    advance(7);
    expect(audio.time).toBe(1);
    audio.loop = false;
    advance(11);
    audio.tick();
    expect(audio.playing).toBe(false);
    await audio.play();
    expect(audio.time).toBe(0);
    audio.dispose();
    expect(audio.recordingHash).toBeUndefined();
  });

  it('accepts an early speaker gesture and keeps seeks, tempo and pause during fetch', async () => {
    const advance = fakeClock(),
      { start, device } = fakePlayback();
    let deliver!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      () =>
        new Promise<Response>((resolve) => {
          deliver = resolve;
        }),
    );
    device.state = 'suspended';
    device.resume.mockImplementation(async () => {
      device.state = 'running';
    });
    const audio = new StudioAudio();
    const opening = audio.startRecording({ ...spec, playing: false });
    audio.setMuted(false);
    expect(device.resume).toHaveBeenCalledOnce();
    advance(3);
    expect(audio.time).toBe(0);
    await audio.play();
    audio.seek(8);
    audio.setBpm(132);
    advance(2);
    audio.pause();
    deliver(new Response('track'));
    expect(await opening).toBe(true);
    expect(start).not.toHaveBeenCalled();
    expect(audio.bpm).toBe(132);
    expect(audio.gridOffset).toBe(0);
    await audio.play();
    expect(start).toHaveBeenCalledWith(0, 10);
    audio.dispose();
  });

  it('joins after a delayed decode only if the speaker is still enabled', async () => {
    const advance = fakeClock();
    for (const muted of [true, false]) {
      const { start, decoded, decode } = fakePlayback();
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('track')));
      let finish!: (buffer: typeof decoded) => void;
      decode.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const audio = new StudioAudio();
      const loading = audio.startRecording(spec);
      audio.setMuted(false);
      audio.seek(8);
      advance(6.75);
      if (muted) audio.setMuted(true);
      finish(decoded);
      expect(await loading).toBe(true);
      if (muted) expect(start).not.toHaveBeenCalled();
      else expect(start).toHaveBeenCalledWith(0, 2.75);
      audio.dispose();
    }
  });

  it('keeps moving through a suspended output and joins at the latest position on resume', async () => {
    const advance = fakeClock(),
      { start, device } = fakePlayback();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('track')));
    const audio = new StudioAudio();
    await audio.startRecording(spec);
    let resume!: () => void;
    device.state = 'suspended';
    device.resume.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resume = resolve;
        }),
    );
    audio.setMuted(false);
    audio.seek(11);
    advance(2.5);
    expect(start).not.toHaveBeenCalled();
    expect(audio.time).toBeCloseTo(1.5);
    device.state = 'running';
    resume();
    await vi.waitFor(() => expect(start).toHaveBeenCalledWith(0, 1.5));
    audio.dispose();
  });

  it('keeps mismatched bytes and lengths out of playback, then retries without resetting the clock', async () => {
    const advance = fakeClock(),
      { start, decode, decoded } = fakePlayback();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('different'))
        .mockImplementation(async () => new Response('track')),
    );
    const onError = vi.fn();
    const audio = new StudioAudio(onError);
    expect(await audio.startRecording(spec)).toBe(false);
    expect(audio.recordingHash).toBe(spec.sha256);
    expect(decode).not.toHaveBeenCalled();
    expect(audio.pickedFile).toBeUndefined();
    expect(audio.playing).toBe(true);
    decode.mockResolvedValueOnce({ ...decoded, duration: 120 });
    audio.setMuted(false);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(2));
    expect(audio.muted).toBe(true);
    expect(audio.fileBuffer).toBeUndefined();
    advance(8.5);
    audio.setMuted(false);
    await vi.waitFor(() => expect(start).toHaveBeenCalledWith(0, 8.5));
    audio.dispose();
  });

  it('discards a delayed decode after the operator selects a different track', async () => {
    const { start, decode, decoded, file } = fakePlayback();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('track')));
    let finish!: (buffer: typeof decoded) => void;
    decode.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const onError = vi.fn();
    const audio = new StudioAudio(onError);
    const opening = audio.startRecording(spec);
    audio.setMuted(false);
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
    await audio.select('file', file);
    finish(decoded);
    expect(await opening).toBe(false);
    expect(start).toHaveBeenCalledOnce();
    expect(audio.pickedFile).toBe(file);
    expect(audio.recordingHash).toBeUndefined();
    expect(onError).not.toHaveBeenCalled();
    audio.dispose();
  });
});

describe('Nightfall rehearsal', () => {
  it('uses one frame timestamp for silent demo motion, levels and beat regardless of callback delay', () => {
    const advance = fakeClock();
    const audio = new StudioAudio();
    const demo = new Nightfall(128);
    for (const t of [1 / 60, 2 / 60, 3 / 60]) {
      advance(0.025);
      expect(audio.frameTime(t * 1000)).toBeCloseTo(t, 9);
      expect(audio.tick(false, audio.frameTime(t * 1000))).toEqual(demo.analysis(t, 1));
    }
    audio.seek(7.5);
    expect(audio.frameTime(70)).toBe(7.5);
    audio.pause();
    expect(audio.frameTime(2000)).toBe(7.5);
  });
  it('keeps buffered files on their audio clock even when the display clock differs', async () => {
    const advance = fakeClock(),
      { file } = fakePlayback(),
      audio = new StudioAudio();
    await audio.select('file', file);
    await audio.play();
    advance(1.5);
    expect(audio.frameTime(4800)).toBeCloseTo(1.5);
  });
  it('matches cue boundaries and dynamics, including both builds and drop downbeats', () => {
    const score = new Nightfall(128);
    const frame = (time: number) => score.analysis(time, 1);
    expect(frame(0).songSection).toBe('verse');
    for (const t of [45, 105]) {
      expect(frame(t - 15).songSection).toBe('build');
      expect(frame(t - 1).buildTension).toBeGreaterThan(0.9);
      expect(frame(t - (4 * 60) / 128).snareOnset).toBeGreaterThan(0.6);
      expect(frame(t).songSection).toBe('drop');
      expect(frame(t).dropImpact).toBe(1);
      expect(frame(t).kickOnset).toBeGreaterThan(0.8);
      expect(frame(t).barBeat).toBe(0);
      expect(frame(t + 0.1).dropImpact).toBeLessThan(1);
    }
    expect(frame(75).songSection).toBe('breakdown');
    expect(frame(82).overall).toBeLessThan(frame(45).overall / 2);
    expect(frame(46)).toEqual(new Nightfall(128).analysis(46, 1));
  });

  it('mixes bounded, non-silent stereo PCM and aligns peaks with the silent score', () => {
    const [left, right] = new Nightfall().render();
    expect(left.length).toBe(DEMO_RATE * NIGHTFALL_LENGTH);
    expect(right.length).toBe(left.length);
    let peak = 0,
      stereo = 0;
    for (let i = 0; i < left.length; i++) {
      peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      stereo += Math.abs(left[i] - right[i]);
    }
    expect(stereo).toBeGreaterThan(1000);
    expect(peak).toBeLessThan(1);
    expect(peak).toBeGreaterThan(0.33);
    const downbeat = 45 * DEMO_RATE;
    const peakAt = (start: number) => Math.max(...left.slice(start, start + 1400).map(Math.abs));
    expect(peakAt(downbeat)).toBeGreaterThan(peakAt(downbeat - 1700) * 2);
  });

  it('starts silently without permissions, seeks deterministically, pauses and loops by elapsed time', async () => {
    const advance = fakeClock();
    const audio = new StudioAudio();
    expect(audio.muted).toBe(true);
    expect(audio.peaks).toHaveLength(1024);
    expect(Math.max(...audio.peaks)).toBeGreaterThan(0.7);
    advance(10);
    expect(audio.time).toBeCloseTo(10);
    audio.pause();
    advance(15);
    expect(audio.time).toBeCloseTo(10);
    const paused = audio.tick();
    audio.seek(45);
    expect(audio.tick().songSection).toBe('drop');
    audio.seek(10);
    expect(audio.tick()).toEqual(paused);
    await audio.play();
    advance(111);
    expect(audio.time).toBeCloseTo(1);
    audio.loop = false;
    advance(119.1);
    audio.tick();
    expect(audio.time).toBe(120);
    expect(audio.playing).toBe(false);
    await audio.play();
    expect(audio.time).toBe(0);
    audio.dispose();
  });

  it('uses a rolling median for tap tempo and refreshes the score without changing time', () => {
    const advance = fakeClock();
    const audio = new StudioAudio();
    const original = audio.peaks;
    audio.tap();
    advance(0.5);
    expect(audio.tap()).toBe(120);
    advance(0.35);
    audio.tap();
    advance(0.5);
    expect(audio.tap()).toBe(120);
    expect(audio.time).toBeCloseTo(1.35);
    expect(audio.peaks).not.toBe(original);
    expect(audio.tick().beatPhase).toBeCloseTo(0.7);
    audio.setBpm(999);
    expect(audio.bpm).toBe(240);
    audio.setBpm(0);
    expect(audio.bpm).toBe(128);
    audio.dispose();
  });
});

describe('Studio audio transport', () => {
  it('finds peaks on both channels, uses local PCM for playback, and analyzes even with monitors muted', async () => {
    const advance = fakeClock();
    const { file, start, stop, close, gain } = fakePlayback();
    const audio = new StudioAudio();
    await audio.select('file', file);
    expect(audio.source).toBe('file');
    expect(audio.title).toBe(file.name);
    expect(audio.muted).toBe(false);
    expect(audio.duration).toBe(12);
    expect(start).toHaveBeenCalledWith(0, 0);
    expect(audio.peaks[0]).toBeCloseTo(2 / 3);
    expect(audio.peaks[165]).toBeCloseTo(1 / 3);
    expect(audio.peaks[1023]).toBe(1);
    audio.setMuted(true);
    expect(gain.setTargetAtTime).toHaveBeenCalledWith(0, 0, expect.any(Number));
    audio.seek(3);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenLastCalledWith(0, 3);
    audio.setBpm(120);
    advance(0.25);
    const a = audio.tick();
    expect(a.bass).toBeGreaterThan(0.75);
    expect(a.treble).toBe(0);
    expect(a.beatPhase).toBeCloseTo(0.5);
    expect(a.beatCount).toBe(6);
    audio.setBpm(0);
    expect(audio.manualTempo).toBe(false);
    audio.pause();
    audio.seek(11.75);
    await audio.play();
    advance(0.5);
    expect(audio.time).toBeCloseTo(0.25);
    await audio.select('demo');
    expect(audio.muted).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
    audio.dispose();
  });

  it('leaves the prior source usable on a decode error and ignores stale asynchronous selections', async () => {
    const { file, close, decode, decoded } = fakePlayback();
    const onError = vi.fn();
    const audio = new StudioAudio(onError);
    decode.mockRejectedValueOnce(new Error('unsupported codec'));
    await audio.select('file', file);
    expect(audio.source).toBe('demo');
    expect(onError).toHaveBeenCalledWith(expect.stringMatching(/decode/i));
    expect(close).toHaveBeenCalledTimes(1);

    let finish!: (value: typeof decoded) => void;
    decode.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const loading = audio.select('file', file);
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(2));
    expect(audio.loading).toBe(true);
    await audio.select('demo');
    finish(decoded);
    await loading;
    expect(audio.source).toBe('demo');
    expect(audio.loading).toBe(false);
    expect(close).toHaveBeenCalledTimes(2);
    audio.dispose();
  });

  it('releases capture when paused and does not silently fall back to a microphone', async () => {
    const mic = vi.spyOn(AudioReactiveDriver.prototype, 'start').mockResolvedValue(true);
    vi.stubGlobal('navigator', { mediaDevices: {} });
    const stop = vi.spyOn(AudioReactiveDriver.prototype, 'stop');
    const onError = vi.fn();
    const audio = new StudioAudio(onError);
    await audio.select('system');
    expect(onError).toHaveBeenCalledWith(expect.stringMatching(/Entire Screen/));
    expect(mic).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
    await audio.select('mic');
    expect(audio.source).toBe('mic');
    expect(audio.seekable).toBe(false);
    expect(audio.peaks.length).toBe(0);
    stop.mockClear();
    audio.pause();
    expect(stop).toHaveBeenCalledOnce();
    await audio.play();
    expect(mic).toHaveBeenCalledTimes(2);
    audio.dispose();
  });

  it('uses the live bridge DSP and stops on lost input without starting concurrent requests', async () => {
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
    const advance = fakeClock();
    const probe = { active: true, bins: new Array(256).fill(0).fill(198, 1, 8), device: 'Test input' };
    const poll = vi
      .spyOn(BridgeClientDriver.prototype, 'fetchAudioSpectrum')
      .mockResolvedValueOnce(probe)
      .mockResolvedValue(null);
    const onError = vi.fn();
    const audio = new StudioAudio(onError);
    await audio.select('bridge');
    expect(audio.title).toBe(probe.device);
    expect(audio.tick().kickOnset).toBeGreaterThan(0.6);
    advance(0.05);
    audio.tick();
    expect(poll).toHaveBeenCalledTimes(2);
    advance(1.5);
    expect(audio.tick().active).toBe(false);
    expect(audio.playing).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    audio.dispose();
  });
});

function screenInput() {
  const audioTrack = {
    readyState: 'live',
    muted: false,
    onended: undefined as undefined | (() => void),
    stop: vi.fn(),
  };
  const videoTrack = { stop: vi.fn() };
  const stream = {
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => [audioTrack],
    getTracks: () => [audioTrack, videoTrack],
  };
  const mediaDevices = { getDisplayMedia: vi.fn(async () => stream), getUserMedia: vi.fn() };
  const close = vi.fn(async () => {});
  const resume = vi.fn(async () => {});
  const analyser = {
    maxDecibels: -30,
    minDecibels: -100,
    getByteFrequencyData: vi.fn((b: Uint8Array) => b.fill(0)),
  };
  vi.stubGlobal('navigator', { mediaDevices });
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      close = close;
      resume = resume;
      createAnalyser = () => analyser;
      createMediaStreamSource = () => ({ connect: vi.fn() });
    },
  );
  return { audioTrack, videoTrack, stream, mediaDevices, close, resume, analyser };
}
describe('PC audio in a hosted browser', () => {
  it('keeps the workspace in front where sharing supports conditional focus', async () => {
    const { mediaDevices } = screenInput();
    const focus = vi.fn();
    vi.stubGlobal(
      'CaptureController',
      class {
        setFocusBehavior = focus;
      },
    );
    const audio = new StudioAudio(vi.fn());
    expect(await audio.select('system')).toBe(true);
    expect(focus).toHaveBeenCalledWith('no-focus-change');
    expect(mediaDevices.getDisplayMedia).toHaveBeenCalledWith(
      expect.objectContaining({ controller: expect.anything() }),
    );
    audio.dispose();
  });
  it('requests audio in the user gesture, releases video, meters before AGC and stops on track loss', async () => {
    const advance = fakeClock();
    const { audioTrack, videoTrack, mediaDevices, close, resume, analyser } = screenInput();
    const error = vi.fn();
    const audio = new StudioAudio(error);
    const start = audio.select('system');
    expect(resume).toHaveBeenCalled();
    expect(mediaDevices.getDisplayMedia).toHaveBeenCalledWith(
      expect.objectContaining({ systemAudio: 'include', video: true }),
    );
    expect(await start).toBe(true);
    expect(videoTrack.stop).toHaveBeenCalled();
    expect(audioTrack.stop).not.toHaveBeenCalled();
    audio.tick(true);
    expect(audio.inputStatus).toMatch(/Waiting/);
    const ceiling = analyser.maxDecibels;
    audio.sensitivity = 2;
    analyser.getByteFrequencyData.mockImplementation((b) => b.fill(0).fill(210, 1, 7));
    advance(0.3);
    expect(audio.tick(true).kickOnset).toBeGreaterThan(0.4);
    expect(audio.inputStatus).toMatch(/Listening/);
    expect(audio.meter?.[1]).toBe(210);
    expect(analyser.maxDecibels - ceiling).toBeCloseTo(-6.02, 2);
    audioTrack.muted = true;
    expect(audio.tick(true).overall).toBe(0);
    expect(audio.inputStatus).toMatch(/muted/);
    audioTrack.onended!();
    expect(audio.tick(true).active).toBe(false);
    expect(audio.playing).toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/ended/));
    expect(close).toHaveBeenCalledOnce();
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
    audio.dispose();
  });
  it('allows the user to cancel re-sharing without losing the active input or reporting a success', async () => {
    const { audioTrack, mediaDevices } = screenInput();
    const error = vi.fn();
    const audio = new StudioAudio(error);
    await audio.select('system');
    mediaDevices.getDisplayMedia.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
    expect(await audio.select('system')).toBe(false);
    expect(audioTrack.stop).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/cancelled/));
    expect(audio.playing).toBe(true);
    audio.pause();
    expect(audioTrack.stop).toHaveBeenCalledOnce();
    audio.dispose();
  });
  it('guides the user when screen sharing has no audio and releases every resource', async () => {
    const { stream, videoTrack, mediaDevices, close } = screenInput();
    stream.getAudioTracks = () => [];
    const error = vi.fn();
    const audio = new StudioAudio(error);
    expect(await audio.select('system')).toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/No audio track.*system audio/));
    expect(audio.source).toBe('demo');
    expect(videoTrack.stop).toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
    audio.dispose();
  });
  it('cannot contact localhost for Spotify or bridge input even if a hidden action is invoked', async () => {
    vi.stubGlobal('location', { origin: 'https://example.github.io' });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const bridge = vi.spyOn(BridgeClientDriver.prototype, 'fetchAudioSpectrum');
    const audio = new StudioAudio();
    expect(await audio.select('spotify')).toBe(false);
    expect(await audio.select('bridge')).toBe(false);
    expect(bridge).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    audio.dispose();
  });
});

describe('Spotify Desktop', () => {
  it('requests only the local Spotify spectrum, reacts to a kick and stops polling on pause', async () => {
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
    const advance = fakeClock();
    const get = vi.fn(async () => ({
      ok: true,
      json: async () => ({ active: true, bins: new Array(256).fill(0).fill(202, 1, 8) }),
    }));
    vi.stubGlobal('fetch', get);
    const audio = new StudioAudio();
    await audio.select('spotify');
    expect(audio.title).toBe('Spotify Desktop');
    expect(audio.seekable).toBe(false);
    expect(get).toHaveBeenCalledWith(
      'http://127.0.0.1:5192/api/spotify',
      expect.objectContaining({ method: 'POST', headers: { 'X-Studio-Input': 'spotify' } }),
    );
    advance(0.5);
    expect(audio.tick().kickOnset).toBeGreaterThan(0.4);
    audio.pause();
    get.mockClear();
    advance(1);
    audio.tick();
    expect(get).not.toHaveBeenCalled();
    audio.dispose();
  });

  it('keeps the demo on failure without opening system audio, microphone or generic bridge', async () => {
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
    const mic = vi.spyOn(AudioReactiveDriver.prototype, 'start');
    const system = vi.spyOn(AudioReactiveDriver.prototype, 'startSystemAudio');
    const bridge = vi.spyOn(BridgeClientDriver.prototype, 'fetchAudioSpectrum');
    const error = vi.fn();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const audio = new StudioAudio(error);
    await audio.select('spotify');
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/launcher/));
    expect(audio.source).toBe('demo');
    expect(mic).not.toHaveBeenCalled();
    expect(system).not.toHaveBeenCalled();
    expect(bridge).not.toHaveBeenCalled();
    audio.dispose();
  });
});
it('adopts a fractional grid with a pickup and preserves manual tempo', async () => {
  const advance = fakeClock();
  const { file } = fakePlayback();
  const audio = new StudioAudio();
  await audio.select('file', file);
  audio.adoptGrid(119.85, 0.183);
  advance(0.183 + 120 / 119.85);
  const a = audio.tick();
  expect(a.bpmEstimate).toBe(119.85);
  expect(Math.cos(a.beatPhase! * 2 * Math.PI)).toBeCloseTo(1, 6);
  audio.setBpm(131);
  audio.adoptGrid(119.85, 0.183);
  expect(audio.bpm).toEqual(131);
  audio.dispose();
});

it('rebases the saved live cue clock when joining a track halfway through', () => {
  const advance = fakeClock();
  const audio = new StudioAudio();
  audio.source = 'spotify';
  advance(10);
  audio.setLiveDuration(180, 90);
  advance(0.5);
  expect(audio.time).toBeCloseTo(90.5);
  audio.setLiveDuration(180, 120);
  expect(audio.time).toBeCloseTo(120);
  audio.loop = false;
  advance(100);
  audio.tick(true);
  expect(audio.playing).toBe(true);
  audio.dispose();
});
