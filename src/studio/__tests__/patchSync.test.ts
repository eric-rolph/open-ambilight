import { describe, it, expect } from 'vitest';
import { exportCsv, parseRows } from '../exchange';
import { makeExecutor } from '../executorDesign';
import { linkLayer, makeEntry } from '../library';
import { type Fixture, validateShow } from '../model';
import { autoPatch, buildPatch } from '../patch';
import { applyWorksheet, readWorksheet, sharePatch, worksheet, type SheetChange } from '../patchSync';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { createPiece } from '../scenic';
import { createSetItem, emptySet, parseSet, serializeSet, type SetItem } from '../setlist';
import { vl3600 } from '../vl3600';

function rig(prefix = '') {
  return autoPatch([
    fixture('moving_head', 'truss', 1 / 3, 0.2, 0.3, {
      id: prefix + 'a',
      name: 'High',
      circuit: 'A',
      watts: 40,
      cable: 1.25,
      focus: 'Center',
    }),
    fixture('strip', 'floor', 0.5, 0.8, 0.1, { id: prefix + 'b', name: 'Low', focus: 'Step' }),
    fixture('spot', 'wings', 0.8, 0.5, 0.4, { id: prefix + 'c', name: 'Side' }),
  ]);
}
const rows = (text: string) => parseRows(text.replace(/^\uFEFF/, ''));
const csv = (table: string[][], sep = ',') =>
  table.map((row) => row.map((s) => '"' + s.replaceAll('"', '""') + '"').join(sep)).join('\n');
function edits(source: Fixture[], updates: Record<string, string>) {
  const table = rows(worksheet(source, [0]));
  for (const [name, value] of Object.entries(updates)) {
    const index = table[0].indexOf(name);
    expect(index, name).toBeGreaterThanOrEqual(0);
    table[1][index] = value;
  }
  return csv(table);
}

describe('field-by-field worksheet reconciliation', () => {
  it('preserves literal spreadsheet text, formula guards and custom maps without exporting channel details', () => {
    const fixtures = rig();
    fixtures[0] = applyPersonality(fixtures[0], vl3600(true));
    Object.assign(fixtures[0], {
      id: '@fixture',
      name: '  =X(1,"L") & 歌 🎸',
      focus: "'=Singer",
      circuit: '＋Rack A',
    });
    fixtures[1].circuit = "'001";
    const text = worksheet(fixtures);
    expect(text.startsWith('\uFEFFNo.')).toBe(true);
    expect(text).toContain('"\u0027  =X(1,""L"") & 歌 🎸"');
    expect(text).toContain('"\u0027＋Rack A"');
    expect(text).toContain('"\u0027\u0027=Singer"');
    expect(text).not.toContain('VL3600');
    expect(readWorksheet(fixtures, text)).toEqual([]);
    expect(readWorksheet(fixtures, csv(rows(text), '\t'))).toEqual([]);
    expect(readWorksheet(fixtures, exportCsv(fixtures))).toEqual([]);
  });

  it('matches sorted subsets by ID with independent column order and ignores sheet-only formatting', () => {
    const fixtures = rig();
    const table = rows(worksheet(fixtures, [2, 0]));
    const names = table[0];
    table[1][names.indexOf('No.')] = '1';
    table[1][names.indexOf('Group')] = 'Backline';
    table[2][names.indexOf('X (0-1)')] = (1 / 3).toPrecision(15);
    table[2][names.indexOf('Cable (m)')] = '1.2500';
    const local = [...fixtures].reverse();
    const changes = readWorksheet(
      local,
      csv(
        table.map((r) => r.reverse()),
        ';',
      ),
    );
    expect(changes).toEqual([
      expect.objectContaining({
        index: 0,
        key: 'group',
        before: 'wings',
        base: 'wings',
        after: 'rim',
        conflict: false,
      }),
    ]);
    const merged = applyWorksheet(local, changes);
    expect(merged.map((f) => f.id)).toEqual(['c', 'b', 'a']);
    expect(merged[0].group).toBe('rim');
    expect(merged[2].x).toBe(1 / 3);
  });

  it('keeps local-only and convergent edits, lets the operator select conflicts cell by cell', () => {
    const fixtures = rig();
    const incoming = edits(fixtures, {
      Name: 'Key',
      Circuit: 'Desk B',
      Focus: '',
      Watts: '72',
      'Y (0-1)': '0.625',
    });
    const local = structuredClone(fixtures);
    Object.assign(local[0], { watts: 70, cable: 8, circuit: 'Desk B', focus: 'Local preset', x: 0.3 });
    const before = structuredClone(local);
    const changes = readWorksheet(local, incoming);
    expect(changes.map((entry) => entry.key)).toEqual(['name', 'watts', 'focus', 'y']);
    expect(changes.filter((c) => c.conflict)).toEqual([
      expect.objectContaining({ key: 'watts', before: 70, after: 72, base: 40 }),
      expect.objectContaining({ key: 'focus', before: 'Local preset', after: '', base: 'Center' }),
    ]);
    const selected = changes.filter((c) => !c.conflict || c.key === 'focus');
    const merged = applyWorksheet(local, selected);
    expect(merged[0]).toEqual({ ...before[0], name: 'Key', focus: '', y: 0.625 });
    expect(readWorksheet(merged, incoming).map((c) => c.key)).toEqual(['watts']);
    expect(local).toEqual(before);
  });

  it('preserves non-editable settings in standard CSV and flags every difference without a base', () => {
    const original = rig();
    const oldSheet = structuredClone(original);
    Object.assign(oldSheet[1], {
      enabled: false,
      outputTarget: 'artnet',
      rotation: 77,
      ledCount: 99,
      profile: 'rgbw',
      name: 'Front',
      watts: 90,
    });
    const changes = readWorksheet(original, exportCsv(oldSheet));
    expect(changes.map((c) => c.key)).toEqual(['name', 'watts']);
    expect(changes.every((c) => c.conflict && !Object.hasOwn(c, 'base'))).toBe(true);
    expect(applyWorksheet(original, changes)[1]).toEqual({ ...original[1], name: 'Front', watts: 90 });
    expect(readWorksheet(original, 'ID,Name,Watts\nb,Front,90')).toEqual(changes);
    const table = rows(worksheet(original));
    const mini = table.map((row) => ['ID', 'Focus', 'Studio baseline'].map((k) => row[table[0].indexOf(k)]));
    mini[1][1] = 'Drummer';
    expect(readWorksheet(original, csv(mini))).toEqual([
      expect.objectContaining({ key: 'focus', after: 'Drummer', conflict: false }),
    ]);
  });

  it('leaves legal addresses with overlaps editable, rejects stale or fabricated selections', () => {
    const source = rig();
    const edits = readWorksheet(source, 'ID,Channel\na,9');
    expect(buildPatch(applyWorksheet(source, edits)).valid).toBe(false);
    expect(() => applyWorksheet(source, [...edits, ...edits])).toThrow(/once|one change/i);
    expect(() => applyWorksheet([...source].reverse(), edits)).toThrow(/changed/i);
    const fresh = readWorksheet(source, 'ID,Universe\na,4');
    expect(() => applyWorksheet([...source].reverse(), fresh)).toThrow(/changed/i);
    for (const bad of [
      { key: 'id' },
      { key: 'enabled' },
      { key: '__proto__' },
      { key: 'outputTarget' },
      { before: 4 },
      { index: -1 },
      { after: 0 },
      { after: '1' },
      { after: 512.1 },
    ])
      expect(() => applyWorksheet(source, [{ ...fresh[0], ...bad } as SheetChange])).toThrow();
  });

  it('rejects missing identity, damaged baselines, unknown columns, malformed fields and duplicate rows', () => {
    const source = rig();
    const text = worksheet(source);
    const table = rows(text);
    table[1][table[0].indexOf('Studio baseline')] = table[2][table[0].indexOf('Studio baseline')];
    for (const input of [
      csv(table),
      text.replace('Studio baseline', 'History'),
      text.replace('""version"":1', '""version"":2'),
      'ID,Circuit,Focus\na,Desk',
      'ID,Name\nz,Foreign',
      'ID,Watts\na,4\na,6',
      'No.,Name\n1,New',
      'ID,Name,name\na,A,B',
      'ID,Name\na,"Broken',
      'ID,Enabled\na,yes',
      'ID,Watts\na,Infinity',
      'ID,Name\na,   ',
      'ID,Watts\na,=1+2',
      'ID,Focus\na,"One\nTwo"',
      'ID,Cable (m)\na,100001',
      'ID,Group\na,constructor',
      'ID,X (0-1)\na,1.1',
      'ID,Channel\na,0',
      'ID,Channel\na,513',
      'ID,Universe\na,32769',
      'ID,Universe\na,2.5',
      'ID,Watts\na,',
      'ID,Channel\na,2\nb,wrong',
    ])
      expect(() => readWorksheet(source, input), input.slice(0, 28)).toThrow();
    for (const bad of [[], [0, 0], [1.2], [-1], [3]]) expect(() => worksheet(source, bad)).toThrow();
  });

  it('round-trips 400 fixtures and offers one precise edit without expanding the patch', () => {
    const show = createShow('amphitheatre');
    const table = rows(worksheet(show.fixtures));
    table[400][table[0].indexOf('Name')] = 'Guest wall';
    const changes = readWorksheet(show.fixtures, csv(table));
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ index: 399, key: 'name', after: 'Guest wall' });
  });
});

function concert(prefix = '') {
  const s = createShow('blank');
  s.fixtures = rig(prefix);
  const c = s.cues[0];
  c.layers = [makeLayer({ mask: [prefix + 'a', prefix + 'b'] })];
  c.balance = { pixels: { gain: 0.24, hue: -15, saturation: 1.2 } };
  c.focus = { [prefix + 'a']: { pan: 15, tilt: -10 } };
  s.library = [makeEntry(s, 'group', 'Group', c.layers[0])];
  linkLayer(c.layers[0], s.library[0]);
  s.executors = [makeExecutor(2, [c])];
  s.take = [{ at: 3, executor: s.executors[0].id, action: 'go' }];
  s.set = [{ ...createPiece('box', s.venue), fixtureId: prefix + 'b' }];
  return validateShow(s);
}
const program = (...items: SetItem[]) => ({ ...emptySet(), items });

describe('patch sharing across set lists', () => {
  it('updates compatible plots with independent IDs or local labels, preserving skipped songs and programming', () => {
    const source = concert(),
      next = structuredClone(source);
    next.fixtures[0] = applyPersonality(next.fixtures[0], vl3600(true));
    Object.assign(next.fixtures[1], { name: 'New edge', optic: 'batten', circuit: 'Rack B' });
    next.fixtures = autoPatch(next.fixtures, 5);
    const local = createSetItem(source),
      guest = createSetItem(concert('guest')),
      spare = createSetItem(createShow('strip120'));
    local.show.fixtures[0].name = 'Song-specific key';
    guest.audio = 'file';
    guest.file = { name: 'Hook.wav', size: 3100 };
    guest.offset = 0.4;
    spare.skip = true;
    const list = program(local, guest, spare);
    const original = structuredClone([list, source, next]);
    const result = sharePatch(list, source, next);
    expect([list, source, next]).toStrictEqual(original);
    expect(result.items[2]).toStrictEqual(spare);
    for (const [i, item] of result.items.slice(0, 2).entries()) {
      const expected = structuredClone(list.items[i]);
      expected.show.fixtures = structuredClone(next.fixtures);
      expected.show.fixtures[0].name = list.items[i].show.fixtures[0].name;
      expected.show.fixtures.forEach((f, j) => (f.id = list.items[i].show.fixtures[j].id));
      expect(item).toStrictEqual(expected);
    }
    expect(parseSet(serializeSet(result)).items[1].show.cues).toEqual(guest.show.cues);
    result.items[0].show.fixtures[0].personality!.name = 'Only here';
    expect(result.items[1].show.fixtures[0].personality!.name).not.toBe('Only here');
    expect(next.fixtures[0].personality!.name).not.toBe('Only here');
  });

  it('rejects stale, mixed and colliding patches before changing any song', () => {
    const source = concert();
    const first = createSetItem(source);
    for (const field of ['master', 'venue', 'name', 'address', 'profile', 'reuse']) {
      const guest = createSetItem(concert('copy'));
      if (field === 'master') guest.show.master = 0.02;
      if (field === 'venue') guest.show.venue.width++;
      if (field === 'name') guest.show.fixtures[0].name = 'Different';
      if (field === 'address') guest.show.fixtures[1].dmxUniverse++;
      if (field === 'profile') guest.show.fixtures[1].ledCount++;
      if (field === 'reuse') guest.show.fixtures[2].id = 'b';
      const list = program(first, guest);
      const old = structuredClone(list);
      expect(() => sharePatch(list, source, source), field).toThrow(/Song 2/);
      expect(list).toStrictEqual(old);
    }
    const cut = createSetItem(concert('other'));
    cut.show.fixtures[2].id = 'copya';
    expect(() => sharePatch(program(createSetItem(concert('copy')), cut), source, source)).toThrow(/reuse/);
    const next = structuredClone(source);
    next.fixtures[1].dmxChannel = 1;
    expect(() => sharePatch(program(first), source, next)).toThrow(/overlap/i);
    next.fixtures.reverse();
    expect(() => sharePatch(program(first), source, next)).toThrow(/order/);
    expect(() => sharePatch(program({ ...first, skip: true }), source, source)).toThrow(/Enable/);
  });
});
