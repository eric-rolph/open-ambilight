import { describe, it, expect } from 'vitest';
import type { Fixture } from '../model';
import { fixture, createShow } from '../presets';
import { createStackDemo } from '../stackRecipes';
import { mapRig, validateRules, type TourRules } from '../tourMap';

const head = (id: string, x = 0.5, extra: Partial<Fixture> = {}) =>
  fixture('moving_head', 'truss', x, 0.5, 0.5, { id, name: id, ...extra });
const strip = (id: string, x = 0.5, extra: Partial<Fixture> = {}) =>
  fixture('strip', 'truss', x, 0.5, 0.5, { id, name: id, ...extra });
const rules = (mode: TourRules['mode'], extra: Partial<TourRules> = {}): TourRules => ({
  mode,
  roles: {},
  pins: {},
  ...extra,
});

describe('Tour map priority', () => {
  it('reserves every manual pin first and never implicitly expands, sorts or shares pin targets', () => {
    const a = [head('L'), head('M'), head('R')],
      b = [head('L'), head('R'), head('other')];
    const settings = rules('spread', { pins: { M: ['R', 'L'], R: [] } });
    const before = structuredClone([a, b, settings]);
    const links = mapRig(a, b, settings);
    expect(links).toEqual([
      { source: 'L', targets: ['other'], reason: 'position' },
      { source: 'M', targets: ['R', 'L'], reason: 'manual' },
      { source: 'R', targets: [], reason: 'skip' },
    ]);
    links[1].targets.reverse();
    expect([a, b, settings]).toStrictEqual(before);
  });

  it('reserves stable IDs in all roles ahead of name matches and maps disabled fixtures', () => {
    const a = [head('earlier', 0.3, { name: 'Key' }), head('ID', 0.2, { name: 'Spot' })];
    const b = [
      head('ID', 0.8, { name: 'KEY', group: 'rim', enabled: false }),
      head('elsewhere', 0.1, { group: 'floor' }),
    ];
    for (const mode of ['identity', 'spatial', 'spread'] as const)
      expect(mapRig(a, b, rules(mode))).toEqual([
        { source: 'earlier', targets: [], reason: 'unmapped' },
        { source: 'ID', targets: ['ID'], reason: 'id' },
      ]);
  });

  it('uses unique trimmed canonical names and kinds, never an ambiguous label on either plot', () => {
    const a = [
      head('s1', 0.2, { name: 'Étoile' }),
      head('s2', 0.3, { name: 'Key' }),
      head('s3', 0.4, { name: 'Wing' }),
      head('s4', 0.5, { name: 'wing' }),
      strip('s5', 0.6, { name: 'Bar' }),
    ];
    const b = [
      head('d1', 0.5, { name: '  e\u0301TOILE ', group: 'ambient' }),
      head('d2', 0.6, { name: 'Key' }),
      head('d3', 0.7, { name: 'Key' }),
      head('d4', 0.8, { name: 'Wing' }),
      head('d5', 0.9, { name: 'Bar' }),
    ];
    expect(mapRig(a, b, rules('identity')).map((x) => x.reason)).toEqual([
      'name',
      'unmapped',
      'unmapped',
      'unmapped',
      'unmapped',
    ]);
    expect(mapRig(a, b, rules('spatial'))[0].targets).toEqual(['d1']);
  });

  it('restricts both ID and name matches to redirected roles and honors null groups below explicit pins', () => {
    const a = [
      head('key'),
      head('skipped', 0.2, { group: 'floor' }),
      head('override', 0.3, { group: 'floor' }),
    ];
    const b = [
      head('key'),
      head('replacement', 0.3, { name: 'key', group: 'wings' }),
      head('skipped', 0.4, { group: 'floor' }),
    ];
    const r = rules('identity', { roles: { truss: 'wings', floor: null }, pins: { override: ['skipped'] } });
    expect(mapRig(a, b, r)).toEqual([
      { source: 'key', targets: ['replacement'], reason: 'name' },
      { source: 'skipped', targets: [], reason: 'skip' },
      { source: 'override', targets: ['skipped'], reason: 'manual' },
    ]);
    r.roles.truss = 'rim';
    r.mode = 'spread';
    expect(mapRig(a, b, r)[0]).toMatchObject({ targets: [], reason: 'unmapped' });
  });
});

describe('Spatial adaptation', () => {
  it('minimizes total position error instead of taking a closer target needed more by another light', () => {
    // The left source is closer to the right target, but the right source
    // needs it more. Storage order should not change this pairing.
    const a = [head('R', 0.6), head('L', 0.45)];
    const b = [head('dR', 0.5), head('dL', 0.05)];
    const mapped = mapRig(a, b, rules('spatial'));
    expect(mapped.map((x) => x.targets)).toEqual([['dR'], ['dL']]);
    expect(mapRig(a.toReversed(), b.toReversed(), rules('spatial'))).toEqual(mapped.toReversed());
  });
  it('keeps movers, pixel strips and tilt battens together before considering local distance', () => {
    const a = [head('src1', 0), strip('src2', 0.5), strip('src3', 1, { optic: 'batten' })];
    const b = [head('dst1', 1), strip('dst2', 0), strip('dst3', 0.5, { optic: 'batten' })];
    expect(mapRig(a, b, rules('spatial')).map((x) => x.targets)).toEqual([['dst1'], ['dst2'], ['dst3']]);
  });
  it('uses elevation and depth on a smaller plot and leaves missing roles unmapped', () => {
    const a = [
      head('far', 0.5, { depth: 1 }),
      head('high', 0.5, { y: 0.01 }),
      head('close', 0.5, { depth: 0 }),
      head('wing', 0.1, { group: 'wings' }),
    ];
    const b = [
      head('low', 0.5, { depth: 0.1 }),
      head('high2', 0.5, { y: 0.05 }),
      head('ambient', 0.1, { group: 'ambient' }),
    ];
    expect(mapRig(a, b, rules('spread')).map((x) => x.targets)).toEqual([[], ['high2'], ['low'], []]);
  });
  it('gives each same-role source a primary match before spreading remaining lights in spatial order', () => {
    const a = [head('L', 0.2), head('R', 0.8)];
    const b = [
      head('a', 0.94),
      head('b', 0.21),
      head('c', 0.06),
      head('d', 0.8),
      head('e', 0.1),
      head('f', 0.01, { group: 'floor' }),
    ];
    expect(mapRig(a, b, rules('spatial')).map((x) => x.targets)).toEqual([['b'], ['d']]);
    expect(mapRig(a, b, rules('spread')).map((x) => x.targets)).toEqual([
      ['b', 'c', 'e'],
      ['d', 'a'],
    ]);
  });
  it('retains primary ID targets, spreads coincident spares evenly and respects empty pins', () => {
    const a = [head('A'), head('B'), head('skipped')];
    const b = [head('1'), head('B'), head('A'), head('2'), head('3'), head('4')];
    expect(mapRig(a, b, rules('spread', { pins: { skipped: [] } })).map((x) => x.targets)).toEqual([
      ['A', '1', '3'],
      ['B', '2', '4'],
      [],
    ]);
  });
  it('processes independent festival rigs and a reversed 4096-light plot without shared targets', () => {
    const source = createShow('amphitheatre').fixtures;
    const dest = createShow('amphitheatre').fixtures;
    const festival = mapRig(source, dest, rules('spread'));
    expect(new Set(festival.flatMap((x) => x.targets)).size).toBe(400);
    const a = Array.from({ length: 4096 }, (_, i) => head('A' + i, i / 4096, { name: 'Bar' }));
    const b = a.map((f, i) => ({ ...f, id: 'B' + i, name: 'Other', x: f.x + 0.00001 })).reverse();
    const mapped = mapRig(a, b, rules('spatial'));
    expect(mapped.every((link, i) => link.targets.length === 1 && link.targets[0] === 'B' + i)).toBe(true);
  });
});

describe('Capability-first adaptation', () => {
  const smart = rules('capability');
  const spot = (id: string, x: number, group: Fixture['group'] = 'truss') =>
    fixture('spot', group, x, 0.5, 0.5, { id, name: id });
  const panel = (id: string, x: number, group: Fixture['group'] = 'center') =>
    fixture('matrix', group, x, 0.5, 0.5, { id, name: id });

  it('protects all 88 moving-head primaries across the festival rig and leaves pixels available for explicit fills', () => {
    const a = createStackDemo().fixtures,
      b = createShow('amphitheatre').fixtures;
    const before = JSON.stringify([a, b]);
    const movers = new Set(b.filter((f) => f.kind === 'moving_head').map((f) => f.id));
    const spread = mapRig(a, b, rules('spread')),
      links = mapRig(a, b, smart);
    expect(spread.filter((l) => movers.has(l.targets[0]))).toHaveLength(56);
    expect(links.filter((l) => movers.has(l.targets[0]))).toHaveLength(88);
    const ids = links.flatMap((l) => l.targets);
    expect(ids).toHaveLength(192);
    expect(new Set(ids)).toEqual(movers);
    expect(mapRig(a, b, smart)).toEqual(links);
    expect(JSON.stringify([a, b])).toBe(before);
  });
  it('crosses groups to retain separate spot, yoke, matrix and strip looks even when IDs are reused', () => {
    const a = [head('h', 0), spot('s', 1), strip('bar', 0.1), panel('panel', 0.9)];
    const b = [
      strip('h', 0),
      head('s', 1, { group: 'wings' }),
      panel('bar', 0.1, 'wings'),
      spot('panel', 0.9, 'floor'),
      strip('spare', 1, { group: 'rim' }),
      spot('spare spot', 0.05, 'ambient'),
    ];
    const links = mapRig(a, b, smart);
    expect(links.map((l) => new Set(l.targets))).toEqual([
      new Set(['s']),
      new Set(['panel', 'spare spot']),
      new Set(['h', 'spare']),
      new Set(['bar']),
    ]);
    expect(links.every((l) => l.reason === 'position')).toBe(true);
    expect(mapRig([strip('foo')], [head('foo')], smart)[0].reason).toBe('unmapped');
  });
  it('prefers clones of the right kind to surplus primaries of the wrong kind, on rectangular plots', () => {
    const a = [head('extra1'), head('extra2'), head('extra3'), spot('source', 0.95)];
    const b = [spot('A', 0.01), spot('B', 0.91), spot('C', 0.5)];
    const links = mapRig(a, b, smart);
    expect(links.map((l) => l.targets)).toEqual([[], [], [], ['B', 'A', 'C']]);
    expect(mapRig([head('A')], [spot('A', 0.5), head('new', 0.95)], smart)[0].targets).toEqual(['new', 'A']);
  });
  it('distinguishes static and motorized optics even when their labels agree', () => {
    const a = [
      strip('static', 0),
      strip('tilt', 1, { optic: 'batten' }),
      strip('pixel', 0.8, { optic: 'hybrid' }),
    ];
    const b = [
      strip('bar', 0, { group: 'wings', name: 'static', optic: 'batten' }),
      strip('fixed', 1, { group: 'rim', name: 'tilt' }),
      strip('light', 0.1, { group: 'floor', optic: 'hybrid' }),
    ];
    expect(mapRig(a, b, smart).map((l) => l.targets)).toEqual([['fixed'], ['bar'], ['light']]);
  });
  it('uses group proximity, position, optical channels and stable identity among compatible fixtures', () => {
    const zoom = {
      name: 'Profile',
      manufacturer: 'Test',
      mode: 'Zoom',
      cells: 1,
      panRange: 360,
      tiltRange: 180,
      channels: (['pan', 'tilt', 'zoom', 'dimmer'] as const).map((role) => ({ name: role, role })),
    };
    const a = [head('key', 0.1, { personality: zoom })];
    const pick = (b: Fixture[]) => mapRig(a, b, smart)[0];
    expect(pick([head('near', 0.1), head('zoom', 0.2, { personality: zoom })]).targets[0]).toBe('zoom');
    expect(pick([head('local', 0.3), head('other', 0.1, { group: 'floor' })]).targets[0]).toBe('local');
    expect(pick([head('far', 1), head('adjacent', 0.12, { group: 'wings' })]).targets[0]).toBe('adjacent');
    expect(pick([head('key', 1), head('close', 0.1)])).toMatchObject({
      reason: 'id',
      targets: ['key', 'close'],
    });
    expect(pick([head('new', 1, { name: 'KEY' }), head('close', 0.1)])).toMatchObject({
      reason: 'name',
      targets: ['new', 'close'],
    });
  });
  it('keeps explicit routes strict, pinned targets exclusive and skipped sources out of the donor pool', () => {
    const a = [
      head('h'),
      head('skip', 0.2, { group: 'floor' }),
      head('pin', 0.9, { group: 'floor' }),
      strip('bar'),
      head('absent', 0.25, { group: 'center' }),
      strip('off', 1, { group: 'ambient' }),
    ];
    const b = [
      head('h'),
      head('W1', 0.2, { group: 'wings' }),
      head('W2', 0.51, { group: 'wings' }),
      head('skip', 0.2, { group: 'floor' }),
      strip('pinned'),
      panel('extra', 0.1, 'wings'),
      strip('off'),
    ];
    const r = rules('capability', {
      roles: { truss: 'wings', floor: null, center: 'rim' },
      pins: { pin: ['pinned', 'skip'], off: [] },
    });
    expect(mapRig(a, b, r)).toEqual([
      { source: 'h', targets: ['W2', 'W1'], reason: 'position' },
      { source: 'skip', targets: [], reason: 'skip' },
      { source: 'pin', targets: ['pinned', 'skip'], reason: 'manual' },
      { source: 'bar', targets: ['extra'], reason: 'position' },
      { source: 'absent', targets: [], reason: 'unmapped' },
      { source: 'off', targets: [], reason: 'skip' },
    ]);
  });
  it('never consumes inaccessible targets on the large-rig fallback', () => {
    const a = Array.from({ length: 512 }, (_, i) =>
      head('s' + i, i / 512, { group: i < 256 ? 'truss' : 'wings' }),
    );
    const b = a.map((_, i) => head('d' + i, i / 512, { group: 'floor' }));
    const links = mapRig(a, b, rules('capability', { roles: { truss: 'rim' } }));
    expect(links.slice(0, 256).every((l) => l.reason === 'unmapped')).toBe(true);
    expect(links.slice(256).every((l) => l.targets.length)).toBe(true);
    expect(new Set(links.flatMap((l) => l.targets)).size).toBe(b.length);
  });
});

describe('Tour rule validation', () => {
  const a = [head('A'), head('B')],
    b = [head('X'), head('Y')];
  it('accepts frozen arrays and empty changes, without inventing targets', () => {
    const r = rules('identity');
    expect(validateRules(Object.freeze(a), Object.freeze(b), Object.freeze(r))).toBe(r);
    expect(mapRig([], b, r)).toEqual([]);
    expect(mapRig(a, [], r).map((x) => x.reason)).toEqual(['unmapped', 'unmapped']);
  });
  it('rejects duplicate destinations across or within pins', () => {
    const duplicates: TourRules['pins'][] = [{ A: ['X', 'X'] }, { A: ['X'], B: ['X'] }];
    for (const pins of duplicates)
      expect(() => validateRules(a, b, rules('identity', { pins }))).toThrow(/Duplicate destination/);
  });
  it('rejects stale pins, malformed mode or roles, inherited, accessor or non-data rules', () => {
    const base = rules('identity');
    const polluted = Object.assign(Object.create({ A: ['X'] }), { B: ['Y'] });
    const accessor = Object.defineProperty({}, 'A', {
      enumerable: true,
      get() {
        throw Error('read getter');
      },
    });
    for (const value of [
      null,
      {},
      { ...base, unknown: 1 },
      { ...base, mode: 'loose' },
      { ...base, roles: { center: undefined } },
      { ...base, roles: { wrong: 'rim' } },
      { ...base, roles: { rim: 'missing' } },
      { ...base, pins: { missing: [] } },
      { ...base, pins: { A: ['gone'] } },
      { ...base, pins: { A: new Array(1) } },
      { ...base, pins: { A: 'X' } },
      { ...base, pins: { A: [2] } },
      { ...base, pins: { [Symbol('other')]: [] } },
      { ...base, pins: JSON.parse('{"__proto__":["X"]}') },
      { ...base, pins: polluted },
      { ...base, roles: Object.create({ truss: 'wings' }) },
      Object.create(base),
    ])
      expect(() => validateRules(a, b, value)).toThrow();
    expect(() => validateRules(a, b, { ...base, pins: accessor })).toThrow(/unsafe/);
  });
  it('rejects unsafe, duplicate or malformed fixture definitions on both sides', () => {
    for (const xs of [
      [head('__proto__')],
      [head('constructor')],
      [head('prototype')],
      [a[0], a[0]],
      [head('ok', NaN)],
      [Object.create(head('inherited'))],
      new Array(2),
    ]) {
      expect(() => mapRig(xs, b, rules('identity'))).toThrow();
      expect(() => mapRig(a, xs, rules('identity'))).toThrow();
    }
  });
});
