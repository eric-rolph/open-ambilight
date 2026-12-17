import { describe, expect, it } from 'vitest';
import { whoElseShow } from '../whoElse';
import { sampleChoreography } from '../choreography';
import { validateShow } from '../model';

describe('Who Else Did You Tell', () => {
  const show = whoElseShow();
  const cue = (name: string) => show.cues.find((c) => c.name === name)!;
  it('opens a fully editable project with stable fixture, cue, layer and clip IDs', () => {
    expect(show.fixtures).toHaveLength(400);
    expect(validateShow(JSON.parse(JSON.stringify(show)))).toEqual(whoElseShow());
    expect(show.cues.flatMap((c) => c.layers).filter((l) => l.mask?.length === 0)).toEqual([]);
    expect(show.duration).toBe(207.16);
  });
  it('places the lyric and drum hits within a video frame of the recording', () => {
    for (const [name, t] of Object.entries({
      'Door opens': 14.866,
      'Little green light': 39.74,
      'Who else?': 50.69,
      'Second disclosure': 100.84,
      'Bare kick': 143.82,
      Breach: 150.985,
      'We · open the house': 165.31,
      Us: 179.64,
      'Last sub': 204.74,
    })) {
      expect(Math.abs(cue(name).time - t), name).toBeLessThan(1 / 60);
    }
    const rail = (name: string) => cue(name).layers.find((l) => l.target === 'rim')!;
    expect(sampleChoreography(rail('Door opens'), 1).level).toBeLessThan(0.3);
    expect(sampleChoreography(rail('Door opens'), 2.5).level).toBeGreaterThan(0.9);
    expect(sampleChoreography(rail('Bare kick'), 1).level).toBe(1);
  });
  it('trades sides at the syncopation and unifies the two voices for the last hook', () => {
    function voices(name: string, at: number) {
      return ['left', 'right'].map(side => {
        const layer = cue(name).layers.find(l => l.name === 'Voice · ' + side)!;
        expect(layer.mask).toHaveLength(8);
        for (const id of layer.mask!) {
          expect(show.fixtures.find(f => f.id === id)!.x < .5).toBe(side === 'left');
        }
        return sampleChoreography(layer, at).level! > .8;
      });
    }
    expect(voices('Who else?', 0)).toEqual([true, false]);
    expect(voices('Who else?', 2.5)).toEqual([false, true]);
    expect(voices('Second disclosure', 0)).toEqual([false, true]);
    expect(voices('We · open the house', 0)).toEqual([true, true]);
    expect(voices('We · open the house', 2.5)).toEqual([true, true]);
  });
  it('keeps the rehearsal effects timed, sparse and confined to the correct banks', () => {
    const fog = show.effects!.filter((e) => e.kind === 'fog');
    expect(fog).toHaveLength(2);
    expect(fog.reduce((s, c) => s + c.duration, 0)).toBeLessThan(14);
    expect(show.effects!.filter((e) => e.kind === 'laser')).toHaveLength(22);
    expect(show.effects!.find((e) => e.name === 'First question')!.start).toBe(cue('Who else?').time);
    const flashes = show.cues.flatMap((c) => c.layers).filter((l) => l.name.startsWith('Strobe'));
    expect(flashes.length).toBeGreaterThan(0);
    for (const f of flashes) {
      expect(f.choreography?.loop).toBe(false);
      expect(sampleChoreography(f, 2).level).toBe(0);
      expect(
        f.mask?.every((id) => ['ambient', 'rim'].includes(show.fixtures.find((v) => v.id === id)!.group)),
      ).toBe(true);
    }
  });
});
