import { describe, expect, it } from 'vitest';
import { scoreAccents, type AccentStyle } from '../accentScore';
import { sampleChoreography, validateChoreography } from '../choreography';
import { measureHits } from '../musicHits';
import { validateShow } from '../model';
import { nightfallRecordingShow, recordingMap } from '../nightfallRecording';
import { createShow } from '../presets';
import { activeRoles, builtIn, initialDirection, stageMap } from '../score';
import type { SongMap } from '../songScan';

function song(): SongMap {
  return {
    duration: 8, bpm: 120, offset: 0.02,
    moments: [0, 4].map(time => ({
      time, scene: time ? 'drop' : 'build', confidence: 1, reason: 'test',
      energy: 0.75, brightness: 0.8, bass: 0.65, motif: 2,
    })),
    hits: [
      { time: 0.37, band: 'mid', strength: 1 },
      { time: 1.283, band: 'high', strength: 1 },
      { time: 4, band: 'low', strength: 1 },
      { time: 4.39, band: 'mid', strength: 0.5 },
    ],
  };
}

function draft(style: AccentStyle, template = 'arena', map = song(), motion = 1) {
  const s = createShow(template);
  s.duration = map.duration;
  s.bpm = map.bpm;
  s.cues = stageMap(map, builtIn('prism'), { ...initialDirection, accents: style, motion },
    activeRoles(s.fixtures), s.fixtures);
  return validateShow(s);
}

describe('measured accents', () => {
  it('marks leading edges at recording time, suppresses silence and avoids counting a kick twice', () => {
    const energy = new Float32Array(230), air = energy.slice(), bass = energy.slice();
    air.fill(1, 4, 12);
    energy.fill(0.8, 37, 52);
    bass.fill(1, 79, 94);
    energy.fill(0.95, 79, 94);
    air.fill(0.75, 168, 197);
    energy.fill(0.08, 165, 198);
    expect(measureHits(100, energy, bass, air).map(h => [h.time, h.band]))
      .toEqual([[0.37, 'mid'], [0.79, 'low'], [1.68, 'high']]);
  });

  it('samples real pickups, leaves room before impact and lands the floor on the drop', () => {
    const [build, drop] = draft('concert').cues;
    const at = (name: string, sec: number) => sampleChoreography(
      build.layers.find(l => l.name.startsWith(name))!, 2 * sec,
    ).level;
    expect(at('Call', 0.37)).toBeCloseTo(0.9175);
    expect(at('Answer', 0.37)).toBe(0);
    expect(at('Answer', 1.283)).toBe(1);
    expect(at('Breath', 3)).toBe(0);
    expect(at('Breath', 3.97)).toBe(1);
    expect(sampleChoreography(drop.layers.find(l => l.name.startsWith('Bass'))!, 0).level).toBe(1);
  });

  it('preserves locked passages, silence, off and static direction, with a pixel-only detail option', () => {
    const map = song(), s = draft('off');
    s.cues[0].arc = { level: 80, width: 100, palette: 'source', motion: 70, shape: 'steady', locked: true };
    const before = structuredClone(s.cues);
    scoreAccents(s.cues, map, s.fixtures, 'off', 1, 1);
    scoreAccents(s.cues, { ...map, hits: [] }, s.fixtures, 'concert', 1, 1);
    expect(s.cues).toEqual(before);
    scoreAccents(s.cues, map, s.fixtures, 'concert', 1, 1);
    expect(s.cues[0]).toEqual(before[0]);
    expect(s.cues[1]).not.toEqual(before[1]);
    for (const d of [draft('detail'), draft('concert', 'strip120'), draft('concert', 'arena', map, 0)]) {
      const parts = d.cues.flatMap(c => c.layers.filter(l => l.name.startsWith('Call')));
      expect(parts.length).toBe(2);
      expect(parts.every(l => !l.movement && !l.mask)).toBe(true);
    }
  });

  it('coordinates parts by position regardless of patch order and respects disabled fixtures', () => {
    const s = draft('off');
    const disabled = s.fixtures.find(f => f.group === 'truss')!;
    disabled.enabled = false;
    const parts = (reverse: boolean) => {
      const cues = structuredClone(s.cues);
      scoreAccents(cues, song(), reverse ? s.fixtures.slice().reverse() : s.fixtures, 'concert', 1, 1);
      return cues.flatMap(c => c.layers.filter(l => l.name.match(/^(Call|Answer|Bass) ·/)).map(l => l.mask));
    };
    expect(parts(false)).toEqual(parts(true));
    expect(parts(false).flat()).not.toContain(disabled.id);
  });

  it('bounds envelopes on busy recordings and leaves both ends of the arrangement editable', () => {
    const map = song();
    map.duration = 75;
    map.hits = Array.from({ length: 7500 }, (_, i) =>
      ({ time: i / 100, band: i % 2 ? 'low' : 'high', strength: 0.85 }));
    for (const cue of draft('concert', 'strip120', map).cues) {
      const part = cue.layers.find(l => l.name.startsWith('Call'))!;
      validateChoreography(part.choreography);
      expect(part.choreography!.keys.at(-2)!.at).toBeGreaterThan(part.choreography!.beats / 2);
    }
  });

  it('alternates floor banks on full kicks and holds a regular half-time groove between drops', () => {
    const s = nightfallRecordingShow();
    const strikes = (i: number) => s.cues[i].layers.filter(l => l.name.startsWith('Bass ·'))
      .flatMap(l => l.choreography!.keys.filter(k => k.level! >= 0.5).map(k => Math.round(k.at)))
      .sort((a, b) => a - b);
    for (const i of [6, 11, 22, 27]) {
      expect(strikes(i)).toEqual(Array.from({ length: 16 }, (_, j) => j));
      expect(strikes(i + 1)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    }
    const wall = s.cues[6].layers.find(l => l.name.startsWith('Canyon'))!;
    expect(wall.mask).toHaveLength(24);
    expect(s.fixtures.filter(f => wall.mask!.includes(f.id)).every(f => f.focus === 'Rock face')).toBe(true);
    expect(nightfallRecordingShow('arena').cues[6].layers.some(l => l.name.startsWith('Canyon'))).toBe(false);
  });

  it('keeps the original timing, effect tracks, holds, specials and final blackout on both rigs', () => {
    const map = recordingMap();
    for (const rig of ['arena', 'amphitheatre'] as const) {
      const base = nightfallRecordingShow(rig, 'off'), s = nightfallRecordingShow(rig);
      expect(s.effects).toEqual(base.effects);
      expect(s.cues.map(c => c.time)).toEqual(base.cues.map(c => c.time));
      expect(s.cues.at(-1)).toEqual(base.cues.at(-1));
      const reserved = base.cues.flatMap(c => c.layers.flatMap(l => l.mask ?? []));
      s.cues.forEach((c, i) => {
        if (map.moments[i].scene === 'suspense') expect(c).toEqual(base.cues[i]);
        for (const l of c.layers.filter(l => l.name.match(/^(Call|Answer|Bass) ·/))) {
          expect(l.mask?.some(id => reserved.includes(id))).toBe(false);
          validateChoreography(l.choreography);
          for (const k of l.choreography.keys.filter(k => k.level! > 0.4)) {
            const time = c.time + k.at * 60 / s.bpm;
            expect(map.hits!.some(h => Math.abs(h.time - time) < 1e-6)).toBe(true);
          }
        }
      });
    }
  });
});

it('writes short, editable camera accents on detected peaks and the release', () => {
  for (const template of ['arena', 'amphitheatre', 'strip120']) {
    const show = draft('photographic', template);
    for (const [index, cue] of show.cues.entries()) {
      const layer = cue.layers.find(l => l.name.startsWith('Camera flash'))!;
      expect(layer.mask?.length).toBeGreaterThan(0);
      expect(layer.inheritMotion).toBe(true);
      const beat = index ? 0 : 1.283 * 2;
      expect(sampleChoreography(layer, beat).level).toBeGreaterThan(.6);
      expect(sampleChoreography(layer, beat + .5).level).toBe(0);
    }
  }
});
