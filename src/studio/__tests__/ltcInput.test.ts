import { afterEach, describe, expect, it, vi } from 'vitest';
import { ltcWav } from '../ltc';
import { fps, formatCode, framesPerDay, rates, type Rate } from '../timecode';
import { LtcInput, type LtcSettings } from '../ltcInput';

const options: LtcSettings = { deviceId: 'line', channel: 2, rate: '25', origin: 0, trim: 0 };
const sampleRate = 48000;

async function waveform(start: number, n: number, rate: Rate) {
  const buffer = await ltcWav(start, n, rate, sampleRate).arrayBuffer();
  return Float32Array.from(new Int16Array(buffer, 44), (s) => s / 32768);
}

// Exercise the real streaming decoder. Fake only browser capture and its
// message boundaries. No permission, audio device or output is involved.
function hardware() {
  const controller = new AbortController();
  const track = {
    getSettings: () => ({ channelCount: 2 }),
    muted: false,
    readyState: 'live',
    onended: null as (() => void) | null,
    onmute: null as (() => void) | null,
    stop: vi.fn(),
  };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const capture = vi.fn(async (_options: MediaStreamConstraints) => stream);
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const module = vi.fn(async () => {});
  const close = vi.fn(async () => {});
  const context = {
    currentTime: 0,
    sampleRate,
    close,
    state: 'running',
    resume: async () => {},
    createMediaStreamSource: () => source,
    audioWorklet: { addModule: module },
  };
  const port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: vi.fn(),
    close: vi.fn(),
  };
  const sink = { port, disconnect: vi.fn() };
  const worklet = vi.fn(function () {
    return sink;
  });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: capture } });
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        return context;
      }
    },
  );
  vi.stubGlobal('AudioWorkletNode', worklet);
  let now = 0,
    end = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  function send(samples: Float32Array, stale = false) {
    for (let i = 0; i < samples.length; i += 512) {
      const block = samples.subarray(i, i + 512);
      end += block.length;
      now += (block.length / sampleRate) * 1000;
      context.currentTime = end / sampleRate + (stale ? 1 : 0);
      port.onmessage?.({ data: { channels: 2, samples: block, end } });
    }
  }
  const start = (settings = options) => LtcInput.open(settings, 7, controller.signal);
  return {
    start,
    send,
    now: () => now,
    track,
    source,
    port,
    sink,
    capture,
    stream,
    close,
    module,
    worklet,
    controller,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('LTC audio follow', () => {
  it.each(rates)(
    'holds until two valid frames, follows %s in real seconds, freezes on dropout and reacquires',
    async (rate) => {
      const h = hardware();
      const origin = Math.round(fps(rate) * 3);
      const input = await h.start({ ...options, rate, origin, trim: 125 });
      expect(input.position(120)).toBe(7);
      expect(input.status(h.now(), 120).state).toBe('waiting');
      const samples = await waveform(origin + 4, 10, rate);
      const split = Math.floor(samples.length * 0.15);
      h.send(samples.subarray(0, split));
      expect(input.position(120)).toBe(7);
      h.send(samples.subarray(split));
      const reading = input.status(h.now(), 120);
      expect(reading.state).toBe('locked');
      expect(reading.code).toBe(formatCode(origin + 12, rate));
      expect(input.position(120)).toBeCloseTo(12 / fps(rate) + 0.125);
      expect(input.status(h.now(), 0.2).state).toBe('end');
      expect(input.position(0.2)).toBe(0.2);
      expect(input.status(h.now() + 300, 120).state).toBe('held');
      expect(input.position(120)).toBe(reading.position);
      h.send(new Float32Array(sampleRate));
      expect(input.status(h.now(), 120).state).toBe('held');
      expect(input.position(120)).toBe(reading.position);
      h.send(await waveform(origin + 100, 12, rate));
      expect(input.status(h.now(), 120).state).toBe('locked');
      expect(input.position(120)).toBeCloseTo(110 / fps(rate) + 0.125);
      input.close();
    },
  );

  it('handles midnight, reverse and pre-roll without a jump to show end', async () => {
    const h = hardware();
    const input = await h.start({ ...options, origin: framesPerDay('25') - 8, trim: -80 });
    h.send(await waveform(framesPerDay('25') - 19, 8, '25'));
    expect(input.status(h.now(), 120).state).toBe('pre-roll');
    expect(input.position(120)).toBe(0);
    h.send(await waveform(framesPerDay('25') - 5, 16, '25'));
    expect(input.position(120)).toBeCloseTo(17 / 25 - 0.08);
    h.send((await waveform(15, 16, '25')).reverse());
    expect(input.status(h.now(), 120).state).toBe('reverse');
    expect(input.position(120)).toBeCloseTo(24 / 25 - 0.08);
    input.close();
  });

  it('never follows stale, wrong-rate or interrupted input', async () => {
    const h = hardware(),
      input = await h.start();
    h.send(await waveform(500, 20, '30'));
    h.send(await waveform(100, 14, '25'), true);
    expect(input.position(120)).toBe(7);
    h.send(await waveform(200, 12, '25'));
    const before = input.position(120);
    expect(before).toBeCloseTo(210 / 25);
    h.track.muted = true;
    h.track.onmute!();
    h.send(await waveform(600, 12, '25'));
    expect(input.status(h.now(), 120).state).toBe('held');
    expect(input.position(120)).toBe(before);
    h.track.onended!();
    expect(input.status(h.now(), 120).reason).toMatch(/disconnected/);
    expect(h.port.onmessage).toBeNull();
    expect(h.close).toHaveBeenCalledOnce();
  });

  it('takes the selected channel through a zero-output worklet and tears down on pagehide', async () => {
    const h = hardware();
    expect(h.capture).not.toHaveBeenCalled();
    const input = await h.start();
    expect(h.capture).toHaveBeenCalledWith({
      video: false,
      audio: expect.objectContaining({
        echoCancellation: false,
        autoGainControl: false,
        noiseSuppression: false,
        deviceId: { exact: 'line' },
        channelCount: { ideal: 2 },
      }),
    });
    expect(h.worklet).toHaveBeenCalledWith(
      expect.anything(),
      'studio-ltc-channel',
      expect.objectContaining({
        numberOfOutputs: 0,
        processorOptions: { channel: 2 },
        channelInterpretation: 'discrete',
      }),
    );
    expect(h.source.connect).toHaveBeenCalledWith(h.sink);
    window.dispatchEvent(new Event('pagehide'));
    input.close();
    expect(input.status(h.now(), 120).state).toBe('stopped');
    for (const stop of [h.track.stop, h.port.close, h.close, h.sink.disconnect, h.source.disconnect])
      expect(stop).toHaveBeenCalledOnce();
  });

  it('stops a late permission grant even after cancellation', async () => {
    const h = hardware();
    let grant!: () => void;
    h.capture.mockReturnValueOnce(
      new Promise((resolve) => {
        grant = () => resolve(h.stream);
      }),
    );
    const pending = h.start();
    h.controller.abort();
    await expect(pending).rejects.toThrow();
    expect(h.close).toHaveBeenCalledOnce();
    grant();
    await Promise.resolve();
    expect(h.track.stop).toHaveBeenCalledOnce();
    expect(h.worklet).not.toHaveBeenCalled();
  });

  it('rejects unsafe settings before requesting access and releases resources on failure', async () => {
    const h = hardware();
    for (const invalid of [
      { channel: 0 },
      { channel: 2.5 },
      { origin: framesPerDay('25') },
      { trim: Infinity },
      { trim: 5001 },
    ]) {
      await expect(h.start({ ...options, ...invalid })).rejects.toThrow();
    }
    expect(h.capture).not.toHaveBeenCalled();
    await expect(h.start({ ...options, channel: 3 })).rejects.toThrow(/channel/);
    expect(h.close).toHaveBeenCalledOnce();
    expect(h.track.stop).toHaveBeenCalledOnce();
    h.capture.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    await expect(h.start()).rejects.toThrow(/Allow audio/);
    expect(h.close).toHaveBeenCalledTimes(2);
    h.module.mockRejectedValueOnce(Error('worklet failed'));
    await expect(h.start()).rejects.toThrow(/worklet failed/);
    expect(h.track.stop).toHaveBeenCalledTimes(2);
    expect(h.close).toHaveBeenCalledTimes(3);
  });
});
