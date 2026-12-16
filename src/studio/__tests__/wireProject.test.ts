import { expect, it, describe } from 'vitest';
import { wireInventory, wireControls, writeWireLayout, writeWireConstant } from '../wireProject';
import { checkReturn } from '../nativeReturn';
import { createShow } from '../presets';

const b = (s: string) => new TextEncoder().encode(s);
const text = (data: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(data);
function node(x: number) {
  return {
    name: 'D:/private/asset.png',
    class: { id: 'vendor-class', version: 2 },
    bounds: { x, y: -14.25, width: 45, height: 70 },
    clock: 'video',
    constants: {
      amount: { type: 'float', value: 0.125 },
      count: { type: 'integer', value: 2 },
      color: { type: 'float', value: [0.7, 0.8] },
      flag: { type: 'bool', value: true },
      file: { type: 'texture2d', value: 'D:/private/example.mov' },
      'D:/private/name': { type: 'float', value: 7 },
    },
    extra: { script: 'untrusted()', license: 'test-secret' },
  };
}
function project() {
  return {
    formatVersion: { major: 1, minor: 1, patch: 0 },
    patch: {
      meta: { author: 'operator@private.example' },
      nodes: { '1': node(7.5), '4': node(-13.25) },
      connections: [{ from: [1, 'output'], to: [4, 'amount'] }],
      inputOrder: { groups: { '5': { children: [{ node: 4 }] } }, roots: [{ group: 5 }] },
      ui: { camera: { x: 5, y: 6, zoom: 1 } },
    },
    more: { id: 'exact' },
  };
}
const raw = (p: unknown) =>
  '\ufeff' +
  JSON.stringify(p, null, 2).replaceAll('\n', '\r\n').replace('"exact"', '9007199254740993123456789');
const source = raw(project());
const file = b(source);
describe('Resolume Wire JSON projects', () => {
  it('keeps operator, media and code paths out of public comparison rows', () => {
    const { rows, guards, notes } = wireInventory(file);
    expect(rows).toHaveLength(2);
    expect(JSON.stringify([rows, guards.map(([key]) => key), notes])).not.toMatch(
      /private|untrusted|test-secret/,
    );
    expect(guards.every(([k]) => k.startsWith('Settings / '))).toBe(true);
    expect(wireInventory(b(source.replace('test-secret', 'different'))).guards).not.toEqual(guards);
    expect(wireInventory(b(source.replace('3123456789', '3123456788'))).guards).not.toEqual(guards);
    expect(wireInventory(b(source.replace('example.mov', 'other.mov'))).guards).not.toEqual(guards);
    const report = checkReturn(
      createShow(),
      'wire',
      file,
      b(source.replace('example.mov', 'other.mov').replace('test-secret', 'different')),
    );
    expect(report.issues).toEqual(['Settings / Node 1 · changed']);
    expect(JSON.stringify(report)).not.toMatch(/example.mov|private|untrusted|test-secret|other.mov/);
  });
  it('lists only unconnected scalar numeric inputs and respects their type', () => {
    expect(wireControls(file)).toEqual([
      { id: '1', key: 'amount', type: 'float', value: 0.125 },
      { id: '1', key: 'count', type: 'integer', value: 2 },
      { id: '4', key: 'count', type: 'integer', value: 2 },
    ]);
    expect(() => writeWireConstant(file, '4', 'amount', 3)).toThrow(/unconnected/);
    expect(() => writeWireConstant(file, '1', 'color', 3)).toThrow();
    expect(() => writeWireConstant(file, '4', 'count', 3.5)).toThrow();
    expect(() => writeWireConstant(file, '1', 'amount', Infinity)).toThrow();
    expect(() => writeWireConstant(file, '1', 'amount', Number.MAX_VALUE)).toThrow();
    expect(() => writeWireConstant(file, '1', 'amount', Number.MIN_VALUE)).toThrow();
    expect(() => writeWireConstant(file, '5', 'amount', 2)).toThrow();
  });
  it('changes one decimal token while preserving BOM, mixed formatting, trailing zeros and unknown data', () => {
    const before = source.replaceAll('0.125', '1.250000e-1');
    const out = writeWireConstant(b(before), '1', 'amount', -0.75);
    expect(text(out)).toEqual(before.replace('1.250000e-1', '-0.75'));
    expect(text(writeWireConstant(b(before), '1', 'amount', 0.125))).toEqual(before);
    expect(wireControls(out)[0].value).toEqual(-0.75);
    expect(wireInventory(out).rows).toEqual(wireInventory(file).rows);
  });
  it('preserves relative layout, camera, wires and high-precision identifiers through two writes', () => {
    const moved = writeWireLayout(file);
    expect(text(moved)).toEqual(
      source.replace('7.5', '84.75').replace('-13.25', '64').replaceAll('-14.25', '64'),
    );
    expect(writeWireLayout(moved)).toEqual(moved);
    expect(wireInventory(moved).guards).toEqual(wireInventory(file).guards);
  });
  it('accepts multiple sources for a single input but keeps order and rejects duplicate edges', () => {
    const data = project();
    data.patch.connections.push({ from: [1, 'alternate'], to: [4, 'amount'] });
    const original = wireInventory(b(raw(data)));
    data.patch.connections.reverse();
    expect(wireInventory(b(raw(data))).guards).not.toEqual(original.guards);
    data.patch.connections.push(data.patch.connections[0]);
    expect(() => wireInventory(b(raw(data)))).toThrow(/Duplicate/);
  });
  it.each([
    source.replace('"major": 1', '"major": 2'),
    source.replace('"x": 7.5', '"x": 1,"\\u0078": 7.5'),
    source.replace('"width": 45', '"width": -1'),
    source.replace('"node": 4', '"node": 9'),
    source.replace('"group": 5', '"group": 8'),
    source.replace('"node": 4', '"group": 5'),
    source.replace('"output"', '""'),
    source.replace('"1": {', '"9": {'),
    source.replace('"4": {', '"8": {'),
    source.replace('"x": 7.5', '"x": 1e9999'),
    source.replace('9007199254740993123456789', '['.repeat(68) + '1' + ']'.repeat(68)),
    'bad',
    '{}',
  ])(
    'rejects unsupported versions, duplicate fields, malformed endpoints and invalid group references %#',
    (raw) => {
      expect(() => wireInventory(b(raw))).toThrow();
      expect(() => writeWireLayout(b(raw))).toThrow();
    },
  );
});
