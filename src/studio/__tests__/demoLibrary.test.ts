import { describe, expect, it } from 'vitest';
import { archive, concertLink, demoSlot, guideCommand, isMix, lessons, mixes, performances } from '../demoLibrary';
import { recordingAnalysis, recordingHash, recordingLength } from '../nightfallRecording';
import { pixelOn } from '../pixelLook';
import { compareScoreSample } from '../scoreSample';

describe('Nightfall demo library', () => {
  it('lists one performance per song and keeps all other mixes reachable through the guide', () => {
    expect(performances.map(([action]) => action)).toEqual(['concert:showcase', 'concert:who-else']);
    expect(guideCommand[0]).toBe('nightfallGuide');
    const archived = archive.map(([action]) => action.split(':')[1]);
    const guided = lessons.map(l => l.mix);
    expect([...guided, ...archived.filter(isMix)].sort()).toEqual(Object.keys(mixes).sort());
    expect(archived).toEqual(expect.arrayContaining(['nightfall', 'nightfall-original']));
    expect(archived).not.toContain('showcase');
  });

  it('preserves the legacy routes and independent save slots', () => {
    expect(demoSlot('nightfall-original')).toBe('nightfall');
    expect(demoSlot('nightfall')).toBe('nightfall-extended');
    for (const id of ['nightfall-original', 'nightfall', 'who-else']) {
      expect(concertLink(id, 96)).toBe('./?show=' + id);
    }
    for (const id of Object.keys(mixes)) expect(demoSlot(id)).toBe('nightfall-extended-' + id);
    for (const id of ['constructor', '__proto__', 'missing']) expect(concertLink(id)).toBeUndefined();
  });

  it('starts the featured performance at zero and opens studies at the lesson or chosen playhead', () => {
    expect(concertLink('showcase', 95)).toBe('./?show=nightfall&mix=showcase&at=0.000');
    for (const { mix, at } of lessons) {
      const href = (time?: number) => new URL(concertLink(mix, time, true)!, 'https://example.org/').searchParams;
      expect(href().get('mix')).toBe(mix);
      expect(href().get('paused')).toBe('1');
      expect(href().get('at')).toBe(at.toFixed(3));
      expect(href(recordingLength).get('at')).toBe(at.toFixed(3));
      expect(href(95.075).get('at')).toBe('95.075');
    }
    expect(concertLink('touring', undefined, true)).toContain('&panel=modes');
    expect(concertLink('redrocks', undefined, true)).toContain('&row=36&seat=94');
  });

  it.each(['showcase', 'counterpoint', 'voices', 'stems'] as const)(
    'demonstrates a real change in the selected %s cue on the same recording and timeline',
    mix => {
      const { comparison, at } = lessons.find(l => l.mix === mix)!;
      const { start, end } = comparison!.passage;
      expect(start).toBeLessThan(at);
      expect(end).toBeGreaterThan(at);
      expect(end - start).toBeGreaterThan(3);
      expect(end - start).toBeLessThan(8);
      const left = comparison!.create();
      const right = mixes[mix].create();
      expect([left.beatSha256, right.beatSha256]).toEqual([recordingHash, recordingHash]);
      expect(left.cues.map(c => [c.id, c.time])).toEqual(right.cues.map(c => [c.id, c.time]));
      const { frame, slots } = compareScoreSample(left, right, at, recordingAnalysis(at, 1), mix);
      expect(slots).toBeGreaterThan(0);
      const i = frame.row.index;
      const before = left.cues[i], after = right.cues[i];
      if (mix === 'showcase') {
        expect(before.layers.some(l => l.name.startsWith('Release'))).toBe(false);
        expect(after.layers.filter(l => l.name.startsWith('Release'))).toHaveLength(3);
      } else if (mix === 'counterpoint') {
        const wall = right.fixtures.filter(f => f.kind === 'matrix');
        expect(wall.reduce((n, f) => n + f.ledCount, 0)).toBe(8192);
        expect(pixelOn(before, 'matrix')).toBeUndefined();
        expect(pixelOn(after, 'matrix')?.pattern).toBe('ripple');
      } else if (mix === 'voices') {
        expect(comparison!.camera).toBe('pixels');
        expect(pixelOn(before, 'matrix')).toEqual(pixelOn(after, 'matrix'));
        expect(before.pixelTracks?.length ?? 0).toBe(0);
        expect(pixelOn(after, 'strip-rim')).toMatchObject({ pattern: 'orbit', speed: -50 });
        expect(pixelOn(after, 'strip-ambient')?.pattern).toBe('ripple');
      } else {
        expect(before.layers.some(l => l.id.endsWith('-sub'))).toBe(false);
        expect(right.cues.some(c => c.layers.some(l => l.id.endsWith('-sub') && l.choreography))).toBe(true);
        expect(after.layers.find(l => l.id.endsWith('-space'))?.choreography).toBeDefined();
      }
    },
  );
});
