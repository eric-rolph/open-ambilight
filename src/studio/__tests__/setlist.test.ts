import { describe, it, expect } from 'vitest';
import { createShow, templates } from '../presets';
import { buildPatch } from '../patch';
import { collect } from '../paletteDesk';
import { makeFx } from '../fx';
import { createPiece } from '../scenic';
import { designSongPage } from '../songPlaybacks';
import { applyPersonality } from '../personalities';
import {
  compatibleRig,
  createSetItem,
  emptySet,
  maxSetBytes,
  maxSetItems,
  parseSet,
  serializeSet,
  setCsv,
  validateSet,
  type SetList,
} from '../setlist';

function song() {
  const item = createSetItem(createShow('strip120'), 'file');
  item.file = { name: 'Björk, 01.wav', size: 32000000 };
  item.offset = 0.13;
  item.notes = 'Spot on the singer\nStage right';
  return item;
}
const one = (): SetList => ({ ...emptySet(), items: [song()] });

describe('Portable set lists', () => {
  it('copies independent snapshots of the same song without retaining mutable links', () => {
    const source = createShow('arena');
    source.effects = [makeFx('snow', 5, 30, source.bpm)];
    source.set = [createPiece('truss', source.venue)];
    const page = designSongPage(source, 1);
    source.executors = page.executors;
    source.take = page.take;
    collect(source);
    const a = createSetItem(source),
      b = createSetItem(source, 'demo');
    expect(a).toMatchObject({
      name: source.name,
      audio: 'clock',
      skip: false,
      end: 'hold',
      offset: 0,
      notes: '',
    });
    expect(a.id).not.toBe(b.id);
    expect(a.show.executors![0].steps[0]).not.toBe(source.executors[0].steps[0]);
    expect(a.show.library).not.toBe(b.show.library);
    const list = { ...emptySet(), items: [a, b, song()] };
    const text = serializeSet(list);
    expect(JSON.parse(text)).toEqual(list);
    const saved = parseSet('\uFEFF' + text);
    expect(saved).toEqual(list);
    source.fixtures[0].x = 0;
    saved.items[0].show.effects![0].name = 'Edited';
    expect(a.show.fixtures[0].x).not.toBe(0);
    expect(b.show.effects![0].name).not.toBe('Edited');
    expect(serializeSet(list)).toBe(text);
    expect(parseSet(serializeSet(emptySet()))).toEqual(emptySet());
  });
  it('round-trips every built-in show and distinguishes blank rigs from identical independently generated patches', () => {
    const list = emptySet();
    for (const template of Object.keys(templates)) {
      const s = createShow(template);
      list.items.push(createSetItem(s, 'demo'));
      expect(compatibleRig(s, createShow(template)), template).toBe(template !== 'blank');
    }
    expect(parseSet(serializeSet(list))).toEqual(list);
  });
  it('accepts unbound files and limits attached references to a basename and a byte count', () => {
    const item = song(),
      list = emptySet();
    const check = (file: unknown) => validateSet({ ...list, items: [{ ...item, file }] });
    expect(() => check(undefined)).not.toThrow();
    expect(() => check({ name: 'n'.repeat(255), size: Number.MAX_SAFE_INTEGER })).not.toThrow();
    for (const name of [
      '',
      ' ',
      '..',
      '.',
      'file:///file.wav',
      'C:\\mix.wav',
      '../file.wav',
      'data:audio/wav;base64,MTA=',
      'a\nb',
      'x'.repeat(256),
    ])
      expect(() => check({ name, size: 1 })).toThrow();
    for (const size of [NaN, Infinity, -1, 1.5, '200', Number.MAX_SAFE_INTEGER + 1])
      expect(() => check({ name: 'file.wav', size })).toThrow();
    for (const file of [
      null,
      new Uint8Array(4),
      { ...item.file, path: 'secret' },
      { ...item.file, data: 'abc' },
    ])
      expect(() => check(file)).toThrow();
    for (const audio of ['clock', 'demo'])
      expect(() => validateSet({ ...list, items: [{ ...item, audio }] })).toThrow();
  });
  it('rejects bad item controls, duplicates, wrong versions, malformed documents and excessive lengths', () => {
    const item = song(),
      list = emptySet();
    for (const changes of [
      { id: '' },
      { id: 'constructor' },
      { name: 'x'.repeat(257) },
      { name: ' ' },
      { notes: 'x'.repeat(4001) },
      { notes: 'bad\0' },
      { offset: NaN },
      { offset: -0.01 },
      { offset: 1.51 },
      { audio: 'mic' },
      { end: 'loop' },
      { skip: 1 },
      { media: 'abc' },
    ])
      expect(() => validateSet({ ...list, items: [{ ...item, ...changes }] })).toThrow(/Song 1/);
    const items = Array.from({ length: maxSetItems }, (_, i) => ({ ...item, id: String(i) }));
    expect(validateSet({ ...list, items }).items).toHaveLength(maxSetItems);
    for (const value of [
      null,
      [],
      { ...list, format: 'old' },
      { ...list, items: [item, item] },
      { ...list, extra: true },
      { ...list, items: [...items, item] },
      { ...list, items: null },
      { ...list, name: '' },
    ])
      expect(() => validateSet(value)).toThrow();
    expect(() => parseSet('not JSON')).toThrow();
    expect(() => parseSet('é'.repeat(maxSetBytes / 2 + 1))).toThrow(/64 MiB/);
  });
  it('applies native and strict package validation to every embedded show, including skipped songs', () => {
    const list = one(),
      item = list.items[0];
    item.skip = true;
    const s = item.show;
    for (const bad of [
      { bpm: NaN },
      { format: 'foreign' },
      { data: 'audio' },
      { levels: { ...s.levels, path: 'x' } },
      { fixtures: [{ ...s.fixtures[0], profileIndex: 0 }] },
      { fixtures: [{ ...s.fixtures[0], secret: 'password' }] },
      { cues: [{ ...s.cues[0], focus: { missing: { pan: 0, tilt: 0 } } }] },
      { cues: [{ ...s.cues[0], layers: [{ ...s.cues[0].layers[0], url: 'https://example.invalid' }] }] },
      { take: [{ at: 0, executor: 'absent', action: 'go' }] },
    ])
      expect(() => validateSet({ ...list, items: [{ ...item, show: { ...s, ...bad } }] })).toThrow(/Song 1/);
  });
});

describe('Operational rig comparison', () => {
  it('allows creative edits and renamed fixtures but rejects routing, orientation, level and geometry changes', () => {
    const a = createShow('arena'),
      b = createShow('arena');
    b.name = 'Other song';
    b.bpm = 160;
    b.duration = 300;
    b.cues[0].name = 'New intro';
    b.fixtures[0].name = 'Alias';
    b.scenic = !a.scenic;
    expect(compatibleRig(a, b)).toBe(true);
    expect(buildPatch(a.fixtures).layoutKey).not.toBe(buildPatch(b.fixtures).layoutKey);
    for (const patch of [
      { outputTarget: 'sacn' },
      { dmxUniverse: 23 },
      { dmxChannel: 3 },
      { pan: -166 },
      { tilt: 87 },
      { rotation: 82 },
      { x: 0.123456 },
      { y: 0.23456 },
      { depth: 0.321 },
      { enabled: false },
      { group: 'ambient' },
      { zoom: 45 },
      { gobo: 'dots' },
    ]) {
      const modified = structuredClone(b);
      Object.assign(modified.fixtures[0], patch);
      expect(compatibleRig(a, modified), JSON.stringify(patch)).toBe(false);
    }
    expect(compatibleRig(a, { ...b, master: a.master / 2 })).toBe(false);
    expect(compatibleRig(a, { ...b, levels: { ...b.levels, truss: 0 } })).toBe(false);
    expect(compatibleRig(a, { ...b, venue: { ...b.venue, width: b.venue.width + 1 } })).toBe(false);
    expect(compatibleRig(a, { ...b, fixtures: [...b.fixtures].reverse() })).toBe(false);
    b.fixtures[1].dmxUniverse = b.fixtures[0].dmxUniverse;
    b.fixtures[1].dmxChannel = b.fixtures[0].dmxChannel;
    expect(compatibleRig(b, structuredClone(b))).toBe(false);
  });
  it('compares ordered custom slots and fixed values independently of JSON object key order', () => {
    const a = createShow('strip120');
    a.fixtures[0] = applyPersonality(
      a.fixtures[0],
      {
        name: 'Wash',
        manufacturer: 'Studio',
        mode: '4ch',
        cells: 1,
        panRange: 360,
        tiltRange: 180,
        channels: [
          { name: 'Master', role: 'dimmer' },
          { name: 'Red', role: 'red' },
          { name: 'Green', role: 'green' },
          { name: 'Fixed', role: 'fixed', value: 0 },
        ],
      },
      true,
    );
    const b = structuredClone(a),
      slots = b.fixtures[0].personality!.channels;
    slots[0] = { role: 'dimmer', name: 'Master' };
    expect(compatibleRig(a, b)).toBe(true);
    const list = emptySet();
    list.items = [createSetItem(a)];
    expect(parseSet(serializeSet(list))).toEqual(list);
    slots[3].value = 4;
    expect(compatibleRig(a, b)).toBe(false);
    slots[3].value = 0;
    [slots[1], slots[2]] = [slots[2], slots[1]];
    expect(compatibleRig(a, b)).toBe(false);
  });
});

describe('Crew sheet', () => {
  it('counts elapsed run time past an hour, skips omitted items, quotes multiline notes and neutralizes spreadsheet formulas', () => {
    const list = emptySet();
    list.name = '=Formula';
    const first = song(),
      skip = song(),
      last = song();
    first.name = 'Act "one"';
    first.show.duration = 3600.125;
    first.end = 'next';
    skip.skip = true;
    skip.show.duration = 600;
    last.name = ' +SUM(A1)';
    last.notes = '@Cue\nHold until clear';
    list.items = [first, skip, last];
    const csv = setCsv(list);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain(
      '"\'=Formula",1,"Act ""one""","Play","00:00:00.000","01:00:00.125","01:00:00.125","next"',
    );
    expect(csv).toContain('"Skip","","00:10:00.000",""');
    expect(csv).toContain('"\' +SUM(A1)","Play","01:00:00.125"');
    expect(csv).toContain('"\'@Cue\nHold until clear"');
    expect(csv).toContain('"Björk, 01.wav",32000000');
  });
});
