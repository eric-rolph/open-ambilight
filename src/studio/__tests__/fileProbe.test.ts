import { describe, expect, it, vi } from 'vitest';
import { fileProbe } from '../fileProbe';
import { analyzeSpectrumBins, createAgcOnsetState } from '../../driver/audioReactive';

const rate = 48000;
function buffer(...channels: Float32Array[]) {
  return {
    numberOfChannels: channels.length,
    sampleRate: rate,
    length: channels[0].length,
    getChannelData: (channel: number) => channels[channel],
  } as AudioBuffer;
}

function note(hz: number, t: number) {
  return 0.2 * Math.sin(2 * Math.PI * hz * t);
}

const passage = Float32Array.from({ length: 4 * rate }, (_, i) => {
  const t = i / rate;
  if (t >= 0.5 && t < 0.88) return note(93.75, t);
  if (t >= 1.5 && t < 1.85) return note(7500, t);
  if (t >= 2.5 && t < 2.88) return note(1500, t);
  return 0;
});

describe('offline file probe', () => {
  it('measures the local signal and attack envelopes independently of the beat clock', () => {
    const sample = fileProbe(buffer(passage), 103, 0.131, 1);
    expect(sample(0.49).overall).toBe(0);
    const low = sample(0.5);
    expect(low.bass).toBeGreaterThan(0.4);
    expect(low.kickOnset).toBeGreaterThan(0.9);
    expect(low.kickOnset).toBeGreaterThan(sample(0.71).kickOnset);
    const high = sample(1.5);
    expect(high.treble).toBeGreaterThan(high.bass);
    expect(high.hihatOnset).toBeGreaterThan(0.8);
    expect(high.kickOnset).toBeLessThan(0.01);
    const mid = sample(2.5);
    expect(mid.mid).toBeGreaterThan(mid.treble);
    expect(mid.snareOnset).toBeGreaterThan(0.8);
    expect(sample(3.8).overall).toBe(0);
    expect(fileProbe(buffer(passage), 103, 0.131, 0.5)(0.5).bass).toBeCloseTo(low.bass / 2);
  });

  it('matches the expected Web Audio bin levels and playback AGC for a known tone', () => {
    // Bin 16 is isolated from its negative-frequency image. Its Blackman
    // sidebands have coefficients 0.25 and 0.04, and center coefficient 0.42.
    const pcm = Float32Array.from({ length: rate }, (_, i) => note(1500, i / rate));
    const sample = fileProbe(buffer(pcm), 120, 0, 1);
    const bins = new Uint8Array(256);
    const state = createAgcOnsetState();
    for (let n = 1; n <= 12; n++) {
      for (let k = 14; k <= 18; k++) {
        const magnitude = 0.1 * [0.42, 0.25, 0.04][Math.abs(k - 16)] * (1 - 0.5 ** n);
        bins[k] = Math.min(255, ((20 * Math.log10(magnitude) + 100) * 255) / 70);
      }
      const expected = analyzeSpectrumBins(bins, 1, state, (n * 1000) / 60);
      const frame = sample((n - 0.5) / 60);
      expect(frame.bands5).toEqual(expected.bands5);
      expect(frame.snareOnset).toBe(expected.snareOnset);
    }
  });

  it('honors fractional tempos, pickup and sub-frame phases even on silence', () => {
    const sample = fileProbe(buffer(new Float32Array(4 * rate)), 127.25, 0.135, 1);
    expect(sample(0.06)).toMatchObject({ beatCount: 0, beatPhase: 0, overall: 0 });
    const t = 0.135 + (5.375 * 60) / 127.25;
    const frame = sample(t);
    expect(frame).toMatchObject({ bpmEstimate: 127.25, barCount: 1, barBeat: 1, beatCount: 5 });
    expect(frame.beatPhase).toBeCloseTo(0.375, 10);
    expect(sample(t + 0.001).beatPhase).toBeCloseTo(0.375 + 0.12725 / 60, 10);
    expect(sample(4).active).toBe(false);
    expect(sample(-1).overall).toBe(0);
    expect(sample(NaN).beatPhase).toBe(0);
  });

  it('downmixes both channels without changing, detaching or requiring playback of the source', () => {
    const first = passage.slice();
    const second = first.map((v) => -v);
    expect(fileProbe(buffer(first, second), 120, 0, 1)(0.5).overall).toBe(0);
    expect(fileProbe(buffer(new Float32Array(first.length), second), 120, 0, 1)(0.5).kickOnset).toBe(1);
    expect(first.every((v, i) => v === passage[i])).toBe(true);
  });

  it('replays fixed history on cold seeks and isolates cached frames from edits', () => {
    const copyFromChannel = vi.fn((out: Float32Array, _: number, start: number) => {
      for (let i = 0; i < out.length; i++) out[i] = passage[(start + i) % passage.length];
    });
    const long = {
      sampleRate: rate,
      length: 7200 * rate,
      numberOfChannels: 1,
      copyFromChannel,
    } as unknown as AudioBuffer;
    const sample = fileProbe(long, 120, 0, 1);
    expect(copyFromChannel).not.toHaveBeenCalled();
    const expected = sample(7198.5);
    expect(copyFromChannel.mock.calls.length).toBeLessThan(480);
    copyFromChannel.mockClear();
    const changed = sample(7198.5);
    changed.bands5[0] = 123;
    changed.mid = 123;
    expect(sample(7198.5)).toEqual(expected);
    expect(copyFromChannel).not.toHaveBeenCalled();
    sample(7198.52);
    expect(copyFromChannel).toHaveBeenCalledTimes(1);
    sample(7198.5 - 16);
    sample(7196);
    expect(sample(7198.5)).toEqual(expected);
    expect(sample(1.5)).toEqual(fileProbe(long, 120, 0, 1)(1.5));
  });
});
