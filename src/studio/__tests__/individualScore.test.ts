import { describe, expect, it } from 'vitest';
import { createShow, fixture, makeLayer } from '../presets';
import { validateShow, type Show, type Cue } from '../model';
import { scoreIndividual } from '../individualScore';
import { detailLanes, type DetailLane } from '../transition';

const bank = [0, 1, 2];
const row = (s: Show, cue: number, index = 0, lane: DetailLane = 'pan') =>
  s.cues[cue].transition?.individual?.[s.fixtures[index].id]?.[lane];
function concert() {
  const show = createShow('blank');
  show.bpm = 120;
  show.duration = 40;
  show.fixtures = [0.1, 0.5, 0.9, 1].map((x, i) =>
    fixture('moving_head', 'truss', x, 0.4, 0.3, { id: 'head' + i, dmxChannel: 1 + 8 * i }),
  );
  show.cues = [
    'Intro',
    'Groove',
    'Build',
    'Suspension',
    'Drop',
    'Breakdown',
    'Groove',
    'Finale',
    'Outro',
  ].map((name, i): Cue => ({
    id: 'cue' + i,
    name: 'Stage ' + i,
    notes: name + ' · Song',
    time: i * 4,
    fade: 1,
    focus: {},
    ...([1, 6].includes(i) ? { phraseFamily: 3 } : {}),
    layers: [makeLayer({ name: 'Lead · ' + i, signal: 'kickOnset', speed: 1, level: 1 })],
  }));
  return validateShow(show);
}
describe('Score one fixture attribute', () => {
  it('opens from center, returns to the same hook, contracts a build and releases on the downbeat', () => {
    const s = concert();
    const draft = validateShow(
      scoreIndividual(
        s,
        s.cues.map((_, i) => i),
        bank,
        'pan',
      ),
    );
    expect(row(draft, 0, 1)!.start).toBeLessThan(row(draft, 0, 0)!.start);
    expect(row(draft, 1, 0)!.start).toBeGreaterThan(row(draft, 1, 2)!.start);
    expect(draft.cues[6].transition).toEqual(draft.cues[1].transition);
    expect(row(draft, 2)).toEqual(row(draft, 2, 2));
    expect(row(draft, 2, 1)!.start).toBeGreaterThan(row(draft, 2)!.start);
    expect(row(draft, 2)!.ease).toBe('in');
    expect(row(draft, 3)!.start).toBeGreaterThan(0.5);
    for (const i of [4, 7])
      for (const j of bank) expect(row(draft, i, j)).toEqual({ start: 0, end: 0, ease: 'hold' });
    expect(row(draft, 5, 2)!.ease).toBe('smooth');
    expect(row(draft, 5, 2)!.end).toBeGreaterThan(row(draft, 1, 2)!.end);
    expect(row(draft, 8, 1)!.start).toBeGreaterThan(row(draft, 8)!.start);
    expect(scoreIndividual(s, [6], bank, 'pan').cues[6].transition).toEqual(draft.cues[6].transition);
  });
  it('edits only the requested row and fixture IDs, keeps zero fades and is repeatable', () => {
    const s = concert();
    const fixed = { start: 0.36, end: 0.55, ease: 'in' as const };
    s.cues[1].transition = {
      position: fixed,
      order: 'edges',
      stagger: 0.7,
      individual: { head0: { iris: fixed }, head3: { pan: fixed } },
    };
    s.cues[2].fade = 0;
    const original = structuredClone(s);
    const draft = scoreIndividual(s, [1, 2], [0, 1], 'pan');
    expect(s).toEqual(original);
    expect(row(draft, 1, 0, 'iris')).toEqual(fixed);
    expect(row(draft, 1, 3)).toEqual(fixed);
    expect(row(draft, 1, 2)).toBeUndefined();
    expect(draft.cues[1].transition).toMatchObject(s.cues[1].transition!);
    expect(draft.cues[0]).toBe(s.cues[0]);
    expect(draft.cues[2].fade).toBe(0);
    expect(draft.cues[1].layers).toBe(s.cues[1].layers);
    expect(draft.duration).toBe(s.duration);
    expect(scoreIndividual(draft, [1, 2], [0, 1], 'pan')).toBe(draft);
    expect(() => scoreIndividual(s, [1], [4], 'iris')).toThrow();
    expect(() => scoreIndividual(s, [1], [0], 'all' as DetailLane)).toThrow();
  });
  it('gives one head different motion and lens responses and handles a single strip', () => {
    const s = concert();
    let draft = s;
    for (const key of detailLanes) draft = scoreIndividual(draft, [1], [0], key);
    const shape = (key: DetailLane) => row(draft, 1, 0, key)!;
    expect(shape('pan').start).toBeLessThan(shape('tilt').start);
    expect(shape('down').end).toBeLessThan(shape('up').end);
    expect(shape('iris')).not.toEqual(shape('zoom'));
    expect(shape('gobo').end).toEqual(shape('gobo').start);
    expect(shape('gobo').ease).toEqual('hold');
    expect(validateShow(draft)).toBe(draft);
    const strip = createShow('strip120');
    strip.cues[1].notes = 'Breakdown';
    const cut = validateShow(scoreIndividual(strip, [1], [0], 'color'));
    const window = row(cut, 1, 0, 'color')!;
    expect(window.end).toBeGreaterThan(window.start);
    expect(cut.fixtures[0].ledCount).toBe(120);
    expect(Object.keys(cut.cues[1].transition!.individual![strip.fixtures[0].id])).toEqual(['color']);
  });
  it('reads attack strength in capture coordinates and caps travel in beats on long fades', () => {
    const s = concert();
    const groove = () => row(scoreIndividual(s, [1], bank, 'iris'), 1, 2, 'iris')!;
    const quiet = {
      start: 75,
      end: 81,
      peak: 75.04,
      energy: 21,
      bass: 22,
      air: 12,
      attacks: 18,
      tone: 12,
      rise: -10,
    };
    s.cues[1].live = quiet;
    const soft = groove();
    s.cues[1].live = { ...quiet, energy: 91, bass: 72, attacks: 86, rise: 30, peak: 77.5 };
    expect(groove().end).toBeLessThan(soft.end);
    s.cues[1].live.peak = 75.04;
    expect(groove()).toEqual({ start: 0, end: 0, ease: 'hold' });
    s.cues[2].fade = 30;
    const draft = scoreIndividual(s, [2], bank, 'pan');
    const separation = row(draft, 2, 1)!.start - row(draft, 2, 0)!.start;
    expect(30 * separation).toBeCloseTo(60 / s.bpm, 4);
  });
});
