import { describe, expect, it } from 'vitest';
import { fixtureDxf, reviewFixtureDxf } from '../dxfFixtures';
import { productionNightfall } from '../nightfallRig';
import { createShow } from '../presets';

const bytes = (s: string) => new TextEncoder().encode(s).buffer;
const decode = (a: ArrayBuffer) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(a);
const ids = { tag: 'FIXTURE_ID', match: 'id' as const };
const numbers = { tag: 'Fid', match: 'number' as const };
const header =
  '0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n2\nWASH\n70\n2\n0\nENDBLK\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n';
const end = '0\nENDSEC\n0\nEOF\n';
const note = '0\nTEXT\n8\nVenue\n1\n東京 · Scenic notes\n10\n0\n20\n1\n';
function insert(id = '1', layer = 'Lx', point = '10\n1000\n20\n2000\n30\n3500\n') {
  return (
    '0\nINSERT\n5\nA1\n8\n' +
    layer +
    '\n2\nwash\n66\n1\n50\n35\n41\n2\n' +
    point +
    '0\nATTRIB\n8\nNotes\n2\nFID\n1\n' +
    id +
    '\n10\n 1010  \n20\n1990\n11\n1015\n21\n2020\n72\n1\n0\nSEQEND\n'
  );
}
function rig() {
  const show = createShow('arena');
  show.venue = { width: 20, height: 12, depth: 10 };
  show.fixtures[0] = { ...show.fixtures[0], x: 0.3, depth: 0.7, y: 0.25 };
  return show;
}

describe('DXF fixture block revisions', () => {
  it('round trips 400 fixtures by persistent ID after patch sorting and preserves fixtures, patch and metadata', () => {
    const s = productionNightfall(false, 'redrocks');
    const raw = bytes(fixtureDxf(s));
    const fixtures = s.fixtures.slice().reverse();
    fixtures[0] = { ...fixtures[0], x: 0.12345 };
    fixtures[1] = { ...fixtures[1], y: 0.67891 };
    const before = structuredClone(fixtures);
    const reviewed = reviewFixtureDxf(raw, { ...s, fixtures }, ids);
    expect(reviewed.unchanged).toBe(398);
    expect(reviewed.rows).toHaveLength(2);
    expect(reviewed.issues).toEqual([]);
    const updated = reviewed.apply(new Set([fixtures[0].id]));
    expect(updated[0].x).toBeCloseTo(s.fixtures.at(-1)!.x, 9);
    expect(updated[0].personality).toBe(fixtures[0].personality);
    expect(updated[1]).toBe(fixtures[1]);
    const changed = reviewed.revise(new Set([fixtures[1].id]));
    const result = reviewFixtureDxf(changed, { ...s, fixtures: updated }, ids);
    expect(result.unchanged).toBe(400);
    expect(fixtures).toEqual(before);
  });
  it('translates every attached label including alignment, adds missing Z and retains all other source bytes', () => {
    const source = '\ufeff' + (header + note + insert() + end).replaceAll('\n', '\r\n');
    const data = bytes(source),
      show = rig();
    const update = reviewFixtureDxf(data, show, numbers);
    expect(update.rows[0].cad).toEqual([1, 2, 3.5]);
    expect(update.rows[0].studio).toEqual([6, 7, 9]);
    const copy = update.revise(new Set(['1']));
    expect(decode(copy)).toBe(
      source
        .replace('1000\r\n20\r\n2000\r\n30\r\n3500', '6000\r\n20\r\n7000\r\n30\r\n9000')
        .replace(' 1010  ', ' 6010  ')
        .replace('1990', '6990\r\n 30\r\n5500')
        .replace('1015', '6015')
        .replace('2020', '7020\r\n 31\r\n5500'),
    );
    expect(decode(data)).toBe(source);
  });
  it('maps survey coordinates with explicit units and centerline, keeping the source and show heights independent', () => {
    const raw = bytes(header + insert('1', 'Lx', '10\n-20\n20\n60\n30\n99999\n') + end);
    const show = rig();
    const center = {
      ...numbers,
      center: true,
      origin: [-15, 50, 10] as [number, number, number],
      unit: 0.3048,
    };
    expect(reviewFixtureDxf(raw, show, center).issues[0]).toMatch(/Outside/);
    const plan = reviewFixtureDxf(raw, show, { ...center, plan: true });
    const [f] = plan.apply(new Set(['1']));
    expect(f.x).toBeCloseTo(0.5 - (5 * 0.3048) / 20);
    expect(f.depth).toBeCloseTo(0.3048);
    expect(f.y).toBe(show.fixtures[0].y);
    const copy = decode(plan.revise(new Set(['1'])));
    expect(copy).toContain('30\n99999\n');
    expect(copy).not.toContain(' 31\n');
  });
  it('requires explicit units for unknown or unitless drawings', () => {
    const raw = bytes(header.replace('$INSUNITS', '$UNKNOWN') + insert() + end);
    expect(() => reviewFixtureDxf(raw, rig(), numbers)).toThrow(/units/);
    expect(reviewFixtureDxf(raw, rig(), { ...numbers, unit: 0.001 }).rows).toHaveLength(1);
  });
  it('refuses ambiguous matches and isolates an explicitly selected layer, ignoring the legend', () => {
    const drawing = bytes(header + insert() + insert('1', 'East') + insert().replace('5\nA1', '67\n1') + end);
    expect(() => reviewFixtureDxf(drawing, rig(), numbers)).toThrow(/Duplicate/);
    const reviewed = reviewFixtureDxf(drawing, rig(), { ...numbers, layer: 'LX' });
    expect(reviewed.ignored).toBe(2);
    expect(reviewed.rows).toHaveLength(1);
    expect(() => reviewed.revise(new Set(['1', '01']))).toThrow(/Select valid/);
  });
  it('rejects duplicate MVR FixtureIDs and never adopts labels inherited by a copy', () => {
    const s = rig();
    const draw = bytes(header + insert('010A') + end);
    const mvr = { ...numbers, match: 'mvr' as const };
    const [a, b] = s.fixtures;
    a.mvr = { sourceId: a.id, fixtureId: '010A' };
    b.mvr = { ...a.mvr };
    expect(reviewFixtureDxf(draw, s, mvr).rows[0].index).toBe(0);
    b.mvr.sourceId = b.id;
    expect(reviewFixtureDxf(draw, s, mvr).issues[0]).toMatch(/ambiguous/);
  });
  it('preserves private application fields even when they use point codes', () => {
    const custom = '102\n{RECORD\n10\n777\n20\n888\n30\n999\n102\n}\n';
    const raw = bytes(header + insert().replace('5\nA1\n', '5\nA1\n' + custom) + end);
    const review = reviewFixtureDxf(raw, rig(), numbers);
    expect(review.issues).toEqual([]);
    expect(decode(review.revise(new Set(['1'])))).toContain(custom);
  });
  it('allows reviewing one exported role layer while keeping other markers unchanged', () => {
    const show = rig();
    const source = bytes(fixtureDxf(show));
    const group = show.fixtures[0].group;
    const changed = { ...show, fixtures: show.fixtures.map((f) => ({ ...f, x: 0.123456 })) };
    const review = reviewFixtureDxf(source, changed, { ...ids, layer: 'oa_' + group });
    expect(review.rows).toHaveLength(show.fixtures.filter((f) => f.group === group).length);
    expect(review.ignored).toBeGreaterThan(0);
  });
  it.each([
    ['array', insert().replace('50\n35', '70\n4')],
    ['extrusion', insert().replace('50\n35', '230\n-1')],
    ['multiline', insert().replace('72\n1', '101\nEmbedded Object')],
    ['bad coordinate', insert().replace('1000', '0x1000')],
    ['xref', insert().replace('wash', 'Missing')],
    ['invalid alignment', insert().replace('21\n2020\n', '')],
    ['outside venue', insert().replace('3500', '1234567')],
  ])('keeps a %s block untouched', (_, broken) => {
    const raw = bytes(header + broken + insert('2') + end);
    const review = reviewFixtureDxf(raw, rig(), numbers);
    expect(review.issues).toHaveLength(1);
    expect(review.rows.map((r) => r.id)).toEqual(['2']);
    expect(decode(review.revise(new Set(['2'])))).toContain(broken);
    expect(() => review.apply(new Set(['1', '2']))).toThrow(/valid/);
  });
  it('fails closed on broken sequences, missing EOF, binary input and invalid origins', () => {
    const raw = header + insert() + end;
    for (const bad of [raw.replace('0\nSEQEND\n', ''), raw.slice(0, -5), 'AutoCAD Binary DXF\0'])
      expect(() => reviewFixtureDxf(bytes(bad), rig(), numbers)).toThrow();
    expect(() => reviewFixtureDxf(bytes(raw), rig(), { ...numbers, origin: [0, NaN, 0] })).toThrow(/origin/);
  });
});
