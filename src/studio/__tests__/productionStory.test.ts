import { describe, expect, it } from 'vitest';
import { neutralArc } from '../arcLook';
import { arcFallback, type ArcEvidence } from '../arcMusic';
import { ArcAnalyzer } from '../arcMusic.worker';
import { productionNightfall } from '../nightfallRig';
import { recordingMap } from '../nightfallRecording';
import { createShow } from '../presets';
import { productionStory } from '../productionStory';

function score(names: string[], times = names.map((_, i) => i * 6), end = times.at(-1)! + 6) {
  const show = createShow('blank');
  show.bpm = 120;
  show.cues = names.map((name, i) => ({ ...show.cues[0], id: 'cue' + i, name, time: times[i], notes: '' }));
  show.duration = end;
  return show;
}
function evidence(energy: number, extra: Partial<ArcEvidence> = {}): ArcEvidence {
  return { energy, bass: energy, air: energy, attacks: energy, tone: energy, rise: 0, reason: '', ...extra };
}
const signals = (...levels: number[]) => levels.map((x) => evidence(x));

describe('Musical direction across the full score', () => {
  it('paces the four recorded Nightfall entrances, the two short suspensions and the final reprise', () => {
    const s = productionNightfall(false, 'redrocks');
    const m = arcFallback(s, recordingMap().moments);
    const source = JSON.stringify({ s, m });
    const beats = productionStory(s, m);
    const hits = beats.flatMap((x, i) => (x.role === 'impact' ? [i] : []));
    expect(hits).toEqual([6, 11, 22, 27]);
    expect(hits.map((i) => beats[i].anchor)).toEqual([undefined, 6, 6, 6]);
    for (const i of hits) {
      expect(beats[i - 1].role).toBe('withhold');
      expect(beats[i].contrast).toBeGreaterThan(40);
      expect(beats[i].accent).toBe(s.cues[i].time);
    }
    expect(beats[27].target).toBe(Math.max(...beats.map((b) => b.target)));
    expect(beats[0].role).toBe('introduce');
    expect(beats[16].role).toBe('release');
    expect(beats.at(-1)).toMatchObject({ role: 'release', anchor: 0 });
    expect(beats.at(-1)!.target).toBeLessThan(beats[0].target);
    expect(productionStory(s, m)).toEqual(beats);
    expect(JSON.stringify({ s, m })).toBe(source);
  });

  it('tracks the strongest measured onset rather than quantizing it to the cue entry', () => {
    const rate = 12000;
    const s = score(['Opening', 'Build', 'Drop', 'Outro'], [0, 2, 4, 6], 8);
    const samples = Float32Array.from({ length: 8 * rate }, (_, i) => {
      const t = i / rate;
      return t >= 4.27 && t < 6
        ? 0.9 * Math.sin(2 * Math.PI * 70 * t)
        : 0.12 * Math.sin(2 * Math.PI * 440 * t);
    });
    const scan = new ArcAnalyzer({
      times: [0, 2, 4, 6],
      bpm: s.bpm,
      rate,
      length: samples.length,
      duration: s.duration,
      offset: 0,
    });
    scan.push([samples]);
    const meters = scan.finish();
    expect(meters[2].peak).toBeCloseTo(4.27, 1);
    const beats = productionStory(s, meters);
    expect(beats[1].role).toBe('withhold');
    expect(beats[2]).toMatchObject({ role: 'impact', accent: meters[2].peak });
  });

  it('reserves space before an unlabelled band entrance, including when the level meter barely changes', () => {
    const s = score(['One', 'Two', 'Three', 'Four']);
    const m = Array.from({ length: 4 }, () => evidence(69, { bass: 7, attacks: 28, tone: 88 }));
    const calm = productionStory(s, m);
    m[2] = evidence(72, { bass: 92, attacks: 72, peak: 12.095 });
    m[3] = evidence(72, { bass: 88, attacks: 67 });
    const beat = productionStory(s, m);
    expect(beat[2]).toMatchObject({ role: 'impact', accent: 12.095 });
    expect(beat[1].role).toBe('withhold');
    expect(beat[1].target).toBeLessThan(calm[1].target);
    expect(beat[3].target).toBeLessThan(beat[2].target);
  });

  it('selects two separated entrances over a competing, louder middle hit', () => {
    const s = score(
      ['Opening', 'Drop', 'Break', 'Drop', 'Break', 'Finale', 'Afterglow'],
      [0, 9, 11, 14, 16, 19, 24],
      38,
    );
    const beats = productionStory(s, signals(30, 78, 21, 100, 21, 78, 21));
    expect(beats.flatMap((v, i) => (v.role === 'impact' ? [i] : []))).toEqual([1, 5]);
  });

  it('avoids visual reprises across a change of texture or a live passage', () => {
    const s = score(
      ['Opening', 'Drop', 'Break', 'Drop', 'Break', 'Drop', 'Break', 'Finale'],
      [0, 8, 16, 24, 32, 40, 48, 56],
      96,
    );
    const m = signals(19, 90, 28, 90, 28, 90, 28, 90);
    m[3].bass = 8;
    m[5].source = 'Live input';
    s.cues[7].phraseFamily = 4;
    const beats = productionStory(s, m);
    for (const i of [1, 3, 5, 7]) {
      expect(beats[i].role).toBe('impact');
      expect(beats[i].anchor).toBeUndefined();
    }
  });

  it('keeps short takes, silence and flat material honest', () => {
    const one = score(['A'], [0], 1);
    expect(productionStory(one, [evidence(38)])[0]).toMatchObject({
      role: 'introduce',
      contrast: 0,
      accent: 0,
    });
    const s = score(
      Array(64).fill('Drop'),
      Array.from({ length: 64 }, (_, i) => i / 32),
      2,
    );
    expect(
      productionStory(
        s,
        s.cues.map(() => evidence(80)),
      ).filter((b) => b.role === 'impact'),
    ).toHaveLength(1);
    expect(
      productionStory(
        s,
        s.cues.map(() => evidence(0, { peak: 1 })),
      ),
    ).toEqual(
      s.cues.map((c) =>
        expect.objectContaining({
          role: 'release',
          accent: c.time,
          target: 0,
          contrast: 0,
        }),
      ),
    );
    const flat = score(Array(48).fill('A'));
    const beats = productionStory(
      flat,
      flat.cues.map(() => evidence(77, { attacks: 92 })),
    );
    expect(beats.some((b) => b.role === 'impact')).toBe(false);
    expect(beats[1].target).toBe(beats.at(-1)!.target);
  });

  it('keeps backward phrase anchors through chained reprises, stale references and a louder return', () => {
    const s = score(['Prelude', 'Theme', 'Solo', 'Theme', 'Bridge', 'Finale', 'Outro']);
    s.cues[1].phraseFamily = s.cues[3].phraseFamily = 0;
    const m = signals(34, 60, 63, 70, 34, 98, 14);
    m[0].repeat = 0;
    m[1].repeat = 4;
    m[2].repeat = -1;
    m[5].repeat = 3;
    const beats = productionStory(s, m);
    expect(beats.slice(0, 3).every((b) => b.anchor === undefined)).toBe(true);
    expect(beats[3]).toMatchObject({ role: 'return', anchor: 1 });
    expect(beats[5]).toMatchObject({ role: 'impact', anchor: 1 });
    expect(beats[6]).toMatchObject({ role: 'release', anchor: 0 });
  });

  it('keeps every role, accent and anchor inside bounds across an irregular 512-cue score', () => {
    const s = score(
      Array.from({ length: 512 }, (_, i) => (i % 13 === 7 ? 'Drop' : 'A')),
      Array.from({ length: 512 }, (_, i) => i * 1.07 + (i % 7) * 0.11),
    );
    const m = s.cues.map((c, i) => evidence((i * 71) % 101, { peak: c.time + 0.55, repeat: (i % 21) - 2 }));
    const beats = productionStory(s, m);
    expect(beats).toHaveLength(s.cues.length);
    for (const [i, b] of beats.entries()) {
      expect(b.target).toBeGreaterThanOrEqual(0);
      expect(b.target).toBeLessThanOrEqual(100);
      expect(Number.isInteger(b.target)).toBe(true);
      expect(b.contrast).toBe(i ? b.target - beats[i - 1].target : 0);
      expect(b.accent).toBeGreaterThanOrEqual(s.cues[i].time);
      expect(b.accent).toBeLessThan(s.cues[i + 1]?.time ?? s.duration);
      expect(b.anchor === undefined || (b.anchor >= 0 && b.anchor < i)).toBe(true);
      expect(b.reason.length).toBeLessThanOrEqual(160);
    }
  });

  it('preserves locked levels and observed live times, rejects stale peaks and never fabricates an accent in silence', () => {
    const s = score(['One', 'Two', 'Three', 'Four']);
    const m = signals(0, 53, 81, 21);
    s.cues[1].arc = { ...neutralArc(), level: 19, locked: true };
    m[0].peak = 1;
    m[1].peak = 5.999;
    m[2].peak = 12.73;
    m[3].peak = s.duration;
    m[2].source = 'Live input';
    const beats = productionStory(s, m);
    expect(beats[1].target).toBe(19);
    expect(beats[1].reason).toMatch(/locked/);
    expect(beats[2].contrast).toBe(beats[2].target - 19);
    expect(beats.map((b) => b.accent)).toEqual([0, 6, 12.73, 18]);
    expect(() => productionStory(s, m.slice(1))).toThrow(/analysis/);
    m[0].tone = NaN;
    expect(() => productionStory(s, m)).toThrow(/evidence/);
  });
});
