import { afterEach, describe, expect, it, vi } from 'vitest';
import { arcFallback, scanArc, type ArcEvidence } from '../arcMusic';
import { ArcAnalyzer, type ArcSetup } from '../arcMusic.worker';
import { createShow } from '../presets';
import type { Moment } from '../songScan';

const rate = 12000;
const sine = (hz: number, t: number) => Math.sin(Math.PI * 2 * hz * t);
function pcm(seconds: number, fn: (t: number) => number, hz = rate) {
  return Float32Array.from({ length: Math.round(seconds * hz) }, (_, i) => fn(i / hz));
}
function analyze(times: number[], channels: Float32Array[], setup: Partial<ArcSetup> = {}, chunk = 997) {
  const length = channels[0].length;
  const scan = new ArcAnalyzer({
    times,
    rate,
    bpm: 120,
    length,
    duration: length / rate,
    offset: 0,
    ...setup,
  });
  for (let i = 0; i < length; i += chunk) scan.push(channels.map((c) => c.subarray(i, i + chunk)));
  return scan.finish();
}

describe('Song Arc evidence', () => {
  it('measures independent channel powers, retains opposite phase and reads channels beyond a stereo pair', () => {
    const a = pcm(6, (t) => (t < 2 ? 0.45 * sine(60, t) : t < 4 ? 0.17 * sine(3800, t) : 0));
    const silent = new Float32Array(a.length);
    const mono = analyze([0, 2, 4], [a]);
    const stereo = analyze([0, 2, 4], [a, a.map((x) => -x)], {}, 8192);
    expect(stereo).toEqual(mono);
    const [bass, air, quiet] = analyze([0, 2, 4], [silent, silent, a]);
    expect(bass.bass).toBeGreaterThan(75);
    expect(bass.energy).toBeGreaterThan(air.energy);
    expect(air.air).toBeGreaterThan(75);
    expect(air.bass).toBeLessThan(10);
    expect(quiet).toMatchObject({ energy: 0, bass: 0, air: 0, tone: 0, attacks: 0, rise: 0 });
    expect(quiet.peak).toBeUndefined();
  });
  it('finds the strongest new attack on the show clock, not the longest loud note', () => {
    const a = pcm(6, (t) => {
      if (t < 2) return 0.4 * sine(440, t);
      if (t < 3) return 0;
      const u = t - 3.263;
      if (u < 0) return 0.12 * sine(440, t);
      if (u < 0.08) return 0.85 * sine(80, u) * Math.exp(-15 * u);
      return 0.3 * Math.min(1, (u - 0.08) / 1.1) * sine(440, t);
    });
    const [pad, rest, hit] = analyze([0, 4, 6], [a], { duration: 12 });
    expect(pad.tone).toBeGreaterThan(85);
    expect(rest.peak).toBeUndefined();
    expect(Math.abs(hit.peak! - 6.526)).toBeLessThan(0.025);
  });
  it('separates crescendo, decrescendo and an isolated bright crash without a lift', () => {
    const a = pcm(12, (t) => {
      const amp = t < 4 ? 0.03 + 0.12 * t : t < 8 ? 0.51 - 0.12 * (t - 4) : 0.13;
      return amp * sine(440, t) + (t >= 11.88 ? 0.72 * sine(3100, t) : 0);
    });
    const [up, down, flat] = analyze([0, 4, 8], [a]);
    expect(up.rise).toBeGreaterThan(40);
    expect(down.rise).toBeLessThan(-40);
    expect(Math.abs(flat.rise)).toBeLessThan(8);
    expect(flat.peak).toBeCloseTo(11.88, 2);
    expect(flat.repeat).toBeUndefined();
  });
  it.each([24000, 44100, 48000])('recognizes a layered A–B–A melody by ordered pitches at %i Hz', (hz) => {
    const a = [440, 550, 660, 330],
      b = [440, 660, 330, 550];
    const beat = 60 / 128;
    const audio = pcm(
      beat * 24,
      (t) => {
        const pos = t / beat,
          section = Math.floor(pos / 8),
          i = Math.floor(pos) % 4;
        const u = (pos % 1) * beat;
        const pitch = (section === 1 ? b : a)[i] * (u < beat / 2 ? 1 : 0.75);
        const hat = u - (section === 2 ? 0.75 : 0.5) * beat;
        return (
          0.18 * sine(pitch, t) +
          0.52 * sine(60, u) * Math.exp(-24 * u) +
          (hat > 0 ? 0.22 * sine(3900, hat) * Math.exp(-35 * hat) : 0)
        );
      },
      hz,
    );
    const rows = analyze([0, 8 * beat, 16 * beat], [audio], { bpm: 128, rate: hz, duration: 24 * beat });
    expect(rows[1].repeat).toBeUndefined();
    expect(rows[2].repeat).toBe(0);
    expect(rows[2].reason).toContain('cue 1');
  });
  it('distinguishes syncopated drum returns from a metronome and compares attack density with a sustained pad', () => {
    const a = pcm(24, (t) => {
      if (t >= 20) return 0.35 * sine(440, t);
      const seq = Math.floor(t / 4),
        pos = (t % 4) * 2,
        u = (pos % 1) * 0.5;
      const pattern = seq === 1 ? [1, 2, 1, 3] : [1, 3, 1, 2];
      const hat = u - pattern[Math.floor(pos) % 4] / 8;
      return (
        0.7 * sine(60, u) * Math.exp(-22 * u) +
        (seq < 3 && hat > 0 ? 0.55 * sine(3600, hat) * Math.exp(-40 * hat) : 0)
      );
    });
    const [start, b, again, click, click2, pad] = analyze([0, 4, 8, 12, 16, 20], [a]);
    expect(start.attacks).toBeGreaterThan(click.attacks);
    expect(click.attacks).toBeGreaterThan(pad.attacks);
    expect(start.tone).toBeLessThan(pad.tone);
    expect(b.repeat).toBeUndefined();
    expect(again.repeat).toBe(0);
    expect(click2.repeat).toBeUndefined();
  });
  it('keeps sub-sample cues finite, without creating hits in silence', () => {
    const a = pcm(1, (t) => (t >= 0.5 && t < 0.502 ? 0.5 : 0));
    const times = [0, 0.499999, 0.5, 0.502, 0.5020001, 0.5020002, 0.9];
    const rows = analyze(times, [a]);
    expect(rows).toHaveLength(times.length);
    expect(rows[2].peak).toBe(0.5);
    for (const [i, e] of rows.entries()) {
      if (i !== 2) expect(e.peak).toBeUndefined();
      for (const key of ['energy', 'bass', 'air', 'attacks', 'tone', 'rise'] as const) {
        expect(Number.isInteger(e[key])).toBe(true);
        expect(e[key]).toBeGreaterThanOrEqual(0);
        expect(e[key]).toBeLessThanOrEqual(100);
      }
    }
  });
  it('hears a drum acceleration over a steady pad without inferring a return on its own', () => {
    const a = pcm(20, (t) => {
      const pad = 0.3 * sine(440, t);
      if (t < 8) return pad;
      const speed = 2 ** (1 + Math.floor((t - 8) / 3));
      const u = t % (1 / speed);
      return pad + 0.5 * sine(3200, u) * Math.exp(-36 * u);
    });
    const [first, steady, roll] = analyze([0, 4, 8], [a]);
    expect(first.rise).toBe(0);
    expect(steady.peak).toBeUndefined();
    expect(steady.repeat).toBeUndefined();
    expect(roll.rise).toBeGreaterThan(30);
    expect(roll.attacks).toBeGreaterThan(steady.attacks + 40);
  });
  it('streams a long timeline through 512 cue boundaries without keeping the PCM', () => {
    const block = new Float32Array(rate * 10);
    const seconds = 600;
    const times = Array.from({ length: 512 }, (_, i) => (seconds * i) / 512);
    const worker = new ArcAnalyzer({
      times,
      rate,
      bpm: 115,
      length: seconds * rate,
      duration: seconds,
      offset: 0.21,
    });
    for (let i = 0; i < seconds / 10; i++) worker.push([block]);
    const evidence = worker.finish();
    expect(evidence).toHaveLength(times.length);
    expect(evidence.every((e) => !e.energy && e.peak === undefined && e.repeat === undefined)).toBe(true);
  });
  it('does not pool measurements from neighboring or partially read cues', () => {
    const setup = { rate, bpm: 120, length: 12, duration: 1, times: [0, 0.5], offset: 0 };
    const scan = new ArcAnalyzer(setup);
    expect(() => scan.push([Float32Array.of(0, NaN)])).toThrow(/PCM/);
    expect(() => new ArcAnalyzer(setup).finish()).toThrow(/early/);
  });
  it('keeps exact Director values and treats missing cues as estimates, even with identical names', () => {
    const show = createShow('strip120'),
      first = show.cues[0];
    show.cues = [0, 2, 5, 7].map((time, i) => ({ ...first, time, phraseFamily: i % 2 }));
    const m: Moment = {
      time: 2,
      scene: 'build',
      energy: 0.71,
      bass: 0.12,
      brightness: 0.89,
      confidence: 0.99,
      reason: 'Rolling drums',
      phrase: 0,
      motif: 2,
    };
    const copy = structuredClone(show);
    const rows = arcFallback(show, [m, { ...m, time: 7 }]);
    expect(rows[1]).toMatchObject({ energy: 71, bass: 12, air: 89, reason: 'Rolling drums' });
    expect(rows[1].repeat).toBeUndefined();
    expect(rows[2].repeat).toBe(0);
    expect(rows[3].repeat).toBe(1);
    expect(rows.every((e) => e.peak === undefined)).toBe(true);
    expect(show).toEqual(copy);
    expect(arcFallback(show)).toEqual(arcFallback(show));
  });
});

describe('Song Arc worker transfer', () => {
  afterEach(() => vi.unstubAllGlobals());
  function context() {
    const show = createShow('strip120');
    show.cues = show.cues.slice(0, 1);
    const data = pcm(25, (t) => 0.14 * sine(330, t));
    const copyFromChannel = vi.fn((block: Float32Array, _n: number, start: number) =>
      block.set(data.subarray(start, start + block.length)),
    );
    const buffer = {
      sampleRate: rate,
      length: data.length,
      numberOfChannels: 2,
      copyFromChannel,
    } as unknown as AudioBuffer;
    const stop = vi.fn();
    vi.stubGlobal(
      'Worker',
      class {
        analyzer?: ArcAnalyzer;
        terminate = stop;
        onmessage!: (event: { data: { next?: boolean; evidence?: ArcEvidence[] } }) => void;
        postMessage(
          payload: { setup: ArcSetup; channels: Float32Array[]; last: boolean },
          transfer: ArrayBuffer[],
        ) {
          const { setup, channels, last } = structuredClone(payload, { transfer });
          this.analyzer ??= new ArcAnalyzer(setup);
          this.analyzer.push(channels);
          queueMicrotask(() =>
            this.onmessage({ data: last ? { evidence: this.analyzer!.finish() } : { next: true } }),
          );
        }
      },
    );
    return { buffer, show, stop, copyFromChannel, data };
  }
  it('transfers bounded copies with monotonic progress and leaves the original playable', async () => {
    const { buffer, show, stop, copyFromChannel, data } = context();
    const progress: number[] = [];
    const rows = await scanArc(buffer, show, new AbortController().signal, (p) => progress.push(p));
    expect(rows).toHaveLength(1);
    expect(progress).toEqual([0, 262144 / data.length, 1]);
    expect(copyFromChannel).toHaveBeenCalledTimes(4);
    expect(stop).toHaveBeenCalledOnce();
    expect(data.length).toBe(25 * rate);
  });
  it('cancels between chunks without copying the rest or leaving the worker running', async () => {
    const { buffer, show, stop, copyFromChannel } = context();
    const controller = new AbortController();
    const scan = scanArc(buffer, show, controller.signal);
    controller.abort();
    await expect(scan).rejects.toMatchObject({ name: 'AbortError' });
    await expect(scanArc(buffer, show, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(copyFromChannel).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalledOnce();
  });
});
