import { describe, expect, it } from 'vitest';
import { exportMax, maxPatchSize, readMax, scanMax } from './maxExchange';
import { Envelope, preset, presets, route, type Lane } from './routes';

const rows = [
  route('note', 'gain', { shape: 'gate', zone: 'truss', number: 48, channel: 16 }),
  route('cc', 'hue', { shape: 'pulse', channel: 2, number: 0 }),
  route('osc', 'gain', { on: false }),
  route('x', 'hue', { low: 150, high: -150, curve: 'fast' }),
  route('kick', 'hue', { curve: 'slow' }),
  route('bass', 'gain', { curve: 'soft' }),
  route('melody', 'gain'),
  route('down', 'hue'),
];
function example(lanes: Lane[] = rows) {
  const obj = JSON.parse(exportMax('stage', lanes));
  const boxes = obj.patcher.boxes.map((b: { box: any }) => b.box);
  const lookup = (name: string) => boxes.find((b: { varname: string }) => b.varname === name);
  return { obj, boxes, lookup, print: () => JSON.stringify(obj) };
}

describe('Max route exchange', () => {
  it('roundtrips both surfaces and all presets through stock objects with no network, MIDI or audio ports', () => {
    for (const surface of ['wall', 'stage'] as const) {
      presets.forEach((_, i) => {
        const lanes = preset(i, surface);
        const data = exportMax(surface, lanes);
        expect(readMax(data, surface)).toEqual(lanes);
        expect(scanMax(data).surface).toBe(surface);
        expect(data).not.toMatch(
          /\b(?:notein|noteout|ctlin|ctlout|dac~|js|node\.script|udpsend|udpreceive)\b/,
        );
      });
    }
    const patch = exportMax('stage', rows);
    expect(readMax(patch, 'stage')).toEqual(rows);
    expect(() => readMax(patch, 'wall')).toThrow(/Stage/);
  });
  it('validates every connection endpoint and keeps controls inside the presentation bounds', () => {
    const { obj, boxes, lookup } = example();
    const { lines, rect } = obj.patcher;
    const lookupId = (id: string) => boxes.find((b: { id: string }) => b.id === id);
    for (const {
      patchline: {
        source: [a, x],
        destination: [b, y],
      },
    } of lines) {
      expect(x).toBeLessThan(lookupId(a).numoutlets);
      expect(y).toBeLessThan(lookupId(b).numinlets);
    }
    for (const b of boxes)
      if (b.presentation) {
        const [x, y, w, h] = b.presentation_rect;
        expect(x + w).toBeLessThanOrEqual(rect[2]);
        expect(y + h).toBeLessThanOrEqual(rect[3]);
      }
    const wire = (a: string, b: string, x = 0, y = 0) =>
      expect(lines).toContainEqual({
        patchline: { source: [lookup(a).id, x], destination: [lookup(b).id, y] },
      });
    wire('oa_keys', 'oa_notes', 1, 1);
    wire('oa_keys', 'oa_notes');
    wire('oa_notes', 'oa_1_pitch');
    wire('oa_1_pitch', 'oa_1_percent');
    wire('oa_2_times', 'oa_2_rest', 3, 1);
    wire('oa_2_rest', 'oa_2_once', 0, 1);
    wire('oa_2_times', 'oa_2_hold', 2, 1);
    wire('oa_2_ramp', 'oa_2_direction', 0, 1);
  });
  it('reads edits from scale, routing, timing, pack, note filter and curve objects, after ID changes', () => {
    const { obj, lookup, boxes, print } = example();
    lookup('oa_1_route').text = 'Route note hue floor gate 0 4 pitch';
    lookup('oa_1_pitch').text = 'route 51';
    lookup('oa_1_timing').text = 'loadmess 80 20 90 320';
    lookup('oa_1_output').text = 'scale 0. 1. -90. 120.';
    lookup('oa_2_calibration').text = 'scale 10. 80. 0. 1.';
    lookup('oa_2_attack').text = 'pack 0. 90';
    lookup('oa_2_release').text = 'pack 0. 275';
    lookup('oa_3_curve').text = 'expr sqrt($f1)';
    for (const b of boxes) b.id = 'new-' + b.id;
    obj.patcher.boxes.reverse();
    for (const { patchline: l } of obj.patcher.lines.reverse()) {
      l.source[0] = 'new-' + l.source[0];
      l.destination[0] = 'new-' + l.destination[0];
    }
    const result = readMax(print(), 'stage');
    expect(result[0]).toEqual({
      ...rows[0],
      target: 'hue',
      zone: 'floor',
      on: false,
      channel: 4,
      number: 51,
      threshold: 80,
      reset: 20,
      hold: 90,
      cooldown: 320,
      low: -90,
      high: 120,
    });
    expect(result[1]).toEqual({ ...rows[1], inLow: 10, inHigh: 80, attack: 90, release: 275 });
    expect(result[2]).toEqual({ ...rows[2], curve: 'fast' });
  });
  it('checks all MIDI CC values against the Studio follow curve', () => {
    const lane = route('cc', 'hue', { curve: 'soft', inLow: 20, inHigh: 85, low: 140, high: -85 });
    const { lookup } = example([lane]);
    const scale = (field: string, value: number) => {
      const [a, b, c, d] = lookup('oa_1_' + field)
        .text.split(' ')
        .slice(1)
        .map(Number);
      return c + ((value - a) / (b - a)) * (d - c);
    };
    expect(lookup('oa_1_curve').text).toBe('expr $f1 * $f1 * (3. - 2. * $f1)');
    for (let i = 0; i < 128; i++) {
      const x = Math.max(0, Math.min(1, scale('calibration', scale('percent', i))));
      const v = scale('output', x * x * (3 - 2 * x));
      expect(new Envelope().step(lane, 20, i / 127).value).toBeCloseTo(v, 9);
    }
  });
  it('declines graph edits, invalid ranges, unreachable objects and arbitrary scripts', () => {
    for (const change of [
      ({ obj }: ReturnType<typeof example>) => obj.patcher.lines.pop(),
      ({ obj }: ReturnType<typeof example>) => (obj.patcher.lines[0].patchline.disabled = 1),
      ({ lookup }: ReturnType<typeof example>) =>
        (lookup('oa_1_route').text = 'Route note blackout truss gate 1 16 pitch'),
      ({ lookup }: ReturnType<typeof example>) => (lookup('oa_1_calibration').text = 'scale 90. 30. 0. 1.'),
      ({ lookup }: ReturnType<typeof example>) => (lookup('oa_1_pitch').text = 'route 144'),
      ({ lookup }: ReturnType<typeof example>) => (lookup('oa_1_input').size = 200),
      ({ lookup }: ReturnType<typeof example>) => (lookup('oa_1_attack').text = 'node.script example.js'),
      ({ lookup }: ReturnType<typeof example>) => (lookup('oa_1_release').varname = 'oa_1_attack'),
      ({ obj }: ReturnType<typeof example>) =>
        obj.patcher.boxes.push({ box: { id: 'extra', maxclass: 'newobj', text: 'js example.js' } }),
    ]) {
      const patch = example();
      change(patch);
      expect(scanMax(patch.print()).surface).toBeUndefined();
      expect(() => readMax(patch.print(), 'stage')).toThrow();
    }
  });
  it('inventories foreign objects and nested patchers as data, preserving decimal points inside strings', () => {
    const data = {
      patcher: {
        boxes: [
          {
            box: {
              id: 'a',
              maxclass: 'newobj',
              text: 'p notes',
              patcher: {
                boxes: [
                  'notein',
                  'udpsend 127.0.0.1 9000',
                  'ctlin',
                  'dac~',
                  'jit.matrix',
                  'node.script a.js',
                ].map((text, id) => ({ box: { text, id: 'obj-' + id, maxclass: 'newobj' } })),
                lines: [{ patchline: { source: ['', 1], destination: ['obj-1', 0] } }],
              },
            },
          },
        ],
        lines: [],
        rect: [32, 54, 300, 500],
      },
    };
    const result = scanMax(JSON.stringify(data).replace('[32,54', '[32.,54.'));
    expect(result.surface).toBeUndefined();
    expect(result.info).toContain('7 objects · 1 cord · 1 embedded patcher');
    expect(result.tracks).toContainEqual({ name: 'MIDI inputs', count: 2 });
    expect(result.warnings.join(' ')).toContain('endpoint');
    const text = exportMax('stage', [route()]).replace('"fileversion": 1,', '"fileversion": 1.,');
    expect(readMax(text, 'stage')).toEqual([route()]);
    expect(() => scanMax(' '.repeat(maxPatchSize + 1))).toThrow(/5 MiB/);
    expect(() => scanMax('{"patcher":{"boxes":[],"lines":[1]}}')).toThrow(/cord/);
    expect(() => scanMax('{"patcher":{"boxes":[],"lines":[' + '{},'.repeat(24000) + '{}]}}')).toThrow(
      /budget/,
    );
  });
});
