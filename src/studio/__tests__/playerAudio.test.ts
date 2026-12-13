import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeSpectrumBins, createAgcOnsetState } from '../../driver/audioReactive';
import { preparePlayerAudio, createPlayerProbe, PLAYER_AUDIO_MAX_BYTES } from '../playerAudio';
import { createBlockReader, type SpectrumBlock } from '../playerAudio.worker';
import { createSpectrum } from '../playerAudioSpectrum';

function recording(rate: number, ...channels: Float32Array[]) {
  const length = channels[0].length;
  return {
    numberOfChannels: channels.length,
    sampleRate: rate,
    duration: length / rate,
    length,
    copyFromChannel(out: Float32Array, channel: number, start = 0) {
      out.set(channels[channel].subarray(start, start + out.length));
    },
  } as AudioBuffer;
}

// Mimic the browser's transfer semantics, including detachment on both sides.
function mockWorker(mode: 'read' | 'short' | 'stall' = 'read') {
  const stop = vi.fn();
  const sizes: number[] = [];
  vi.stubGlobal(
    'Worker',
    class {
      read?: ReturnType<typeof createBlockReader>;
      terminate = stop;
      onmessage!: (e: { data: Uint8Array }) => void;
      postMessage(payload: SpectrumBlock, transfer: ArrayBuffer[]) {
        const block = structuredClone(payload, { transfer });
        sizes.push(block.channels.reduce((sum, channel) => sum + channel.byteLength, 0));
        if (mode === 'stall') return;
        this.read ??= createBlockReader(block.channels.length);
        const result = mode === 'short' ? new Uint8Array(1) : this.read(block);
        const data = structuredClone(result, { transfer: [result.buffer] });
        queueMicrotask(() => this.onmessage({ data }));
      }
    },
  );
  return { stop, sizes };
}

function signal() {
  return new AbortController().signal;
}
const tone = (hz: number, t: number) => 0.2 * Math.sin(2 * Math.PI * hz * t);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('independent player recording preparation', () => {
  it('matches the Blackman sidebands, 0.5 smoothing and byte scaling for a bin-centered sine', async () => {
    mockWorker();
    const samples = Float32Array.from({ length: 48000 }, (_, i) => tone(1500, i / 48000));
    const bins = await preparePlayerAudio(recording(48000, samples), signal());
    expect(bins.length).toBe(40 * 256);
    for (let n = 1; n <= 12; n++) {
      const expected = new Uint8Array(256);
      for (let k = 14; k <= 18; k++) {
        const magnitude = 0.1 * [0.42, 0.25, 0.04][Math.abs(k - 16)] * (1 - 0.5 ** n);
        expected[k] = Math.min(255, ((20 * Math.log10(magnitude) + 100) * 255) / 70);
      }
      expect(bins.slice(256 * (n - 1), 256 * n)).toEqual(expected);
    }
  });

  it.each([8000, 44100, 48000])('streams %i Hz with a partial last frame and bounded PCM transfers', async (rate) => {
    const { sizes, stop } = mockWorker();
    const left = Float32Array.from({ length: 9 * rate + 17 }, (_, i) => tone(375, i / rate));
    const right = left.map((s) => -s * 0.3);
    const before = left.slice();
    const buffer = recording(rate, left, right);
    const progress: number[] = [];
    const bytes = await preparePlayerAudio(buffer, signal(), (n) => progress.push(n));
    expect(bytes.length).toBe(361 * 256);
    expect(sizes.length).toBeGreaterThan(1);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1024 * 1024);
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((v, i) => !i || v > progress[i - 1])).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
    expect(left.length).toBe(before.length);
    expect(left.every((v, i) => v === before[i])).toBe(true);
    expect(right.length).toBe(before.length);
    const reference = createSpectrum(2);
    for (let n = 0; n < 361; n++) {
      const end = Math.min(buffer.length, Math.round(((n + 1) * rate) / 40));
      const bins = reference.sample(buffer, end);
      expect(bins.every((v, i) => bytes[n * 256 + i] === v)).toBe(true);
    }
  });

  it('downmixes before the FFT, including speaker weighting and the omitted 5.1 LFE', async () => {
    mockWorker();
    const sound = Float32Array.from({ length: 4800 }, (_, i) => tone(375, i / 48000));
    const zero = new Float32Array(sound.length);
    const sample = (...channels: Float32Array[]) => preparePlayerAudio(recording(48000, ...channels), signal());
    expect((await sample(sound, sound.map((s) => -s))).some(Boolean)).toBe(false);
    expect(await sample(zero, zero, sound, sound, zero, zero)).toEqual(await sample(sound));
    expect((await sample(zero, zero, zero, sound, zero, zero)).some(Boolean)).toBe(false);
  });

  it('rejects invalid or oversized tracks before reading samples or opening a worker', async () => {
    const read = vi.fn();
    const huge = { length: 48000 * 14400, sampleRate: 48000, numberOfChannels: 2, copyFromChannel: read };
    expect(PLAYER_AUDIO_MAX_BYTES).toBe(128 * 1024 * 1024);
    await expect(preparePlayerAudio(huge as unknown as AudioBuffer, signal())).rejects.toThrow(/128 MiB/);
    await expect(preparePlayerAudio(recording(0, new Float32Array(1)), signal())).rejects.toThrow(/decoded/);
    expect(read).not.toHaveBeenCalled();
  });

  it('cancels cleanly between worker replies and rejects pre-cancelled requests without copying', async () => {
    const { stop, sizes } = mockWorker();
    const controller = new AbortController();
    const source = recording(48000, new Float32Array(48000 * 10));
    const analysis = preparePlayerAudio(source, controller.signal, (n) => {
      if (n > 0) controller.abort();
    });
    await expect(analysis).rejects.toMatchObject({ name: 'AbortError' });
    await expect(preparePlayerAudio(source, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(stop).toHaveBeenCalledOnce();
    expect(sizes).toHaveLength(1);
  });

  it('never accepts a truncated spectrum or leaves a stalled worker alive', async () => {
    const source = recording(8000, new Float32Array(30));
    const short = mockWorker('short');
    await expect(preparePlayerAudio(source, signal())).rejects.toThrow(/incomplete/i);
    expect(short.stop).toHaveBeenCalledOnce();
    vi.useFakeTimers();
    const hung = mockWorker('stall');
    const check = expect(preparePlayerAudio(source, signal())).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(30000);
    await check;
    expect(hung.stop).toHaveBeenCalledOnce();
  });
});

describe('headless player probe', () => {
  it('follows bass, snare and air in a recording without a playback device or wall clock', async () => {
    mockWorker();
    const pcm = Float32Array.from({ length: 4 * 48000 }, (_, i) => {
      const t = i / 48000;
      if (t >= 0.5 && t < 0.75) return tone(93.75, t);
      if (t >= 1.5 && t < 1.75) return tone(1500, t);
      if (t >= 2.5 && t < 2.75) return tone(7500, t);
      return 0;
    });
    const bins = await preparePlayerAudio(recording(48000, pcm), signal());
    const probe = createPlayerProbe(bins, 1);
    expect(probe(0.49).overall).toBe(0);
    expect(probe(0.5).kickOnset).toBeGreaterThan(0.9);
    expect(probe(0.7).kickOnset).toBeLessThan(0.4);
    expect(probe(1.5).snareOnset).toBeGreaterThan(0.8);
    expect(probe(2.5).hihatOnset).toBeGreaterThan(0.8);
    expect(probe(3.9).overall).toBe(0);
    expect(createPlayerProbe(bins, 0.5)(0.5).bass).toBeCloseTo(probe(0.5).bass / 2);
  });

  it('replays skipped ticks, holds pauses, isolates caller edits and resets on seeks and loops', () => {
    const bins = new Uint8Array(256 * 40 * 19);
    for (let i = 0; i < 760; i++) if (i % 20 === 0) bins.fill(200, i * 256 + 1, i * 256 + 7);
    const state = createAgcOnsetState();
    const probe = createPlayerProbe(bins, 1);
    for (let i = 0; i < 260; i++) {
      const expected = analyzeSpectrumBins(bins.subarray(i * 256, (i + 1) * 256), 1, state, (i + 1) * 25);
      if (i % 3) continue;
      const output = probe(i / 40);
      expect(output).toEqual(expected);
      output.bands5[0] = 999;
      output.kickOnset = 99;
      expect(probe(i / 40 + 0.01)).toEqual(expected);
    }
    for (const at of [18.25, 6.25, 0, 4.5, 0.5]) expect(probe(at)).toEqual(createPlayerProbe(bins, 1)(at));
    for (const at of [-1, NaN, Infinity, 19]) expect(probe(at)).toMatchObject({ active: false, overall: 0 });
    expect(probe(0)).toEqual(createPlayerProbe(bins, 1)(0));
    expect(() => createPlayerProbe(new Uint8Array(257), 1)).toThrow(/length/);
  });
});
