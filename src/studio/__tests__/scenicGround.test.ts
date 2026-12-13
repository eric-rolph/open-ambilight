import { describe, it, expect } from 'vitest';
import { createPiece, transform } from '../scenic';
import { importGroundPlan, type GroundOptions } from '../scenicGround';
import { exportDXF, importCAD, maxCadBytes } from '../scenicCad';
import { createShow } from '../presets';
import { directSet } from '../setDirection';
import { buildPlan } from '../showPlan';

const venue = { width: 20, height: 10, depth: 12 };
const bytes = (s: string) => new TextEncoder().encode(s).buffer;
const dxf = (entities: string) => bytes('0\nSECTION\n2\nENTITIES\n' + entities + '0\nENDSEC\n0\nEOF\n');
const read = (entities: string, o: GroundOptions = {}) =>
  importGroundPlan('Plan.DXF', dxf(entities), venue, o);
const line = (layer = 'Walls', x = 3, z = 4) => `0\nLINE\n8\n${layer}\n10\n0\n20\n0\n11\n${x}\n21\n${z}\n`;
const poly = (flags = 1) =>
  `0\nLWPOLYLINE\n8\nSET\n90\n4\n70\n${flags}\n10\n0\n20\n0\n10\n4\n20\n0\n10\n4\n20\n3\n10\n0\n20\n3\n`;
const keep = { keepPosition: true };
describe('DXF ground plan to editable scenery', () => {
  it('reads supported header units, reports fallback metres and honors an explicit source scale', () => {
    const header = (n: number) =>
      bytes(
        `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n${n}\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${line()}0\nENDSEC\n0\nEOF`,
      );
    expect(importGroundPlan('drawing.dxf', header(4), venue).pieces[0].width).toBeCloseTo(0.005, 6);
    expect(importGroundPlan('drawing.dxf', header(1), venue).sourceUnits).toBe('DXF inches');
    expect(importGroundPlan('drawing.dxf', header(0), venue).sourceUnits).toBe('Assumed metres');
    expect(() => importGroundPlan('drawing.dxf', header(21), venue)).toThrow(/insertion units/);
    expect(importGroundPlan('drawing.dxf', header(21), venue, { unit: 0.01 }).pieces[0].width).toBeCloseTo(
      0.05,
    );
  });
  it('bounds a long polyline without blocking a different requested layer', () => {
    const data = poly() + '10\n0\n20\n0\n'.repeat(350) + line('Doors');
    expect(() => read(data)).toThrow(/256 segments/);
    expect(read(data, { layer: 'Doors' }).pieces).toHaveLength(1);
  });
  it('keeps WCS endpoints on the panel centerline through yaw and unit conversion', () => {
    const { pieces, outside } = read(line('Rail', 3000, 4000) + '30\n500\n31\n500\n', {
      ...keep,
      height: 1,
      thickness: 0.08,
      unit: 0.001,
    });
    expect(outside).toBe(true);
    expect(pieces).toHaveLength(1);
    const p = pieces[0];
    expect(p).toMatchObject({
      name: 'Rail · 1',
      kind: 'panel',
      x: 1.5,
      y: 1,
      z: 2,
      width: 5,
      depth: 0.08,
      height: 1,
    });
    const corner = transform(p, [p.x, p.y, p.z]);
    const a = corner(-2.5, 0, 0),
      b = corner(2.5, 0, 0);
    expect(a[0]).toBeCloseTo(0);
    expect(a[2]).toBeCloseTo(0);
    expect(b[0]).toBeCloseTo(3);
    expect(b[2]).toBeCloseTo(4);
  });
  it.each([1, 0.001, 0.01, 0.3048, 0.0254])(
    'uses source scale %f without changing the chosen height',
    (unit) => {
      const p = read(line(), { unit, height: 2 }).pieces[0];
      expect(p.height).toBe(2);
      expect(p.width).toBeCloseTo(5 * unit);
      expect(p.x).toBeCloseTo(10);
      expect(p.z).toBeCloseTo(6);
    },
  );
  it('centers an entire closed polyline, keeps its vertices together, counts flags and ignores duplicate closure', () => {
    const { pieces, skipped, outside } = read(poly(129));
    expect(skipped).toBe(0);
    expect(outside).toBe(false);
    expect(pieces.map((p) => [p.name, p.x, p.z, p.width])).toEqual([
      ['SET · 1', 10, 4.5, 4],
      ['SET · 2', 12, 6, 3],
      ['SET · 3', 10, 7.5, 4],
      ['SET · 4', 8, 6, 3],
    ]);
    expect(read(poly(128)).pieces).toHaveLength(3);
    expect(read(poly().replace('90\n4', '90\n5') + '10\n0\n20\n0\n').pieces).toHaveLength(4);
    expect(read(poly() + '38\n2\n', { ...keep, height: 3 }).pieces[0].y).toBe(3.5);
  });
  it('filters layers case insensitively and assigns unique, assistant-addressable names', () => {
    const old = read(line('SET')).pieces;
    const result = read(line('Other') + poly(), { layer: 'set', existing: old });
    expect(result.skipped).toBe(1);
    expect(old).toHaveLength(1);
    expect(result.pieces[0].name).toBe('SET · 2');
    const source = { ...createShow(), venue, set: [...old, ...result.pieces] };
    const commands = directSet(source, -1, 'Move "SET · 2" up 30 cm');
    const draft = buildPlan(source, { cue: 0, layer: 0, fixture: 0 }, commands.join('\n'));
    expect(draft.show.set![1].y).toBeCloseTo(source.set[1].y + 0.3);
    expect(draft.show.set![0]).toEqual(old[0]);
    const mesh = importCAD('Set.dxf', bytes(exportDXF(draft.show)), venue);
    expect(mesh.kind).toBe('mesh');
  });
  it('skips a whole curved polyline, nonplanar lines, blocks, hidden entities and nonstandard extrusions', () => {
    const ignored =
      poly() +
      '42\n0.2\n' +
      line() +
      '31\n2\n' +
      line() +
      '67\n1\n' +
      line() +
      '60\n1\n' +
      line() +
      '230\n-1\n0\nARC\n0\nINSERT\n';
    const result = read(ignored + line('Visible'));
    expect(result.pieces.map((p) => p.name)).toEqual(['Visible · 1']);
    expect(result.skipped).toBe(7);
    expect(result.reasons).toContain('curved polylines');
    expect(result.reasons).toContain('blocks');
    expect(() => read(ignored)).toThrow(/No straight/);
  });
  it('ignores block definitions and unrelated sections', () => {
    const text =
      '0\nSECTION\n2\nBLOCKS\n' +
      line('Inside') +
      '0\nENDSEC\n0\nSECTION\n2\nENTITIES\n' +
      line('Outside') +
      '0\nENDSEC\n0\nEOF';
    const plan = importGroundPlan('a.dxf', bytes(text.replaceAll('\n', '\r\n')), venue);
    expect(plan.pieces.map((p) => p.name)).toEqual(['Outside · 1']);
  });
  it('enforces individual and aggregate dimensions, count, triangle and file budgets atomically', () => {
    expect(() => read(line(), { height: 0 })).toThrow(/height/);
    expect(() => read(line(), { thickness: NaN })).toThrow(/thickness/);
    expect(() => read(line(), { unit: 10 })).toThrow(/metres/);
    expect(() => read(line('Arena', 1200))).toThrow(/segment exceeds/);
    expect(() => read(line() + line('Far', 2005, 4).replace('10\n0', '10\n2000'))).toThrow(/spans/);
    const existing = read(line().repeat(256)).pieces;
    expect(() => read(line(), { existing })).toThrow(/256/);
    expect(existing).toHaveLength(256);
    const full = {
      ...createPiece('mesh', venue),
      mesh: { vertices: [0, 0, 0, 0.5, 0.5, 0, 0.5, 0, 0], indices: Array(24000).fill([0, 1, 2]).flat() },
    };
    expect(() => read(line(), { existing: [full] })).toThrow(/24,000/);
    expect(() => importGroundPlan('plan.dxf', new ArrayBuffer(maxCadBytes + 1), venue)).toThrow(/12 MiB/);
  });
  it('rejects malformed pairs, missing or nonfinite coordinates, bad counts and truncated drawings', () => {
    expect(() => read(line() + 'foo\nbar\n')).toThrow(/pairs/);
    expect(() => read(line().replace('21\n4\n', ''))).toThrow(/group 21/);
    expect(() => read(line().replace('21\n4', '21\nNaN'))).toThrow(/coordinates/);
    expect(() => read(poly().replace('90\n4', '90\n3'))).toThrow(/counts/);
    expect(() => importGroundPlan('a.dxf', bytes('0\nSECTION\n2\nENTITIES\n' + line()), venue)).toThrow(
      /Incomplete/,
    );
  });
});
