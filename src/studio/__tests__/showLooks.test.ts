import { describe, it, expect } from 'vitest';
import { createShow, makeLayer } from '../presets';
import { type Colors, type Show, validateShow } from '../model';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { styles, patterns, scoreLooks, lookFor, type LookOptions, type Look, type Style } from '../showLooks';
import { applyPalette, makeEntry } from '../library';
import { neutralArc } from '../arcLook';
import { selectedLayers, motionExample } from '../motionEdit';
import { travelStudy } from '../travelExample';

const first = { cue: 0, layer: 0 };
const options: LookOptions = { style: 'canyon', pattern: 'score', pace: 'normal', palette: 'style' };
const leads = (s: Show) =>
  selectedLayers(s, first, { group: 'song', bank: 'lead', first: 1, last: s.cues.length });
describe('show looks', () => {
  it.each(['strip120', 'amphitheatre', 'theatre', 'winter'])(
    'adapts each style across a %s show with stable cue times and patch',
    (rig) => {
      const s = motionExample(createShow(rig));
      const old = structuredClone(s);
      for (const style of Object.keys(styles) as Style[]) {
        const { show, changed } = scoreLooks(s, leads(s), { ...options, style });
        expect(changed).toBeGreaterThan(1);
        expect(show.fixtures).toBe(s.fixtures);
        for (const [i, c] of show.cues.entries()) {
          expect({ ...c, layers: s.cues[i].layers }).toEqual(s.cues[i]);
          expect(c.layers.map((l) => l.id)).toEqual(s.cues[i].layers.map((l) => l.id));
        }
        expect(show.effects).toEqual(s.effects);
        expect(validateShow(JSON.parse(JSON.stringify(show))).cues).toEqual(show.cues);
        expect(scoreLooks(show, leads(show), { ...options, style }).show).toBe(show);
      }
      expect(s).toEqual(old);
    },
  );

  it('renders every effect through the actual pixel engine at more than one point in time', () => {
    const s = createShow('strip120');
    s.cues[0].layers = [makeLayer({ level: 1, target: 'all' })];
    const f = s.fixtures[0];
    const engine = new ShowEngine();
    engine.prepare(s.fixtures);
    const signatures = new Set<string>();
    for (const pattern of Object.keys(patterns) as Look[]) {
      const { show } = scoreLooks(s, [first], { ...options, pattern });
      const cue = show.cues[0],
        c = cue.layers[0].choreography!;
      const samples = [0, 0.18, 0.47, 0.73].map((part) => {
        const time = ((c.beats * 60) / show.bpm) * part;
        return [
          ...engine
            .render({ show, cue, time, mix: 1, blackout: false, audio: EMPTY_AUDIO_ANALYSIS })
            .rgb.get(f.id)!,
        ].join(',');
      });
      expect(new Set(samples).size, pattern).toBeGreaterThan(1);
      signatures.add(samples.join('|'));
    }
    expect(signatures.size).toBe(Object.keys(patterns).length);
  });
  it('scores a musical rise, suspension, drop and release, with no automatic strobe accent', () => {
    const s = createShow();
    const scenes = ['Intro', 'Build', 'Suspense', 'Drop', 'Finale', 'Outro'];
    const plan = scenes.map((tag, i) => {
      s.cues[i].notes = tag + ' · newly tagged';
      s.cues[i].layers = [makeLayer()];
      return lookFor(s, { cue: i, layer: 0 }, options);
    });
    expect(plan.map((x) => x.kind)).toEqual(['stars', 'spiral', 'hush', 'burst', 'comet', 'hush']);
    expect(plan[0].colors).toEqual(styles.canyon.opening);
    expect(plan[3].colors).toEqual(styles.canyon.peak);
    for (const style of Object.values(styles)) expect(style.sequence).not.toContain('double');
    expect(() => scoreLooks(s, leads(s), { ...options, pattern: 'double' })).toThrow(/one cue/i);
    const { choreography } = lookFor(s, first, { ...options, pattern: 'double', pace: 'fast' });
    expect(choreography.loop).toBe(false);
    expect(choreography.beats).toBeGreaterThanOrEqual(4);
    expect(choreography.keys.filter((k) => k.level === 1)).toHaveLength(2);
  });
  it('protects linked palette fields, dark layers, manual marks, reference passages and song locks', () => {
    const s = createShow();
    const layer = s.cues[0].layers[0];
    s.library = [];
    for (const kind of ['color', 'move', 'level'] as const) {
      const entry = makeEntry(s, kind, kind, layer);
      s.library.push(entry);
      applyPalette(s.cues[0], layer, entry);
    }
    const { show } = scoreLooks(s, [first], { ...options, pattern: 'sparkle' });
    expect(show.cues[0].layers[0]).toMatchObject({ ...layer, effect: 'spark' });
    expect(show.cues[0].layers[0].choreography!.keys.every((k) => k.hue === undefined)).toBe(true);
    validateShow(show);
    const before = structuredClone(s);
    const local = scoreLooks(s, [first], { ...options, localColor: true }).show;
    expect(local.cues[0].layers[0].links).toEqual({ move: layer.links?.move, level: layer.links?.level });
    expect(local.library).toEqual(before.library);
    expect(local.cues[0].layers[0].colors).toEqual(styles.canyon.opening);
    expect(s).toEqual(before);
    validateShow(local);
    const t = travelStudy(createShow('amphitheatre'));
    const protectedIds = t.referencePassages![0].ids;
    t.cues[0].arc = { ...neutralArc(), locked: true };
    t.cues[1].layers = [
      makeLayer({ level: 0 }),
      makeLayer({ enabled: false }),
      makeLayer({ colors: ['#000000', '#000000', '#000000'] }),
    ];
    t.cues[2].marks = {};
    const selection = selectedLayers(t, first, { group: 'song', bank: 'all', first: 1, last: t.cues.length });
    const { show: revised } = scoreLooks(t, selection, options);
    t.cues.forEach((cue, i) => {
      if (i <= 2 || protectedIds.includes(cue.id)) expect(revised.cues[i]).toBe(cue);
    });
  });
  it('keeps a custom palette independent and scopes edits to the requested layer', () => {
    const s = createShow(),
      palette: Colors = ['#123456', '#00ff00', '#123abc'];
    const { show } = scoreLooks(s, [first], { ...options, palette, pattern: 'sparkle' });
    const layer = show.cues[0].layers[0];
    expect(layer.colors).toEqual(palette);
    expect(layer.colors).not.toBe(palette);
    expect(layer.signal).toBe('treble');
    expect(show.cues[0].layers[1]).toBe(s.cues[0].layers[1]);
    expect(show.cues[1]).toBe(s.cues[1]);
    const current = scoreLooks(show, [first], { ...options, pattern: 'echo', palette: 'current' }).show;
    expect(current.cues[0].layers[0].colors).toEqual(palette);
  });
});
