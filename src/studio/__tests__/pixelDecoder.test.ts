import { describe, expect, it } from 'vitest';
import { paintConsole } from '../consoleInput';
import { equipment } from '../equipment';
import { exportCsv, exportMvr, importCsv, importMvr } from '../exchange';
import { serializeNative } from '../fixtureStorage';
import { validateShow } from '../model';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality, validatePersonality } from '../personalities';
import { pixelDecoder } from '../pixelDecoder';
import { pixelInput } from '../pixelLook';
import { createShow, fixture } from '../presets';
import { cellAttribute, trackingIssue } from '../tracking';

function segment(cells: 8 | 64, id: string) {
  const surface = cells === 64 ? fixture('matrix', 'center') : fixture('strip', 'ambient');
  return applyPersonality({ ...surface, id }, pixelDecoder(cells), true);
}

describe('ENTTEC Pixelator Mini RGB port segments', () => {
  it.each([8, 64] as const)('maps exactly %i independent RGB cells in cable order', (n) => {
    const f = segment(n, 'surface');
    const p = f.personality!;
    validatePersonality(p);
    expect(p.manufacturer).toBe('ENTTEC');
    expect(p.name).toContain('port segment');
    expect(p.channels).toHaveLength(n * 3);
    for (let i = 1; i <= n; i++) {
      expect(p.channels.slice((i - 1) * 3, i * 3)).toMatchObject([
        { role: 'red', cell: i }, { role: 'green', cell: i }, { role: 'blue', cell: i },
      ]);
    }
    expect(f.ledCount).toBe(n);
    expect(pixelInput(f)).toBe(n === 64 ? 'matrix-center' : 'strip-ambient');
    const { controls } = equipment(f);
    expect(Object.keys(controls).filter(k => controls[k as keyof typeof controls]).sort())
      .toEqual(['color', 'pixels']);
    expect(trackingIssue(f, cellAttribute(n, 'level'), 0.25)).toBeUndefined();
    expect(trackingIssue(f, cellAttribute(n, 'color'), '#ff88ff')).toBeUndefined();
    expect(trackingIssue(f, cellAttribute(n + 1, 'color'))).toBeTruthy();
    const lastStart = 513 - n * 3;
    expect(buildPatch([{ ...f, dmxChannel: lastStart }]).valid).toBe(true);
    expect(buildPatch([{ ...f, dmxChannel: lastStart + 1 }]).valid).toBe(false);
    expect(autoPatch([f], 22, lastStart + 1)[0]).toMatchObject({ dmxUniverse: 23, dmxChannel: 1 });
    p.channels[0].role = 'green';
    expect(() => validatePersonality(p)).toThrow();
    expect(pixelDecoder(n).channels[0].role).toBe('red');
  });

  it('retains geometry, cells and exact channel maps through project, CSV and MVR saves', () => {
    const s = createShow('blank');
    s.fixtures = autoPatch([segment(64, 'tile'), segment(8, 'apron')], 3, 7);
    const native = validateShow(JSON.parse(serializeNative(s)));
    const csv = importCsv(exportCsv(s.fixtures));
    const mvr = importMvr(exportMvr(s.fixtures, s.venue), s.venue);
    for (const copy of [native.fixtures, csv, mvr.fixtures]) {
      expect(buildPatch(copy)).toMatchObject({ valid: true, channels: 216, pixels: 72 });
      expect(copy).toHaveLength(2);
      for (const { kind, ledCount, personality, profile, dmxUniverse, dmxChannel } of s.fixtures)
        expect(copy.find(f => f.kind === kind)).toMatchObject({
          ledCount, personality, profile, dmxUniverse, dmxChannel,
        });
    }
  });

  it('round-trips each byte on 128 wall and 32 apron spans, including padding and blackout', () => {
    const s = createShow('blank');
    // Keep each 128-pixel cable run on its own universe, including the
    // apron break. Auto-patch alone would pack strips into wall padding.
    const base = 21;
    s.fixtures = [
      ...autoPatch(Array.from({ length: 128 }, (_, i) => segment(64, 'wall-' + i)), base),
      ...Array.from({ length: 2 }, (_, run) =>
        autoPatch(Array.from({ length: 16 }, (_, i) => segment(8, 'apron-' + (run * 16 + i))), base + 64 + run)
      ).flat(),
    ];
    s.master = s.levels.center = s.levels.ambient = 1;
    const patch = buildPatch(s.fixtures);
    expect(patch).toMatchObject({
      valid: true, pixels: 8448, channels: 25344, requiresReview: true, headCount: 0,
    });
    expect(patch.rows.every(row => row.spans.length === 1 && row.endChannel <= 512)).toBe(true);
    expect(patch.universes).toHaveLength(66);
    for (const [i, f] of s.fixtures.entries()) {
      const count = i < 128 ? 2 : 16;
      const index = i < 128 ? i : i - 128;
      expect(f.dmxUniverse).toBe(base + (i < 128 ? 0 : 64) + Math.floor(index / count));
      expect(f.dmxChannel).toBe(1 + (index % count) * 3 * f.ledCount);
    }
    const colors = new Map(s.fixtures.map(({ id, ledCount }, i) =>
      [id, Uint8Array.from({ length: 3 * ledCount }, (_, j) => (i * 31 + j * 71) % 256)] as const));
    const stream = encodeDmx(patch, colors);
    const blackout = encodeDmx(patch, colors, true);
    const records = new Map<number, { slots: Uint8Array; expires: number }>();
    const expected = new Map(patch.universes.map(u => [u, new Uint8Array(512)]));
    for (const f of s.fixtures) expected.get(f.dmxUniverse)!.set(colors.get(f.id)!, f.dmxChannel - 1);
    // Read the frame header and each universe independently of the patch spans.
    const wire = new DataView(stream.buffer, stream.byteOffset, stream.length);
    expect(wire.getUint16(4)).toBe(expected.size);
    for (let i = 0; i < expected.size; i++) {
      const start = 8 + i * 514;
      const universe = wire.getUint16(start);
      const slots = stream.subarray(start + 2, start + 514);
      expect(slots).toEqual(expected.get(universe));
      expect(blackout.subarray(start + 2, start + 514).every(n => n === 0)).toBe(true);
      records.set(universe, { slots, expires: 100 });
    }
    const frame = paintConsole({ rgb: new Map(), aim: new Map() }, {
      protocol: 'sACN', start: 1, records,
    }, 0, patch, s);
    for (const [id, rgb] of colors) expect(frame.rgb.get(id)).toEqual(rgb);
  });
});
