import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudioAudio } from '../audio';
import { NIGHTFALL_LENGTH } from '../nightfall';
import { reference } from '../audioIdentity';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function clock() {
  let ms = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => ms);
  return (seconds: number) => {
    ms += seconds * 1000;
  };
}

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function browser() {
  const file = new File(['mock audio'], 'Second song.wav');
  const buffer = {
    duration: 14.25,
    numberOfChannels: 1,
    getChannelData: () => Float32Array.from({ length: 2048 }, (_, i) => (i === 100 ? 0.3 : 0)),
  };
  const state = { status: 'suspended', time: 0 };
  const decode = vi.fn(async () => buffer);
  const start = vi.fn(),
    stop = vi.fn(),
    close = vi.fn(async () => {});
  const gain = { cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn(), value: 1 };
  const resume = vi.fn(async () => {
    state.status = 'running';
  });
  const worker = vi.fn();
  vi.stubGlobal('Worker', worker);
  vi.stubGlobal(
    'AudioContext',
    class {
      get currentTime() {
        return state.time;
      }
      get state() {
        return state.status;
      }
      resume = resume;
      close = close;
      decodeAudioData = decode;
      createGain = () => ({ gain, connect: vi.fn() });
      createBufferSource = () => ({ start, stop, disconnect: vi.fn(), connect: vi.fn() });
      createAnalyser = () => ({
        connect: (v: unknown) => v,
        getByteFrequencyData: (bins: Uint8Array) => bins.fill(222, 1, 8),
      });
    },
  );
  return { file, buffer, state, decode, resume, start, stop, close, gain, worker };
}

describe('setlist standby decks', () => {
  it('fingerprints during file preparation, then drops File and decoded audio on disposal', async () => {
    const api = browser(),
      deck = new StudioAudio();
    const read = vi.spyOn(api.file, 'arrayBuffer');
    await deck.standby('file', 14.25, 120, 0, api.file);
    expect(reference(api.file).sha256).toHaveLength(64);
    expect(read).toHaveBeenCalledOnce();
    deck.dispose();
    expect(deck.fileBuffer).toBeUndefined();
    expect(deck.pickedFile).toBeUndefined();
  });
  it('keeps the fractional clock grid and pickup without rebuilding demo peaks', async () => {
    const deck = new StudioAudio(),
      bpm = 127.575,
      offset = 0.174;
    await deck.standby('clock', 240, bpm, offset);
    expect(deck.bpm).toBe(bpm);
    deck.seek(offset / 2);
    expect(deck.tick().beatPhase).toBe(0);
    deck.seek(offset + (413.25 * 60) / bpm);
    const frame = deck.tick();
    expect(frame.beatCount).toBe(413);
    expect(frame.beatPhase).toBeCloseTo(0.25, 8);
    expect(frame.bpmEstimate).toBe(bpm);
    deck.setBpm(119.82);
    expect(deck.bpm).toBe(119.82);
    expect(deck.peaks).toHaveLength(0);
    deck.dispose();
  });
  it('runs a seekable one-shot clock with beats but no synth analysis or audio permissions', async () => {
    const advance = clock();
    const sink = vi.fn(),
      worker = vi.fn();
    vi.stubGlobal('AudioContext', sink);
    vi.stubGlobal('Worker', worker);
    const deck = new StudioAudio();
    await deck.standby('clock', 80, 120, 0);
    expect(deck).toMatchObject({
      silentClock: true,
      seekable: true,
      playing: false,
      muted: true,
      duration: 80,
      bpm: 120,
      time: 0,
      loop: false,
    });
    expect(deck.peaks).toHaveLength(0);
    deck.setMuted(false);
    expect(deck.muted).toBe(true);
    await deck.play();
    advance(45.25);
    expect(deck.tick()).toMatchObject({
      beatCount: 90,
      beatPhase: 0.5,
      barBeat: 2,
      barCount: 22,
      bpmEstimate: 120,
      overall: 0,
      kickOnset: 0,
      dropImpact: 0,
    });
    deck.pause();
    advance(2);
    expect(deck.time).toBe(45.25);
    deck.seek(79);
    await deck.play();
    advance(2);
    deck.tick();
    expect(deck.time).toBe(80);
    expect(deck.playing).toBe(false);
    expect(sink).not.toHaveBeenCalled();
    expect(worker).not.toHaveBeenCalled();
    await deck.select('demo');
    expect(deck.silentClock).toBe(false);
    expect(deck.title).toBe('Synth study');
    expect(deck.peaks.length).toBeGreaterThan(0);
    deck.dispose();
  });
  it('prepares Synth study silently at its own duration and resumes score analysis on demand', async () => {
    const advance = clock();
    const deck = new StudioAudio();
    await deck.standby('demo', NIGHTFALL_LENGTH, 128, 0);
    advance(8);
    expect(deck).toMatchObject({
      silentClock: false,
      playing: false,
      muted: true,
      loop: false,
      time: 0,
      duration: NIGHTFALL_LENGTH,
      title: 'Synth study',
    });
    await deck.play();
    advance(45);
    expect(deck.tick().dropImpact).toBe(1);
    deck.dispose();
  });
  it('decodes a local track without starting it, then follows the audio clock and exact pickup', async () => {
    const advance = clock();
    const api = browser(),
      deck = new StudioAudio();
    const bpm = 127.5,
      pickup = 0.175;
    await deck.standby('file', 14.25, bpm, pickup, api.file);
    advance(3);
    expect(deck).toMatchObject({
      source: 'file',
      title: api.file.name,
      bpm,
      playing: false,
      time: 0,
      loop: false,
      muted: true,
      silentClock: false,
    });
    expect(deck.pickedFile).toBe(api.file);
    expect(deck.fileBuffer).toBe(api.buffer);
    expect(deck.peaks[50]).toBe(1);
    expect(api.resume).not.toHaveBeenCalled();
    expect(api.start).not.toHaveBeenCalled();
    await deck.play();
    expect(api.resume).toHaveBeenCalledOnce();
    expect(api.start).toHaveBeenCalledWith(0, 0);
    expect(api.gain.value).toBe(0);
    advance(4);
    api.state.time = pickup + (1.25 * 60) / bpm;
    const frame = deck.tick();
    expect(frame.beatCount).toBe(1);
    expect(frame.beatPhase).toBeCloseTo(0.25);
    expect(frame.bass).toBeGreaterThan(0.5);
    deck.setMuted(false);
    expect(api.gain.setTargetAtTime).toHaveBeenCalledWith(1, api.state.time, expect.any(Number));
    deck.seek(6);
    expect(api.start).toHaveBeenLastCalledWith(0, 6);
    await deck.standby('clock', 8, 100, 0);
    expect(api.close).toHaveBeenCalledOnce();
    expect(deck.pickedFile).toBeUndefined();
    expect(deck.fileBuffer).toBeUndefined();
    expect(deck.tick().overall).toBe(0);
    expect(api.worker).not.toHaveBeenCalled();
    deck.dispose();
  });
  it('does not start a blocked monitor and accepts a later user retry', async () => {
    const api = browser(),
      warn = vi.fn(),
      deck = new StudioAudio(warn);
    api.resume.mockRejectedValueOnce(new DOMException('Permission required', 'NotAllowedError'));
    await deck.standby('file', 14.25, 120, 0, api.file);
    await deck.play();
    expect(deck.playing).toBe(false);
    expect(api.start).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
    await deck.play();
    expect(deck.playing).toBe(true);
    expect(api.start).toHaveBeenCalledOnce();
    deck.dispose();
  });
  it('ignores delayed permission after discarding a deck', async () => {
    const api = browser(),
      deck = new StudioAudio();
    const permission = pending<void>();
    api.resume.mockImplementationOnce(() => permission.promise);
    await deck.standby('file', 14.25, 120, 0, api.file);
    const play = deck.play();
    deck.dispose();
    permission.resolve();
    await play;
    expect(api.close).toHaveBeenCalledOnce();
    expect(api.start).not.toHaveBeenCalled();
    expect(deck.playing).toBe(false);
  });
  it('returns control to GO when the browser leaves resume pending and does not start late', async () => {
    const api = browser(),
      warn = vi.fn(),
      deck = new StudioAudio(warn);
    const permission = pending<void>();
    api.resume.mockImplementationOnce(() => permission.promise);
    await deck.standby('file', 14.25, 120, 0, api.file);
    vi.useFakeTimers();
    const first = deck.play();
    await vi.advanceTimersByTimeAsync(2100);
    await first;
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/GO/));
    expect(deck.playing).toBe(false);
    api.state.status = 'running';
    permission.resolve();
    await vi.advanceTimersByTimeAsync(1);
    expect(api.start).not.toHaveBeenCalled();
    await deck.play();
    expect(api.start).toHaveBeenCalledOnce();
    deck.dispose();
  });
  it('requires a running audio clock even if resume resolves', async () => {
    const api = browser(),
      warn = vi.fn(),
      deck = new StudioAudio(warn);
    api.resume.mockResolvedValueOnce();
    await deck.standby('file', 14.25, 120, 0, api.file);
    await deck.play();
    expect(deck.playing).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
    expect(api.start).not.toHaveBeenCalled();
    deck.dispose();
  });
  it('resets the previous meter and tap history on a reused deck', async () => {
    const advance = clock(),
      api = browser(),
      deck = new StudioAudio();
    await deck.standby('file', 14.25, 120, 0, api.file);
    await deck.play();
    deck.tap();
    expect(deck.tick().bass).toBeGreaterThan(0.5);
    await deck.standby('file', 14.25, 139.2, 0.12, api.file);
    advance(0.5);
    expect(deck.tick().overall).toBe(0);
    expect(deck.tap()).toBe(139.2);
    deck.dispose();
  });
  it('prevents a cancelled waveform from replacing the next source after filePeaks yields', async () => {
    const advance = clock(),
      api = browser(),
      deck = new StudioAudio();
    const samples = api.buffer.getChannelData();
    const scanning = pending<void>();
    api.buffer.getChannelData = () => {
      advance(0.025);
      scanning.resolve();
      return samples;
    };
    const old = deck.standby('file', 14.25, 120, 0, api.file);
    expect(deck.loading).toBe(true);
    await deck.play();
    deck.setMuted(false);
    expect(api.worker).not.toHaveBeenCalled();
    expect(api.start).not.toHaveBeenCalled();
    await scanning.promise;
    await deck.standby('clock', 60, 120, 0);
    await expect(old).rejects.toThrow();
    expect(deck.peaks).toHaveLength(0);
    expect(deck.loading).toBe(false);
    expect(deck.silentClock).toBe(true);
    deck.dispose();
  });
  it('rejects missing and wrong-length files, releasing any opened context', async () => {
    const api = browser(),
      deck = new StudioAudio();
    await expect(deck.standby('file', 14.25, 120, 0)).rejects.toThrow(/relink/i);
    await expect(deck.standby('file', 35, 120, 0, api.file)).rejects.toThrow(/length/i);
    expect(api.close).toHaveBeenCalledOnce();
    expect(api.start).not.toHaveBeenCalled();
    expect(deck.fileBuffer).toBeUndefined();
    expect(deck.pickedFile).toBeUndefined();
    deck.dispose();
  });
  it('prevents a late decode from taking over the newly selected clock', async () => {
    const api = browser(),
      deck = new StudioAudio();
    const done = pending<typeof api.buffer>();
    api.decode.mockImplementationOnce(() => done.promise);
    const ready = deck.standby('file', 14.25, 120, 0, api.file);
    await vi.waitFor(() => expect(api.decode).toHaveBeenCalledOnce());
    await deck.standby('clock', 30, 144, 0);
    done.resolve(api.buffer);
    await expect(ready).rejects.toThrow();
    expect(deck).toMatchObject({ silentClock: true, playing: false, duration: 30, bpm: 144 });
    expect(deck.peaks).toHaveLength(0);
    expect(deck.pickedFile).toBeUndefined();
    deck.dispose();
  });
});
