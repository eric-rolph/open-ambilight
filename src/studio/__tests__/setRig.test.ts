import { describe, expect, it } from 'vitest';
import { makeExecutor } from '../executorDesign';
import { linkLayer, makeEntry } from '../library';
import type { Show } from '../model';
import { autoPatch, buildPatch } from '../patch';
import { createShow, fixture, makeLayer } from '../presets';
import { createPiece } from '../scenic';
import { alignSetRig, setCompatibility } from '../setRig';
import { createSetItem, emptySet, type SetItem, validateSet } from '../setlist';

function song(prefix: string) {
  const s = createShow('blank');
  s.name = prefix;
  s.fixtures = autoPatch([
    fixture('moving_head', 'truss', 0.2, 0.1, 0.5, { id: prefix + '-1' }),
    fixture('moving_head', 'truss', 0.8, 0.1, 0.5, { id: prefix + '-2' }),
    fixture('strip', 'floor', 0.5, 0.8, 0.2, { id: prefix + '-3', enabled: false }),
  ]);
  return createSetItem(s);
}
const program = (...items: SetItem[]) => ({ ...emptySet(), items });

function withBindings() {
  const item = song('B');
  item.audio = 'file';
  item.file = { name: 'B-1.wav', size: 24000, sha256: 'a'.repeat(64) };
  item.notes = 'B-1';
  item.offset = 0.28;
  item.end = 'next';
  const s = item.show;
  const cue = s.cues[0];
  cue.layers = [makeLayer({ mask: ['B-2', 'B-1'] }), makeLayer({ mask: [] }), makeLayer({ target: 'floor' })];
  cue.focus = { 'B-1': { pan: 10, tilt: 20 }, 'B-2': { pan: -20, tilt: 40 } };
  const group = makeEntry(s, 'group', 'Pair', cue.layers[0]);
  const spare = makeEntry(s, 'group', 'Spare', makeLayer({ mask: ['B-3'] }));
  s.library = [group, spare, makeEntry(s, 'color', 'Color', cue.layers[0])];
  linkLayer(cue.layers[0], group);
  const playback = makeExecutor(3, [cue, cue]);
  playback.steps[1].focus = { 'B-2': { pan: 81, tilt: 58 } };
  playback.steps[1].layers[1].mask = ['B-3', 'B-1'];
  s.executors = [playback];
  s.take = [{ executor: playback.id, at: 3, action: 'go' }];
  s.set = [{ ...createPiece('truss', s.venue), fixtureId: 'B-2' }, createPiece('panel', s.venue)];
  return item;
}

describe('Explicit set rig alignment', () => {
  it('uses the first enabled patch and changes only fixture IDs and their bindings', () => {
    const skipped = song('C');
    skipped.skip = true;
    skipped.show.fixtures[0].id = 'B-2';
    skipped.show.master = 0.11;
    const list = program(skipped, song('A'), withBindings());
    const before = structuredClone(list);
    expect(setCompatibility(list)).toMatch(/IDs/);
    const result = alignSetRig(list);
    expect(list).toStrictEqual(before);
    expect(setCompatibility(result)).toBe('');
    expect(validateSet(result)).toBe(result);

    const expected = structuredClone(before);
    const s = expected.items[2].show;
    for (const [i, f] of s.fixtures.entries()) f.id = 'A-' + (i + 1);
    for (const c of [s.cues[0], ...s.executors![0].steps]) {
      c.layers[0].mask = ['A-2', 'A-1'];
    }
    s.cues[0].focus = { 'A-1': { pan: 10, tilt: 20 }, 'A-2': { pan: -20, tilt: 40 } };
    s.executors![0].steps[0].focus = structuredClone(s.cues[0].focus);
    s.executors![0].steps[1].focus = { 'A-2': { pan: 81, tilt: 58 } };
    s.executors![0].steps[1].layers[1].mask = ['A-3', 'A-1'];
    s.library![0].values.mask = ['A-2', 'A-1'];
    s.library![1].values.mask = ['A-3'];
    s.set![0].fixtureId = 'A-2';
    expect(result).toStrictEqual(expected);
    expect(alignSetRig(result)).toStrictEqual(result);
    result.items[0].show.fixtures[0].x = 0.41;
    result.items[2].show.cues[0].layers[1].mask!.push('A-3');
    expect(list).toStrictEqual(before);
  });

  it('allows partial identity and repeated IDs at the same position across songs', () => {
    const list = program(song('A'), song('B'), song('C'));
    list.items[1].show.fixtures[0].id = 'A-1';
    list.items[2].show.fixtures[1].id = 'B-2';
    const result = alignSetRig(list);
    for (const item of result.items) expect(item.show.fixtures).toEqual(list.items[0].show.fixtures);
  });

  it('keeps shared draft shows independent from other songs and from skipped copies', () => {
    const a = song('A'),
      b = withBindings(),
      c = song('C'),
      d = song('D');
    c.show = d.show = b.show;
    d.skip = true;
    const aligned = alignSetRig(program(a, b, c, d));
    expect(aligned.items[1].show).toEqual(aligned.items[2].show);
    expect(aligned.items[1].show).not.toBe(aligned.items[2].show);
    expect(aligned.items[3].show).toStrictEqual(d.show);
  });

  it.each(['arena', 'strip120', 'amphitheatre'])(
    'aligns independent %s shows with a shared layout key',
    (template) => {
      const list = program(createSetItem(createShow(template)), createSetItem(createShow(template)));
      const { items } = alignSetRig(list);
      expect(buildPatch(items[1].show.fixtures).layoutKey).toBe(buildPatch(items[0].show.fixtures).layoutKey);
    },
  );

  it.each(['A-1', 'B-1'])('rejects cross-song ID reuse at a different position for %s', (id) => {
    const list = program(song('A'), song('B'), song('C'));
    list.items[2].show.fixtures[2].id = id;
    const before = structuredClone(list);
    expect(() => alignSetRig(list)).toThrow(/Song 3.*fixture 1.*position 3/);
    expect(list).toStrictEqual(before);
  });

  it('rejects empty, fully skipped, blank, overlapping and duplicate patches', () => {
    expect(() => alignSetRig(emptySet())).toThrow(/Enable/);
    expect(() => alignSetRig(program({ ...song('A'), skip: true }))).toThrow(/Enable/);
    expect(() => alignSetRig(program(createSetItem(createShow('blank'))))).toThrow(/patch/);
    const invalid = song('A');
    invalid.show.fixtures[1].dmxChannel = 1;
    expect(() => alignSetRig(program(invalid))).toThrow(/patch/);
    const duplicate = song('B');
    duplicate.show.fixtures[1].id = 'B-1';
    expect(() => alignSetRig(program(song('A'), duplicate))).toThrow(/Song 2/);
  });

  const changes: Record<string, (s: Show) => void> = {
    'name case': (s) => (s.fixtures[2].name = s.fixtures[2].name.toLowerCase()),
    'fixture order': (s) => s.fixtures.reverse(),
    address: (s) => s.fixtures[2].dmxUniverse++,
    output: (s) => (s.fixtures[1].outputTarget = 'sacn'),
    position: (s) => (s.fixtures[1].x = 0.78),
    'mute state': (s) => (s.fixtures[2].enabled = true),
    venue: (s) => s.venue.width++,
    master: (s) => (s.master = 0.09),
    'group level': (s) => (s.levels.truss = 0.37),
  };
  it.each(Object.entries(changes))('refuses to reconcile a change of %s', (_, change) => {
    const list = program(song('A'), song('B'));
    change(list.items[1].show);
    expect(() => alignSetRig(list)).toThrow(/Song 2/);
  });

  const dangling: Record<string, (s: Show) => void> = {
    focus: (s) => (s.cues[0].focus['A-1'] = { pan: 1, tilt: 1 }),
    mask: (s) => (s.cues[0].layers[1].mask = ['A-1']),
    'playback focus': (s) => (s.executors![0].steps[0].focus['A-1'] = { pan: 1, tilt: 1 }),
    'playback mask': (s) => (s.executors![0].steps[1].layers[1].mask = ['A-1']),
    'library group': (s) => (s.library![1].values.mask = ['A-1']),
    'scenic attachment': (s) => (s.set![0].fixtureId = 'A-1'),
    'palette link': (s) => (s.cues[0].layers[0].links!.group = 'absent'),
    take: (s) => (s.take![0].executor = 'absent'),
  };
  it.each(Object.entries(dangling))(
    'rejects a dangling %s before the new IDs can mask it',
    (_, breakBinding) => {
      const list = program(song('A'), withBindings());
      breakBinding(list.items[1].show);
      expect(() => alignSetRig(list)).toThrow(/Song 2/);
    },
  );
});
