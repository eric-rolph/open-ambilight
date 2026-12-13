import { describe, it, expect } from 'vitest';
import { createShow, fixture } from '../presets';
import { exportBundle, productionZip } from '../bundle';
import { exportCsv, exportMvr } from '../exchange';
import { createPiece } from '../scenic';
import { mapRig } from '../tourMap';
import { applyTour } from '../tourShow';
import {
  csv,
  freshTransfer,
  loadTransfer,
  readTourFile,
  serializeTransfer,
  tourCsv,
  transferFormat,
} from '../tourData';

// Use the Blob-backed files that a user selects in Studio, not mocked I/O.
function file(name: string, data: BlobPart) {
  return new File([new Blob([data])], name);
}
function visit() {
  const source = createShow('theatre'),
    dest = createShow('arena');
  dest.set = [{ ...createPiece('truss', dest.venue), fixtureId: dest.fixtures[1].id }];
  dest.cues[0].name = 'Do not import this programming';
  const transfer = freshTransfer(source, dest);
  transfer.selection = 'roles';
  transfer.aim = 'copy';
  transfer.rules.mode = 'spatial';
  transfer.rules.roles = { truss: 'wings', floor: null };
  transfer.rules.pins = {
    [source.fixtures[0].id]: [dest.fixtures[2].id, dest.fixtures[0].id],
    [source.fixtures[1].id]: [],
  };
  return { source, dest, transfer };
}
describe('portable touring assignments', () => {
  it('refuses a map when a lost ID changes a resolved match', () => {
    const a = createShow('strip120'),
      b = structuredClone(a);
    b.fixtures[0].name = 'Renamed';
    const t = freshTransfer(a, b);
    t.rules.mode = 'identity';
    const data = JSON.parse(serializeTransfer(a, t));
    expect(() => loadTransfer(createShow('strip120'), data)).toThrow(/assignments changed/i);
  });
  it('exports only the rig, preserves ordered pins and skips across regenerated source IDs, and resets raw copy consent', async () => {
    const { source, dest, transfer } = visit();
    const before = structuredClone({ source, transfer });
    const text = serializeTransfer(source, transfer);
    expect(text).not.toContain(dest.cues[0].name);
    expect(text).not.toContain(source.fixtures[0].id);
    expect(JSON.parse(text)).toMatchObject({
      format: transferFormat,
      selection: 'roles',
      aim: 'same',
      mode: 'spatial',
      destination: { kind: 'rig' },
      pins: [
        [0, [dest.fixtures[2].id, dest.fixtures[0].id]],
        [1, []],
      ],
    });
    const fresh = createShow('theatre');
    expect(fresh.fixtures[0].id).not.toBe(source.fixtures[0].id);
    const loaded = await readTourFile(fresh, file('night.map.JSON', text));
    expect(loaded.rules.pins).toEqual({
      [fresh.fixtures[0].id]: [dest.fixtures[2].id, dest.fixtures[0].id],
      [fresh.fixtures[1].id]: [],
    });
    expect(loaded.rules.roles).toEqual(transfer.rules.roles);
    expect(loaded.destination.fixtures).toEqual(dest.fixtures);
    expect(loaded.destination.set).toEqual(dest.set);
    expect(loaded.aim).toBe('same');
    expect(loaded.selection).toBe('roles');
    const applied = applyTour(fresh, loaded.destination, loaded.rules, loaded.aim, loaded.selection);
    expect(applied.show.cues[0].name).toBe(fresh.cues[0].name);
    expect({ source, transfer }).toEqual(before);
  });
  it('persists explicit clear and fixture lock while ignoring harmless program edits', () => {
    const { source, transfer } = visit();
    transfer.aim = 'clear';
    transfer.selection = 'fixtures';
    const data = JSON.parse(serializeTransfer(source, transfer));
    source.cues[0].name = 'Overture';
    source.fixtures[0].dmxChannel = 17;
    expect(loadTransfer(source, data)).toMatchObject({ aim: 'clear', selection: 'fixtures' });
    source.fixtures[0].depth += 0.01;
    expect(() => loadTransfer(source, data)).toThrow(/source plot changed/i);
  });
  it('pins one source strip across every new destination, and refuses a blank rig', () => {
    const source = createShow('strip120'),
      destination = createShow('theatre');
    const x = freshTransfer(source, destination);
    expect(x.selection).toBe('fixtures');
    expect(x.rules.pins[source.fixtures[0].id]).toEqual(destination.fixtures.map((f) => f.id));
    expect(x.notes.join(' ')).toMatch(/entire new rig/);
    expect(() => freshTransfer(source, createShow('blank'))).toThrow(/at least one fixture/);
  });
  it('rejects incompatible, ambiguous and forged map settings, including an empty embedded rig', () => {
    const { source, dest, transfer } = visit();
    const saved = JSON.parse(serializeTransfer(source, transfer));
    const target = dest.fixtures[0].id;
    for (const patch of [
      { format: 'v2' },
      { extra: true },
      { mode: 'auto' },
      { aim: 'copy' },
      { selection: 'always' },
      { roles: { truss: 'none' } },
      {
        pins: [
          [0, []],
          [0, [target]],
        ],
      },
      {
        pins: [
          [0, [target]],
          [1, [target]],
        ],
      },
      { pins: [[source.fixtures.length, []]] },
      { pins: [[0, ['stale']]] },
      { pins: [[0.5, []]] },
      { destination: JSON.parse(exportBundle(createShow('blank'), 'rig')) },
      { destination: JSON.parse(exportBundle(dest, 'cues')) },
    ])
      expect(
        () => loadTransfer(source, { ...saved, ...patch }),
        JSON.stringify(Object.keys(patch)),
      ).toThrow();
  });
  it('imports a real Studio project, rig, production ZIP, patch CSV and MVR from local files', async () => {
    const source = createShow('theatre'),
      dest = createShow('strip120');
    dest.fixtures[0].name = 'Pixel "C", east';
    dest.cues[0].name = 'Do not install';
    const text = JSON.stringify(dest);
    const cases = [
      file('home.show.json', text),
      file('modules-rig.json', exportBundle(dest, 'rig')),
      file('home.production.zip', productionZip(dest)),
      file('visit.CSV', exportCsv(dest.fixtures)),
      file('visit.mvr', exportMvr(dest.fixtures, dest.venue)),
    ];
    for (const input of cases) {
      const t = await readTourFile(source, input);
      expect(t.destination.fixtures).toHaveLength(1);
      expect(t.destination.fixtures[0]).toMatchObject({
        name: dest.fixtures[0].name,
        dmxUniverse: 1,
        dmxChannel: 1,
      });
      expect(t.destination.venue.width).toBe(
        input.name.endsWith('.CSV') ? source.venue.width : dest.venue.width,
      );
      if (input.name.endsWith('.CSV') || input.name.endsWith('.mvr'))
        expect(t.notes.length).toBeGreaterThan(0);
      const result = applyTour(source, t.destination, t.rules, t.aim, t.selection);
      expect(result.show.cues[0].name).toBe(source.cues[0].name);
    }
  });
  it('rejects malformed, unrelated, empty and oversized files before use', async () => {
    const source = createShow('theatre');
    await expect(readTourFile(source, file('bad.json', '{'))).rejects.toThrow(/Studio show/i);
    await expect(readTourFile(source, file('bad.json', 'null'))).rejects.toThrow(/rig|Studio|package/i);
    await expect(readTourFile(source, file('bad.csv', 'title,other\napple,pear'))).rejects.toThrow(/column/i);
    await expect(
      readTourFile(source, file('blank.json', JSON.stringify(createShow('blank')))),
    ).rejects.toThrow(/fixture/);
    await expect(readTourFile(source, file('effects.json', exportBundle(source, 'effects')))).rejects.toThrow(
      /package/i,
    );
    const big = file('too-big.json', '');
    Object.defineProperty(big, 'size', { value: 33 * 1024 * 1024, configurable: true });
    await expect(readTourFile(source, big)).rejects.toThrow(/32 MiB/);
    Object.defineProperty(big, 'size', { value: 65 * 1024 * 1024 });
    await expect(readTourFile(source, big)).rejects.toThrow(/64 MiB/);
  });
  it('exports one crew row per assignment and retains skipped, unmatched and unused fixtures with guarded spreadsheet cells', () => {
    const source = createShow('blank'),
      dest = createShow('blank');
    source.name = '=1+1';
    source.fixtures = ['a', 'b', 'c'].map((id) =>
      fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id, name: id }),
    );
    dest.fixtures = ['r', 's', 't'].map((id) =>
      fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id, name: id, dmxChannel: 7 }),
    );
    dest.fixtures[0].name = ' +Head, "R"';
    const links = mapRig(source.fixtures, dest.fixtures, {
      mode: 'identity',
      roles: {},
      pins: { a: ['s', 'r'], b: [] },
    });
    const text = tourCsv(source, dest, links, 'fixtures');
    const [header, ...rows] = text.trimEnd().split('\r\n');
    expect(header).toContain('From ID');
    expect(header).toContain('To Address');
    expect(rows).toHaveLength(5);
    expect(rows.map((x) => x.includes('"Pinned"'))).toEqual([true, true, false, false, false]);
    expect(rows[0]).toContain('"1.007"');
    expect(rows[0]).toMatch(/"s"$/);
    expect(rows[1]).toContain('"\' +Head, ""R"""');
    expect(rows[2]).toContain('"Skipped"');
    expect(rows[3]).toContain('"No match"');
    expect(rows[4]).toContain('"No source"');
    expect(rows.every((r) => r.startsWith('"\'=1+1"'))).toBe(true);
    expect(csv([['@f', -4, '\tvalue', 'a"b']])).toBe('\uFEFF"\'@f",-4,"\'\tvalue","a""b"\r\n');
  });
});
