import { afterEach, describe, expect, it, vi } from 'vitest';
import { scanTrack } from '../songScan';
import { SongAnalyzer } from '../songScan.worker';

const rate = 12000;
const pickup = 0.183;
function dance(bpm: number) {
  const beat = 60 / bpm;
  const pcm = new Float32Array(Math.floor((pickup + 112 * beat) * rate));
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate - pickup;
    if (t < 0) continue;
    const b = t / beat,
      phase = (b % 1) * beat,
      k = b % 48;
    const big = k >= 32 && b < 96;
    const build = k >= 20 && k < 31;
    const quiet = k >= 31 && k < 32;
    const groove = k >= 4 && k < 20 && b < 96;
    let signal = quiet ? 0 : 0.046 * Math.sin(t * 2 * Math.PI * (big ? 330 : 440));
    if (groove || big)
      signal +=
        (big ? 0.84 : 0.35) *
        Math.sin(2 * Math.PI * (57 * phase + 0.85 * (1 - Math.exp(-130 * phase)))) *
        Math.exp(-phase * 14);
    if (build)
      signal += ((0.15 * (k - 20)) / 11) * Math.sin(t * 2 * Math.PI * 3083) * Math.exp(-((k * 4) % 1) * 4);
    pcm[i] = signal;
  }
  return pcm;
}

function analyze(pcm: Float32Array) {
  const analyzer = new SongAnalyzer(rate, pcm.length);
  for (let i = 0; i < pcm.length; i += 32768) analyzer.push(pcm.subarray(i, i + 32768));
  return analyzer.finish();
}

describe('PCM music analysis', () => {
  it.each([102, 128, 160])('finds the pickup, rhythm and two actual drops at %i BPM', (bpm) => {
    const pcm = dance(bpm);
    const map = analyze(pcm);
    expect(map.duration).toBe(pcm.length / rate);
    expect(Math.abs(map.bpm - bpm)).toBeLessThan(0.2);
    expect(Math.abs(map.offset - pickup)).toBeLessThan(0.02);
    expect(map.moments.length).toBeLessThanOrEqual(90);
    expect(map.moments[0]).toMatchObject({ scene: 'intro', time: 0 });
    const drops = map.moments.filter((m) => m.scene === 'drop');
    expect(drops).toHaveLength(2);
    for (const [j, drop] of drops.entries()) {
      expect(Math.abs(drop.time - pickup - ((32 + 48 * j) * 60) / bpm)).toBeLessThan(0.025);
      const index = map.moments.indexOf(drop);
      expect(map.moments[index - 1].scene).toBe('suspense');
      expect(map.moments[index - 2].scene).toBe('build');
      expect(drop.bass).toBeGreaterThan(map.moments[index - 1].bass);
    }
    expect(drops[0].motif).toBe(drops[1].motif);
    expect(drops[0].motif).not.toBe(map.moments[0].motif);
    for (const [i, m] of map.moments.entries()) {
      expect(m.time).toBeGreaterThan(map.moments[i - 1]?.time ?? -1);
      expect(m.time).toBeLessThan(map.duration);
      for (const v of [m.energy, m.bass, m.brightness, m.confidence]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it.each([
    [8, false],
    [8, true],
    [16, false],
    [16, true],
  ] as const)('classifies beat %i as first groove or prepared drop (build = %s)', (entry, prepared) => {
    const beat = 60 / 138,
      start = 0.242;
    const pcm = new Float32Array(Math.floor((start + 48 * beat) * rate));
    for (let i = 0; i < pcm.length; i++) {
      const t = i / rate - start;
      if (t < 0) continue;
      const b = t / beat,
        phase = (b % 1) * beat;
      let a = 0.12 * Math.sin(2 * Math.PI * t * 587);
      if (prepared && b < entry) a += 0.18 * (b / entry) * Math.sin(2 * Math.PI * t * 3121);
      if ((b >= entry && b < 24) || b >= 32)
        a +=
          (b >= 32 ? 0.8 : 0.64) *
          Math.sin(2 * Math.PI * (54 * phase + 0.8 * (1 - Math.exp(-120 * phase)))) *
          Math.exp(-phase * 13);
      if ((prepared && b >= entry - 1 && b < entry) || (b >= 31 && b < 32)) a = 0;
      pcm[i] = a;
    }
    const { moments } = analyze(pcm);
    const drops = moments.filter((m) => m.scene === 'drop');
    expect(drops).toHaveLength(prepared ? 2 : 1);
    expect(Math.abs(drops.at(-1)!.time - (start + 32 * beat))).toBeLessThan(0.025);
    expect(moments.find((m) => Math.abs(m.time - (start + entry * beat)) < 0.03)?.scene).toBe(
      prepared ? 'drop' : 'groove',
    );
  });
  it('does not invent drops for quiet dynamics, an isolated hit, a brief clip or silence', () => {
    const quiet = dance(120).map((v) => 0.01 * v);
    const isolated = new Float32Array(rate * 24);
    for (let i = 0; i < isolated.length; i++) isolated[i] = 0.11 * Math.sin((2 * Math.PI * 220 * i) / rate);
    isolated.set(dance(128).subarray(182196, 184596), rate * 12);
    for (const pcm of [quiet, isolated, new Float32Array(10), new Float32Array(rate * 10)]) {
      const map = analyze(pcm);
      expect(map.moments.some((m) => m.scene === 'drop' || m.scene === 'suspense')).toBe(false);
      expect(map.offset).toBeGreaterThanOrEqual(0);
      expect(map.offset).toBeLessThan(60 / map.bpm);
    }
  });

  it('separates repeated melodies at different pitches even at similar volume', () => {
    const pcm = new Float32Array(88 * rate);
    for (let i = 0; i < pcm.length; i++) {
      const t = i / rate;
      const pitch = t >= 20 && t < 53 ? 330 : 440;
      pcm[i] = 0.13 * Math.sin(2 * Math.PI * t * pitch);
    }
    const moments = analyze(pcm).moments;
    expect(moments.at(-1)!.motif).toBe(moments[0].motif);
    expect(moments.some((m) => m.motif !== moments[0].motif)).toBe(true);
  });
});

describe('Music worker lifecycle', () => {
  afterEach(() => vi.unstubAllGlobals());
  const pcm = new Float32Array(300000).fill(0.1);
  const buffer = {
    length: pcm.length,
    sampleRate: rate,
    numberOfChannels: 1,
    copyFromChannel: (out: Float32Array, _: number, start: number) =>
      out.set(pcm.subarray(start, start + out.length)),
  } as AudioBuffer;
  it('transfers only a bounded copy and ends a cancelled job immediately', async () => {
    const terminate = vi.fn();
    let transferred = 0;
    vi.stubGlobal(
      'Worker',
      class {
        terminate = terminate;
        postMessage(data: unknown, transfer: ArrayBuffer[]) {
          transferred = transfer[0].byteLength;
          structuredClone(data, { transfer });
        }
      },
    );
    const controller = new AbortController();
    const task = scanTrack(buffer, controller.signal);
    controller.abort();
    await expect(task).rejects.toMatchObject({ name: 'AbortError' });
    expect(pcm.byteLength).toBe(1200000);
    expect(transferred).toBe(262144 * 4);
    expect(terminate).toHaveBeenCalledOnce();
    await expect(scanTrack(buffer, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('surfaces worker errors and releases worker resources', async () => {
    const terminate = vi.fn();
    vi.stubGlobal(
      'Worker',
      class {
        terminate = terminate;
        onerror!: (e: { message: string }) => void;
        postMessage() {
          this.onerror({ message: 'Worker failed' });
        }
      },
    );
    await expect(scanTrack(buffer)).rejects.toThrow('Worker failed');
    expect(terminate).toHaveBeenCalledOnce();
  });
});
