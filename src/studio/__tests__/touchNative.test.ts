import { describe, it, expect } from 'vitest';
import { productionNightfall } from '../nightfallRig';
import { exportTable, inspectTable } from '../touchTable';
import { touchBridge } from '../touchNative';

const decode = (s: Uint8Array) => new TextDecoder().decode(s);
const bytes = (s: string) => new TextEncoder().encode(s);
const rig = productionNightfall(false, 'redrocks');
const exported = exportTable(rig);
const head = 'cue_id\tcue\tcue_name\tstart_s';
function payload(script: string) {
  return Uint8Array.from(
    atob([...script.matchAll(/^    b'([a-zA-Z0-9+/=]+)'$/gm)].map((x) => x[1]).join('')),
    (c) => c.charCodeAt(0),
  );
}
describe('TouchDesigner cue bridge', () => {
  it('carries the entire 32-cue Nightfall TSV byte for byte', () => {
    const bridge = touchBridge(exported);
    expect(payload(bridge)).toEqual(exported);
    expect(bridge).toContain('def create_table():');
    expect(bridge).toContain('def export_table():');
    expect(bridge).not.toMatch(/\b(?:eval|exec|compile|__import__)\s*\(/);
  });
  it('keeps copied TSV columns, BOM, reversed rows and strings resembling Python inert', () => {
    const opaque = "'''); __import__('builtins').print('雪') #";
    const raw = decode(exported).slice(0, -1).split('\n').slice(1).reverse();
    const original = bytes(
      '\ufeff' +
        head +
        '\tartist\r\n' +
        raw.map((r) => [...r.split('\t').slice(0, 4), opaque].join('\t')).join('\r\n'),
    );
    const copy = inspectTable(rig, original).copy!();
    const script = touchBridge(copy);
    expect(script).not.toContain(opaque);
    expect(script).not.toContain('雪');
    expect(payload(script)).toEqual(original);
    expect(inspectTable(rig, payload(script)).compare!().changed).toBe(0);
  });
  it.each([
    '',
    head,
    head + '\nabc\t1\tx',
    head + '\nabc\t1\tx\t0\nabc\t2\ty\t3',
    head + '\nabc\t2\tx\t0',
    head + '\nabc\t1\tx\u0000\t0',
    head + '\tstart_s\nabc\t1\tx\t0\t0',
    head + '\nabc\t1\tx\t0\ty',
  ])('rejects malformed table %j', (raw) => {
    expect(() => touchBridge(bytes(raw))).toThrow();
  });
  it('limits table size and rejects invalid UTF-8', () => {
    expect(() => touchBridge(new Uint8Array([255, 254]))).toThrow();
    expect(() => touchBridge(new Uint8Array(4 * 1024 * 1024 + 1))).toThrow();
  });
});
