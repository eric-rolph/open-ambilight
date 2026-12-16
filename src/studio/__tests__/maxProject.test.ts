import { describe, it, expect } from 'vitest';
import { maxControls, maxInventory, writeMaxConstant, writeMaxLayout } from '../maxProject';

const bytes = (text: string) => new TextEncoder().encode(text);
const encode = (data: unknown) => bytes(JSON.stringify(data));
const text = (data: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(data);
function node(id: string, maxclass: string, extra: Record<string, unknown> = {}) {
  return {
    box: {
      id,
      maxclass,
      numinlets: 2,
      numoutlets: 1,
      patching_rect: [12, -5.5, 35, 21],
      presentation_rect: [42, 55, 18, 67],
      ...extra,
    },
  };
}
function patch() {
  return {
    patcher: {
      fileversion: 1,
      dependency_cache: [{ bootpath: 'D:/private/asset' }],
      boxes: [
        node('obj-1', 'message', { text: '27' }),
        node('obj-2', 'newobj', {
          text: 'p private',
          patching_rect: [27, 40, 80, 20],
          patcher: {
            boxes: [
              node('obj-1', 'message', { text: '2.5' }),
              node('obj-2', 'newobj', { text: 'js private.js' }),
            ],
            lines: [{ patchline: { source: ['obj-1', 0], destination: ['obj-2', 0] } }],
          },
        }),
      ],
      lines: [
        {
          patchline: {
            source: ['obj-1', 0],
            destination: ['obj-2', 1],
            order: 2,
            disabled: 0,
            midpoints: [20, 15.25, 30, 15.25],
          },
        },
      ],
    },
    unknown: { plugin: 'private-code()', serial: 'opaque' },
  };
}
const file = () => encode(patch());
describe('Max patcher exchange', () => {
  it('resolves repeated subpatch IDs locally and omits opaque contents from labels and rows', () => {
    const { canEdit, rows, guards, notes } = maxInventory(file());
    expect(canEdit).toBe(true);
    expect(rows.map(([key]) => key)).toEqual([
      'Box obj-1',
      'Box obj-2',
      'Box obj-2/obj-1',
      'Box obj-2/obj-2',
    ]);
    expect(notes[0]).toContain('4 boxes · 2 patch cords · 2 patchers · 2 saved scalars');
    const keys = guards.map(([k]) => k);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => k.startsWith('Settings / '))).toBe(true);
    expect(JSON.stringify([rows, keys, notes])).not.toMatch(/private|asset|plugin|serial/);
    expect(maxControls(file())).toEqual([
      { id: 'obj-1', key: 'message', type: 'integer', value: 27 },
      { id: 'obj-2/obj-1', key: 'message', type: 'float', value: 2.5 },
    ]);
  });
  it('applies a top-level translation to cords and boxes, preserving nested and presentation coordinates', () => {
    const before = patch(),
      original = encode(before),
      shifted = writeMaxLayout(original);
    const expected = patch();
    const p = expected.patcher;
    p.boxes[0].box.patching_rect = [64, 64, 35, 21];
    p.boxes[1].box.patching_rect = [79, 109.5, 80, 20];
    p.lines[0].patchline.midpoints = [72, 84.75, 82, 84.75];
    expect(shifted).toEqual(encode(expected));
    expect(writeMaxLayout(shifted)).toEqual(shifted);
    expect(original).toEqual(encode(before));
  });
  it('replaces just the selected literal, including BOM, exact integers, CRLF and legacy decimals', () => {
    const raw =
      '\ufeff' +
      JSON.stringify(patch(), null, 2)
        .replaceAll('\n', '\r\n')
        .replace('"opaque"', '900719925474099300001')
        .replace('12,', '12.,');
    const changed = writeMaxConstant(bytes(raw), 'obj-2/obj-1', 'message', 3);
    expect(text(changed)).toBe(raw.replace('"2.5"', '"3.0"'));
    expect(maxControls(changed)[1].value).toBe(3);
    expect(maxInventory(bytes(raw)).guards).not.toEqual(
      maxInventory(bytes(raw.replace('300001', '300002'))).guards,
    );
    expect(writeMaxConstant(bytes(raw), 'obj-1', 'message', 27)).toEqual(bytes(raw));
  });
  it.each([
    'private.js',
    'private-code()',
    'D:/private/asset',
    '"order":2',
    '"disabled":0',
    '"presentation_rect":[42',
  ])('detects opaque or structural changes to %s', (fragment) => {
    const original = text(file());
    const revised = original.replace(
      fragment,
      /\d$/.test(fragment) ? fragment.slice(0, -1) + '5' : fragment + '-changed',
    );
    expect(maxInventory(bytes(revised)).guards).not.toEqual(maxInventory(file()).guards);
  });
  it('tracks rewires plus stacking order, but ignores dictionary key order and formatting', () => {
    const original = patch();
    const { guards } = maxInventory(file());
    const reordered = { unknown: original.unknown, patcher: original.patcher };
    expect(maxInventory(bytes(JSON.stringify(reordered, null, 2))).guards).toEqual(guards);
    original.patcher.lines[0].patchline.destination = ['obj-2', 0];
    const rewired = maxInventory(encode(original));
    expect(rewired.guards).not.toEqual(guards);
    original.patcher.boxes.reverse();
    expect(maxInventory(encode(original)).guards).not.toEqual(rewired.guards);
  });
  it('offers only explicit number and flonum initialization with enabled parameter mode and valid bounds', () => {
    const attrs = {
      parameter_initial_enable: 1,
      parameter_initial: [5],
      parameter_mmin: 1,
      parameter_mmax: 8,
    };
    const group = {
      parameter_enable: 1,
      minimum: 2,
      maximum: 7,
      saved_attribute_attributes: { valueof: attrs },
    };
    const data = encode({
      patcher: {
        boxes: [
          node('a', 'number', group),
          node('b', 'flonum', group),
          node('c', 'flonum', { value: 5 }),
          node('d', 'number', { ...group, parameter_enable: 0 }),
          node('e', 'number', {
            ...group,
            saved_attribute_attributes: { valueof: { ...attrs, parameter_initial_enable: 0 } },
          }),
        ],
        lines: [],
      },
    });
    expect(maxControls(data).map(({ key }) => key)).toEqual(['number initial', 'flonum initial']);
    const revision = writeMaxConstant(data, 'b', 'flonum initial', 4.25);
    expect(maxControls(revision).map(({ value }) => value)).toEqual([5, 4.25]);
    for (const n of [1, 4.25, 8, Infinity, NaN])
      expect(() => writeMaxConstant(data, 'a', 'number initial', n)).toThrow();
  });
  it('never treats code, lists, dynamic messages or a connected literal as a constant', () => {
    const boxes = ['1, 2', 'set 3', 'open $1', '; dsp 1', 'js x.js', '1 2', '27', '1e9'].map((text, i) =>
      node('b' + i, 'message', { text }),
    );
    const data = encode({
      patcher: { boxes, lines: [{ patchline: { source: ['b1', 0], destination: ['b6', 1] } }] },
    });
    expect(maxControls(data)).toEqual([]);
    expect(() => writeMaxConstant(data, 'b6', 'message', 25)).toThrow();
    for (const bad of [Infinity, NaN, 2.5, 2147483648, -2147483649])
      expect(() => writeMaxConstant(file(), 'obj-1', 'message', bad)).toThrow();
  });
  it('retains damaged cord endpoints for review while blocking edits', () => {
    for (const endpoint of [
      ['absent', 0],
      ['', 0],
      ['obj-1', 1],
    ]) {
      const d = patch();
      d.patcher.lines[0].patchline.source = endpoint;
      const data = encode(d);
      expect(maxInventory(data).canEdit).toBe(false);
      expect(maxInventory(data).notes[0]).toContain('1 unresolved');
      expect(maxControls(data)).toEqual([]);
      expect(() => writeMaxLayout(data)).toThrow();
      expect(() => writeMaxConstant(data, 'obj-1', 'message', 18)).toThrow();
    }
  });
  it('rejects invalid geometry, repeated box IDs, duplicate properties and excess nesting', () => {
    const raw = text(file());
    for (const broken of [
      raw.replace('"obj-2"', '"obj-1"'),
      raw.replace('"fileversion":1', '"fileversion":1,"filevers\\u0069on":1'),
      raw.replace('[20,15.25,30,15.25]', '[20]'),
      raw.replace('[12,-5.5,35,21]', '[0,0,-4,10]'),
      raw.replace('"fileversion":1', '"fileversion":2'),
      raw + ' 2',
      raw.slice(0, -1) + ',}',
      '{"patcher":{"boxes":[],"lines":[]}}',
      '['.repeat(101) + '0' + ']'.repeat(101),
    ])
      expect(() => maxInventory(bytes(broken))).toThrow();
    expect(() => maxInventory(new Uint8Array([255, 254]))).toThrow();
    expect(() => maxInventory(new Uint8Array(16 * 1024 * 1024 + 1))).toThrow();
  });
});
