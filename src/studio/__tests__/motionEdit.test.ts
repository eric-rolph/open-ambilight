import { describe, expect, it } from 'vitest';
import {
  atBeat,
  changeKey,
  directPhrase,
  flat,
  insertKey,
  motionExample,
  motionRevision,
  protectMotion,
  parseMotion,
  phraseContext,
  scaleValue,
  selectedLayers,
  updateFigures,
  type Selection,
} from '../motionEdit';
import {
  axes,
  boundedLength,
  cueBeats,
  figures,
  leadOf,
  makeFigure,
  rescaleFigure,
  roleFor,
  scoreFigure,
  type Figure,
} from '../figures';
import { resolveChoreography, validateChoreography, type Choreography } from '../choreography';
import { validateShow } from '../model';
import { createShow, makeLayer } from '../presets';
import { createStackDemo } from '../stackRecipes';

const where = { cue: 0, layer: 1 };
const scope: Selection = { group: 'current', bank: 'lead', first: 1, last: 3 };
function rehearsal() {
  const s = createShow('arena');
  const id = s.fixtures[0].id;
  s.cues = s.cues.slice(0, 3);
  s.duration = 16;
  s.bpm = 120;
  for (const [i, c] of s.cues.entries()) {
    c.time = [0, 4, 10][i];
    c.notes = i === 1 ? 'Build · Warm the room' : 'Drop · Cue ' + (i + 1);
    c.focus = { [id]: { pan: 10, tilt: 20 } };
    c.trigger = { kind: 'beats', value: 4 };
    c.layers = [
      makeLayer({ name: 'Back', target: 'wings' }),
      makeLayer({ name: i === 1 ? 'Gather · High' : 'Lead · Main', target: 'truss', mask: [id], zoom: 12 }),
    ];
  }
  s.cues[2].layers.reverse();
  return validateShow(s);
}
describe('choreography sources', () => {
  const assistantShape = 'shape climb 16 once 90\ncurve zoom 40 30 20 10 4';
  it('protects a manual key, keeps prior snapshots intact, and only regenerates after release', () => {
    const source = rehearsal();
    const original = structuredClone(source);
    const propose = (s: typeof source) => motionRevision(s, updateFigures(s, [where], parseMotion(assistantShape, s)), true);
    const ai = propose(source);
    const approved = structuredClone(ai);
    const edit = motionRevision(ai, updateFigures(ai, [where], parseMotion('key 1 zoom 33', ai)));
    const layer = (s: typeof source) => s.cues[0].layers[1];
    expect(layer(ai).program?.fields?.choreography).toBe('assistant');
    expect(layer(edit).program?.fields?.choreography).toBe('operator');
    expect(() => propose(edit)).toThrow(/Protected choreography/);
    const released = protectMotion(edit, where, false);
    expect(layer(released).program?.released).toContain('choreography');
    expect(layer(edit).program?.released).toBeUndefined();
    const regenerated = propose(released);
    expect(layer(regenerated).choreography).toEqual(layer(ai).choreography);
    expect(layer(regenerated).program?.fields?.choreography).toBe('assistant');
    expect(source).toEqual(original);
    expect(ai).toEqual(approved);
  });
  it('rejects an entire multi-layer proposal that would overwrite one protected layer', () => {
    const s = protectMotion(rehearsal(), where, true);
    const before = structuredClone(s);
    const changes = updateFigures(s, [{cue:0,layer:0},where], parseMotion(assistantShape, s));
    expect(() => motionRevision(s, changes, true)).toThrow(/Protected choreography/);
    expect(s).toEqual(before);
    expect(changes.cues[0].layers[0].program?.fields).toBeUndefined();
    expect(motionRevision(s, s, true)).toBe(s);
  });
});

describe('iris and diffusion automation', () => {
  it('preserves earlier choreography and only persists explicitly directed optical curves', () => {
    const s = rehearsal();
    const initial = updateFigures(s, [where], parseMotion('curve level 25 40 70 85 100', s));
    const l = initial.cues[0].layers[1];
    const source = structuredClone(l);
    const old = resolveChoreography(l, 0).layer;
    expect(old).not.toHaveProperty('iris');
    expect(old).not.toHaveProperty('frost');
    const next = updateFigures(
      initial,
      [where],
      parseMotion('curve iris 0 15 45 75 100\ncurve frost 100 75 40 15 0', initial),
    );
    const saved = validateShow(JSON.parse(JSON.stringify(next))).cues[0].layers[1];
    expect(resolveChoreography(saved, 4).layer).toMatchObject({ iris: 0.45, frost: 0.4 });
    expect(resolveChoreography(saved, 8).layer).toMatchObject({ iris: 1, frost: 0 });
    expect(saved.choreography?.keys.map((k) => k.level)).toEqual([0.25, 0.4, 0.7, 0.85, 1]);
    const adjusted = updateFigures(next, [where], parseMotion('key 3 frost 95', next));
    expect(resolveChoreography(adjusted.cues[0].layers[1], 4).layer).toMatchObject({
      iris: 0.45,
      frost: 0.95,
    });
    expect(l).toEqual(source);
    for (const line of ['key 2 iris 101', 'curve frost 0 0 -2 10 0'])
      expect(() => parseMotion(line, s)).toThrow();
  });
});

describe('motion desk selection and draft identity', () => {
  it('links returns by measured phrase even after note edits across different sections', () => {
    const s = rehearsal();
    const choose = () => selectedLayers(s, where, { ...scope, group: 'phrase' });
    expect(choose).toThrow(/detected phrase/);
    s.cues[0].phraseFamily = 0;
    s.cues[1].phraseFamily = 0;
    s.cues[2].phraseFamily = 2;
    s.cues[2].notes += '\nPhrase A · First statement';
    expect(choose()).toEqual([
      { cue: 0, layer: 1 },
      { cue: 1, layer: 1 },
    ]);
    s.cues[1].phraseFamily = -1;
    expect(() => validateShow(s)).toThrow(/phrase family/);
  });
  it('opens a long drop within a beat then keeps the lead moving to the next cue', () => {
    const l = rehearsal().cues[0].layers[1];
    l.effect = 'rainbow';
    const fig = scoreFigure(l, 'drop', 32, true, 2, 1);
    expect(fig.beats).toBe(32);
    expect(fig.keys[1].at).toBe(1);
    expect(atBeat(l, fig, 16).hue).not.toBeCloseTo(atBeat(l, fig, 24).hue);
    expect(fig.loop).toBe(false);
  });
  it('matches cue section, lead, fixture group and name independently of layer order', () => {
    const s = rehearsal();
    const rows = (params: Partial<Selection>) =>
      selectedLayers(s, where, { ...scope, ...params }).map((r) => [r.cue, r.layer]);
    expect(rows({})).toEqual([[0, 1]]);
    expect(rows({ group: 'same' })).toEqual([
      [0, 1],
      [2, 0],
    ]);
    expect(rows({ group: 'song', bank: 'name' })).toEqual([
      [0, 1],
      [2, 0],
    ]);
    expect(rows({ group: 'song', bank: 'position' })).toEqual([
      [0, 1],
      [1, 1],
      [2, 0],
    ]);
    expect(rows({ group: 'range', first: 2, bank: 'picked' })).toEqual([
      [1, 1],
      [2, 1],
    ]);
    expect(rows({ group: 'range', first: 2, last: 2, bank: 'all' })).toEqual([
      [1, 0],
      [1, 1],
    ]);
    for (const [first, last] of [
      [0, 1],
      [2, 1],
      [2, 4],
      [1.5, 2],
    ])
      expect(() => rows({ group: 'range', first, last })).toThrow(/range/);
    expect(() => rows({ group: 'range', first: 2, last: 2, bank: 'name' })).toThrow(/matched/);
    expect(leadOf(s.cues[1])).toBe(1);
    expect(roleFor(s.cues[0])).toBe('drop');
    expect(roleFor(s.cues[1])).toBe('build');
    expect(cueBeats(s, 0)).toBe(8);
    expect(cueBeats(s, 2)).toBe(12);
  });

  it('clones only edited layers and their keys, preserving focus, masks, cue IDs and timings', () => {
    const s = rehearsal(),
      before = structuredClone(s);
    const rows = selectedLayers(s, where, { ...scope, group: 'same' });
    const curve = makeFigure(s.cues[0].layers[1], 'release', 8);
    const next = updateFigures(s, rows, () => curve);
    expect(next.fixtures).toBe(s.fixtures);
    expect(next.cues[1]).toBe(s.cues[1]);
    expect(next.cues[0].layers[0]).toBe(s.cues[0].layers[0]);
    expect(next.cues[0].layers[1].choreography).not.toBe(next.cues[2].layers[0].choreography);
    curve.keys[0].zoom = 59;
    expect(next.cues[0].layers[1].choreography?.keys[0].zoom).not.toBe(59);
    expect(updateFigures(next, rows, (l) => l.choreography)).toBe(next);
    const restored = updateFigures(next, rows, () => undefined);
    expect(restored).toEqual(before);
    expect(s).toEqual(before);
    expect(validateShow(next)).toBe(next);
    expect(() => updateFigures(s, [where, { cue: 30, layer: 1 }], directPhrase(s))).toThrow(/existing/);
    expect(s).toEqual(before);
  });
  it('exposes only composition settings and selection counts in model context', () => {
    const s = rehearsal(),
      rows = selectedLayers(s, where, { ...scope, group: 'song', bank: 'all' });
    const data = phraseContext(s, where, rows);
    expect(data.split('\n')[0]).toBe('Motion v1');
    expect(JSON.parse(data.split('\n')[1])).toEqual({
      bpm: 120,
      beats: 8,
      scene: 'drop',
      cueCount: 3,
      layerCount: 6,
      keys: 0,
      loop: false,
    });
    const edited = updateFigures(s, rows, parseMotion('shape hit 4 loop 80', s));
    expect(JSON.parse(phraseContext(edited, where, rows).split('\n')[1])).toMatchObject({
      beats: 4,
      loop: true,
      keys: 6,
    });
  });
});

describe('phrase shape library', () => {
  it('uses the factory cue name without section notes and honors explicit section tags first', () => {
    const show = createShow('strip120');
    expect(show.cues.map(roleFor)).toEqual([
      'intro',
      'groove',
      'build',
      'drop',
      'breakdown',
      'build',
      'finale',
    ]);
    expect(roleFor({ ...show.cues[3], notes: 'Opening · Operator marked this as a pickup.' })).toBe('intro');
    expect(roleFor({ ...show.cues[3], name: 'Do not drop the curtain' })).toBe('groove');
  });
  it.each(Object.keys(figures) as Figure[])(
    '%s holds zero travel and leaves an unauthored zoom at fixture default',
    (shape) => {
      const l = makeLayer({ travel: 0, phase: 0 });
      const phrase = makeFigure(l, shape, 7.75);
      validateChoreography(phrase);
      expect(phrase.keys[0].at).toBe(0);
      expect(phrase.keys.at(-1)?.at).toBe(7.75);
      expect(phrase.keys.every((k) => k.travel === 0 && k.phase === 0 && k.zoom === undefined)).toBe(true);
      expect(resolveChoreography({ ...l, choreography: phrase }, 2).layer.zoom).toBeUndefined();
      const head = makeFigure({ ...l, zoom: 52 }, shape, 1 / 8);
      validateChoreography(head);
      expect(head.keys.every((k) => k.zoom !== undefined && k.zoom >= 2 && k.zoom <= 60)).toBe(true);
      const neutral = makeFigure({ ...l, zoom: 20 }, shape, 2, 0);
      expect(
        neutral.keys.every((k) => k.hue === 0 && k.level === 1 && k.zoom === 20 && k.spread === l.spread),
      ).toBe(true);
      expect(phrase.loop).toBe(['tide', 'breath', 'answer', 'spectrum'].includes(shape));
    },
  );
  it('allows a sustained response, a one-shot hit, and a precise gather to the next cue', () => {
    const layer = makeLayer({ effect: 'impact', target: 'wings' });
    const hit = scoreFigure(layer, 'drop', 24, true, 0, 1);
    expect(hit).toEqual(makeFigure(layer, 'hit', 8));
    expect(hit.keys[0].level).toBe(1);
    expect(hit.loop).toBe(false);
    const response = scoreFigure(layer, 'drop', 24, false, 2, 1);
    expect(response.loop).toBe(true);
    expect(response.keys[0].level).toBeLessThan(response.keys[2].level!);
    const build = scoreFigure(layer, 'build', 13.25, true, 1, 1);
    expect(build.beats).toBe(13.25);
    expect(build.keys.at(-1)?.level).toBe(1);
    expect(boundedLength(0)).toBe(0.125);
    expect(boundedLength(5000)).toBe(1024);
  });
  it.each(['strip120', 'amphitheatre'] as const)(
    'keeps %s demo stack programming through motion and recovery',
    (rig) => {
      const source = createStackDemo(rig);
      const next = motionExample(source);
      expect(next.cues.map((c) => [c.id, c.trigger, c.time, c.focus, c.notes])).toEqual(
        source.cues.map((c) => [c.id, c.trigger, c.time, c.focus, c.notes]),
      );
      expect(next.cues.every((c) => c.layers.every((l) => l.choreography))).toBe(true);
      expect(validateShow(JSON.parse(JSON.stringify(next)))).toEqual(next);
    },
  );
});
describe('editing time and values', () => {
  it('samples the final key when editing a repeating figure and inserts only authored axes', () => {
    const l = makeLayer({ zoom: 26 });
    const data: Choreography = {
      beats: 4,
      loop: true,
      keys: [
        { at: 0, ease: 'linear', level: 0.8, hue: -20 },
        { at: 4, ease: 'linear', level: 0.2, hue: 20 },
      ],
    };
    expect(atBeat(l, data, 4).level).toBe(0.2);
    const inserted = insertKey(l, data, 2);
    expect(inserted.index).toBe(1);
    expect(inserted.data.keys[1]).toEqual({ at: 2, ease: 'linear', level: 0.5, hue: 0 });
    const edited = changeKey(inserted.data, 1, { at: 2.5, hue: undefined, zoom: 24 });
    expect(edited.keys[1]).toEqual({ at: 2.5, ease: 'linear', level: 0.5, zoom: 24 });
    expect(inserted.data.keys[1].hue).toBe(0);
    expect(data.keys).toHaveLength(2);
    const scaled = rescaleFigure(edited, 8);
    expect(scaled.keys.map((k) => k.at)).toEqual([0, 5, 8]);
    expect(scaled.loop).toBe(true);
    for (const at of [0, 2.5, 4, NaN, -1]) expect(() => insertKey(l, edited, at)).toThrow();
    for (const beats of [0.1, 1024.01, NaN]) expect(() => rescaleFigure(data, beats)).toThrow();
    expect(() => changeKey(edited, 5, { level: 0.7 })).toThrow();
    expect(() => changeKey(edited, 1, { at: 0 })).toThrow();
    expect(() => changeKey(edited, 0, { zoom: 70 })).toThrow();
    expect(() => changeKey(edited, 2, { at: 5 })).toThrow();
  });
  it('applies a shape, hand-written lane and isolated key change to a copy', () => {
    const s = rehearsal();
    const edit = parseMotion(
      'shape climb 8 once 100\ncurve hue -90 -45 0 45 90\ncurve zoom 10 12 14 16 18',
      s,
    );
    const next = updateFigures(s, [where], edit);
    const data = next.cues[0].layers[1].choreography!;
    expect(data.loop).toBe(false);
    expect(data.keys.find((k) => k.at === 4)).toMatchObject({ hue: 0, zoom: 14 });
    expect(data.keys.find((k) => k.at === 3.84)?.level).toBe(0.83);
    const revised = updateFigures(next, [where], parseMotion('key 1 level 75\nkey 1 hue -60', next));
    const keys = revised.cues[0].layers[1].choreography!.keys;
    expect(keys[0]).toMatchObject({ level: 0.75, hue: -60, zoom: 10 });
    expect(keys.slice(1)).toEqual(data.keys.slice(1));
    expect(data.keys[0].hue).toBe(-90);
    expect(s.cues[0].layers[1].choreography).toBeUndefined();
    expect(() =>
      updateFigures(next, [where, { cue: 2, layer: 0 }], parseMotion('key 1 zoom 12', next)),
    ).toThrow(/shape/);
    expect(validateShow(revised)).toBe(revised);
  });
  it('trims each draft relative to its own values without redistributing keys or activating dark layers', () => {
    const s = rehearsal(),
      a = s.cues[0].layers[1],
      b = s.cues[1].layers[1];
    a.choreography = {
      beats: 4,
      loop: true,
      keys: [
        { at: 0, ease: 'hold', level: 0.4, travel: 0.5, hue: -180 },
        { at: 1.5, ease: 'linear', level: 0, travel: 0 },
        { at: 4, ease: 'smooth', level: 0.4, travel: 0.5, hue: 179 },
      ],
    };
    b.choreography = makeFigure(b, 'tide', 8);
    const rows = selectedLayers(s, where, { ...scope, group: 'song', bank: 'all' });
    const stats = { clipped: 0, skipped: 0 };
    const next = updateFigures(
      s,
      rows,
      parseMotion('scale level 110\nscale travel 70\noffset hue 20\noffset zoom 5', s, stats),
    );
    expect(stats.skipped).toBe(4);
    expect(stats.clipped).toBeGreaterThan(0);
    expect(next.cues[0].layers[0]).toBe(s.cues[0].layers[0]);
    const c = next.cues[0].layers[1].choreography!;
    expect(c.keys[0].level).toBeCloseTo(0.44);
    expect(c.keys[0]).toMatchObject({ at: 0, ease: 'hold', travel: 0.35, hue: -160, zoom: 17 });
    expect(c.keys[1]).toMatchObject({ at: 1.5, ease: 'linear', travel: 0, level: 0 });
    expect(c.keys[2]).toMatchObject({ at: 4, hue: 180 });
    const d = next.cues[1].layers[1].choreography!;
    expect(d.keys[2].travel).toBeCloseTo(b.choreography.keys[2].travel! * 0.7);
    expect(d.keys[2].phase).toBe(b.choreography.keys[2].phase);
    expect(updateFigures(s, rows, parseMotion('scale level 100\noffset hue 0', s))).toBe(s);
    expect(validateShow(next)).toBe(next);
  });
  it('starts with flat lanes and respects operator units and the 32-key limit', () => {
    const s = rehearsal();
    const l = s.cues[0].layers[1];
    expect(flat(l, 2).keys.every((k) => axes.every((a) => k[a] === undefined))).toBe(true);
    const next = updateFigures(s, [where], parseMotion('curve phase 10 30 50 70 90', s));
    expect(next.cues[0].layers[1].choreography!.keys.map((k) => k.phase)).toEqual([0.1, 0.3, 0.5, 0.7, 0.9]);
    expect(scaleValue('spread', 30)).toBe(0.3);
    expect(scaleValue('hue', -30)).toBe(-30);
    expect(scaleValue('zoom', 30)).toBe(30);
    expect(() => scaleValue('level', NaN)).toThrow();
    const full: Choreography = {
      beats: 31,
      loop: false,
      keys: Array.from({ length: 32 }, (_, at) => ({ at, ease: 'linear' })),
    };
    expect(() => insertKey(l, full, 2.5)).toThrow(/32 keys/);
    expect(() => updateFigures(s, [where], () => ({ ...full, beats: 30 }))).toThrow();
  });
  it.each([
    '',
    'shape mystery 8 loop 50',
    'shape climb 0.12 loop 80',
    'shape climb 1025 loop 75',
    'shape still 12 start 20',
    'shape breath 4 once 101',
    'key 0 level 20',
    'key 33 zoom 10',
    'key 1 hue -181',
    'curve zoom 1 3 6 12 24',
    'curve level 0 1 50 75 101',
    'curve travel 1 2 3 4',
    'curve id 1 2 3 4 5',
    'key 1 __proto__ 0',
    'key 1 level 20\nkey 1 level 30',
    'curve hue 1 2 3 4 5\ncurve hue 0 0 0 0 0',
    'shape still 4 loop 70\nkey 1 hue 40',
    'key 1 level 20\ncurve hue 0 0 0 0 0',
    'scale level 401',
    'scale travel -2',
    'scale zoom 80\noffset zoom -2',
    'offset zoom -59',
    'offset hue 361',
    'offset level 101',
    'scale level 125\nshape breath 8 once 65',
    'key 1 level 20\nscale level 125',
    'offset __proto__ 0',
    'send dmx 1.001 255',
  ])('rejects invalid command %s', (text) => {
    expect(() => parseMotion(text, rehearsal())).toThrow();
  });
});
