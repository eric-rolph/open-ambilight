import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { LiveArc, validateLiveReading } from '../arcLive';

const sound = { ...EMPTY_AUDIO_ANALYSIS, active: true, mid: 0.7, dominantPitch: 0.47 };
const meter = { energy: 0.54, bass: 0.81, brightness: 0.21 };
const quiet = { energy: 0, bass: 0, brightness: 0 };

describe('saved live measurements', () => {
  it('tracks separate percussion onsets when a stronger kick is still ringing', () => {
    const arc = new LiveArc();
    arc.push(1, { ...sound, kickOnset: 1 }, meter);
    arc.push(1.1, { ...sound, kickOnset: 0.7, hihatOnset: 0.4 }, meter);
    expect(arc.read(1.05, 1.2)?.peak).toBe(1.1);
  });
  it('neutralizes a trend over lost callbacks and discards multiple inactive seek positions', () => {
    const arc = new LiveArc();
    arc.push(1, sound, quiet);
    arc.push(4, sound, meter);
    arc.push(7, sound, meter);
    expect(arc.read(1, 7.1)?.rise).toBe(0);
    arc.push(6, EMPTY_AUDIO_ANALYSIS, quiet);
    arc.push(3, EMPTY_AUDIO_ANALYSIS, quiet);
    arc.push(2, sound, quiet);
    expect(arc.read(2.1, 9)).toBeUndefined();
    expect(arc.read(1, 2.1)?.energy).toBe(0);
  });
  it('summarizes the measured bands and sustained middle frequencies without inventing an attack', () => {
    const arc = new LiveArc();
    for (let i = 0; i < 120; i++) arc.push(i / 120, sound, meter);
    const row = arc.read(0, 1)!;
    expect(row).toMatchObject({ energy: 54, bass: 81, air: 21, attacks: 0, rise: 0 });
    expect(row.tone).toBeGreaterThan(70);
    expect(row).not.toHaveProperty('peak');
    expect(() => validateLiveReading(row)).not.toThrow();
  });
  it('keeps the strongest transient at its absolute cue time, ignores held decay and puts boundary attacks in the incoming cue', () => {
    const arc = new LiveArc();
    for (let i = 0; i < 100; i++) {
      const hit = i === 20 ? 0.6 : i === 48 ? 0.4 : i >= 50 && i < 65 ? 0.96 : 0;
      arc.push(10 + i / 100, { ...sound, kickOnset: hit }, meter);
    }
    expect(arc.read(10, 10.5)).toMatchObject({ peak: 10.2, attacks: 50 });
    expect(arc.read(10.5, 11)).toMatchObject({ peak: 10.5, attacks: 25 });
    expect(arc.read(10.55, 11)?.peak).toBeUndefined();
    expect(arc.read(10, 11)?.peak).toBe(10.5);
  });
  it('reports real rests and distinguishes them from missing sound or missing callbacks', () => {
    const arc = new LiveArc();
    arc.push(4, EMPTY_AUDIO_ANALYSIS, quiet);
    expect(arc.read(3, 6)).toBeUndefined();
    arc.push(6, { ...sound, snareOnset: 0.99 }, quiet);
    expect(arc.read(6, 7)).toEqual({
      start: 6,
      end: 7,
      energy: 0,
      bass: 0,
      air: 0,
      tone: 0,
      attacks: 0,
      rise: 0,
    });
    arc.push(30, sound, meter);
    expect(arc.read(7, 30)).toBeUndefined();
    expect(arc.read(29, 100)).toMatchObject({ energy: 54, rise: 0, tone: 0 });
    expect(arc.read(31, 35)).toBeUndefined();
  });
  it('compares energy in the first and last thirds independent of frame rate', () => {
    for (const rate of [60, 120, 180]) {
      const arc = new LiveArc();
      for (let i = 0; i < 3 * rate; i++)
        arc.push(i / rate, sound, { ...meter, energy: i < rate ? 0.1 : 0.9 });
      expect(arc.read(0, 3)?.rise).toBe(80);
    }
  });
  it('truncates superseded partial windows, preserves earlier cues and clears everything on a track change', () => {
    const arc = new LiveArc();
    arc.push(0.1, sound, meter);
    arc.push(1.001, sound, meter);
    arc.push(1.035, { ...sound, hihatOnset: 1 }, meter);
    arc.push(3, sound, meter);
    arc.push(1.02, sound, quiet);
    expect(arc.read(0, 1)?.energy).toBe(54);
    expect(arc.read(1, 2)?.energy).toBe(0);
    expect(arc.read(1, 2)?.peak).toBeUndefined();
    expect(arc.read(2, 4)).toBeUndefined();
    arc.reset();
    expect(arc.read(0, 4)).toBeUndefined();
  });
  it('rolls the history at two hours while preserving chronological queries across the wrap', () => {
    const arc = new LiveArc();
    for (let i = 0; i < 144002; i++) arc.push((i + 0.01) / 20, sound, meter);
    expect(arc.read(0, 0.1)).toBeUndefined();
    expect(arc.read(0.1, 0.15)?.energy).toBe(54);
    expect(arc.read(7199, 7201)?.energy).toBe(54);
    arc.push(7200.002, sound, quiet);
    expect(arc.read(7200, 7201)?.energy).toBe(0);
    expect(arc.read(7199, 7200)?.energy).toBe(54);
    arc.push(18000, sound, meter);
    expect(arc.read(0, 7300)).toBeUndefined();
  });
  it('requires complete plain percentages, valid capture intervals and exclusive end times', () => {
    const reading = {
      start: 1,
      end: 2,
      energy: 44,
      bass: 50,
      air: 13,
      attacks: 12,
      tone: 2,
      rise: -100,
      peak: 1,
    };
    expect(() => validateLiveReading(reading)).not.toThrow();
    const getter = Object.defineProperty({ ...reading }, 'peak', {
      get() {
        throw Error('unsafe getter');
      },
    });
    for (const p of [
      undefined,
      null,
      [],
      {},
      getter,
      Object.create(reading),
      ...[
        { energy: 1.5 },
        { energy: NaN },
        { peak: 2 },
        { peak: undefined },
        { peak: 0.99 },
        { end: Infinity },
        { end: 86401 },
        { start: -1 },
        { start: 2 },
        { tone: '4' },
        { attack: 12 },
        { attacks: 101 },
        { rise: -101 },
        { bass: -1 },
      ].map((change) => ({ ...reading, ...change })),
    ]) {
      expect(() => validateLiveReading(p)).toThrow(/live/);
    }
  });
});
