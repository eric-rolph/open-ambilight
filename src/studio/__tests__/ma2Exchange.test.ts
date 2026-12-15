import { it, expect } from 'vitest';
import { readMa2, saveMa2 } from '../ma2Exchange';
import { createShow } from '../presets';
import { productionNightfall } from '../nightfallRig';
import { validateShow } from '../model';
import { buildPatch } from '../patch';

const encode = (s: string) => new TextEncoder().encode(s);
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
const rig = (b: Uint8Array) => ({ ...createShow('blank'), ...readMa2(b) });
const xml = (content: string) =>
  '\uFEFF<?xml version="1.0" encoding="utf-8"?>\r\n<?xml-stylesheet type="text/xsl" href="styles/fixture.xsl"?>\r\n' +
  '<MA major_vers="3" minor_vers="9" stream_vers="60" xmlns="http://schemas.malighting.de/grandma2/xml/MA">' +
  '<Info showfile="Rock &amp; roll"/><!-- <Location x="999" y="999" z="999"/> -->\r\n' +
  '<Layer index="1" name="Balcon éclairé">' +
  content +
  '</Layer>\r\n<Other><Location x="5"/></Other></MA>';
const location = '<Location z = "8.20" x=\'-1.25\'\r\ny="-0" />';
const mount = (i: number, attrs: string, point = location) =>
  '<Fixture index="' +
  i +
  '" name="Unit" ' +
  attrs +
  '><FixtureType name="Mode A"><No>2</No></FixtureType>' +
  '<SubFixture index="0"><Patch><Address>7753</Address></Patch>' +
  (point ? '<AbsolutePosition>' + point + '<Rotation x="90" y="0" z="0"/></AbsolutePosition>' : '') +
  '<Channel index="0"/></SubFixture></Fixture>';
const f = mount(0, 'fixture_id="9"');
const c = mount(1, 'channel_id="9"', '<Location x="2.25" y="4" z="-0.51" />');

it('keeps the two numbering systems distinct, including multipatch copies and subzero mounts', () => {
  const b = encode(xml(f + c + mount(2, 'channel_id="9" is_multipatch="true"')));
  const s = rig(b);
  expect(s.venue.mvrFloorMm).toBe(-510);
  expect(s.fixtures.map((u) => u.mvr?.fixtureId)).toEqual(['F9', 'C9', 'C9']);
  expect(s.fixtures[0].name).toContain('F9 · Unit · Balcon éclairé · Mode A');
  expect(new Set(s.fixtures.map((u) => u.id)).size).toBe(3);
  expect(s.fixtures.every((u) => !u.enabled && u.watts === 0 && u.profile === 'dimmer')).toBe(true);
  expect(buildPatch(s.fixtures).valid).toBe(true);
  expect(s.warnings.join(' ')).toContain('multipatch');
  expect(decode(saveMa2(s, b))).toBe(decode(b));
});

it('rewrites just the changed numeric tokens by identity, preserving BOM, line endings and vendor metadata', () => {
  const b = encode(xml(f + c));
  const s = rig(b);
  const unit = s.fixtures[0];
  unit.x += 0.5 / s.venue.width;
  unit.y -= 0.1 / s.venue.height;
  unit.depth += 0.75 / s.venue.depth;
  unit.name = 'Only in Studio';
  s.fixtures.reverse();
  const out = saveMa2(s, b);
  expect(decode(out)).toBe(xml(f + c).replace(location, '<Location z = "8.3" x=\'-0.75\'\r\ny="0.75" />'));
  const copy = rig(out);
  expect(copy.fixtures[0].id).toEqual(unit.id);
  expect(decode(saveMa2(copy, b))).toEqual(decode(out));
  expect(decode(b)).toBe(xml(f + c));
});

it('retains multi-instance and unpositioned fixtures verbatim and reports skipped mounts', () => {
  const other =
    c.replace('<SubFixture', '<SubFixture index="2"/><SubFixture') + mount(2, 'fixture_id="18"', '');
  const b = encode(xml(f + other));
  const s = rig(b);
  expect(s.fixtures).toHaveLength(1);
  expect(s.warnings.join(' ')).toMatch(/1 without.+1 with multiple/);
  s.fixtures[0].x = 0.5;
  expect(decode(saveMa2(s, b))).toContain(other);
  expect(() => readMa2(encode(xml(other)))).toThrow(/single-instance/);
});

it('rejects unsafe, unrelated and ambiguous input and mismatched originals', () => {
  for (const x of [
    xml(f).replace('grandma2', 'grandma3'),
    xml(f).replace('utf-8', 'UTF-16'),
    xml(f).replace('<MA ', '<!DOCTYPE MA><MA '),
    xml(f + f),
    xml(f.replace(location, location + location)),
    xml(f.replace('-1.25', 'NaN')),
    xml(f.replace('-1.25', '&#49;')),
    xml(f.replace('-1.25', '501')),
    xml(f.replace('fixture_id="9"', '')),
  ])
    expect(() => readMa2(encode(x))).toThrow();
  expect(() => readMa2(new Uint8Array(16 * 1024 * 1024 + 1))).toThrow(/16 MiB/);
  const b = encode(xml(f + c));
  const s = rig(b);
  expect(() => saveMa2(s, encode(xml(f + c).replace('7753', '7754')))).toThrow(/same layer/);
  s.fixtures[0].mvr!.fixtureId = 'C9';
  expect(() => saveMa2(s, b)).toThrow(/same layer/);
  s.fixtures.pop();
  expect(() => saveMa2(s, b)).toThrow(/same layer/);
});

it('moves all 400 Nightfall mount positions through a generated layer and reopens the result', () => {
  const show = productionNightfall(false, 'redrocks');
  const v = show.venue;
  const source = show.fixtures
    .map((u, i) =>
      mount(
        i,
        'fixture_id="' + (i + 1) + '"',
        '<Location x="' +
          (u.x - 0.5) * v.width +
          '" y="' +
          (u.depth - 0.5) * v.depth +
          '" z="' +
          (1 - u.y) * v.height +
          '"/>',
      ),
    )
    .join('');
  const b = encode(xml(source));
  const s = rig(b);
  expect(s.fixtures).toHaveLength(400);
  expect(decode(saveMa2(s, b))).toBe(decode(b));
  for (const u of s.fixtures) {
    u.x += 0.125 / s.venue.width;
    u.depth -= 0.25 / s.venue.depth;
    u.y -= 0.5 / s.venue.height;
  }
  const r = validateShow(rig(saveMa2(s, b)));
  r.fixtures.forEach((u, i) => {
    const old = show.fixtures[i];
    expect((u.x - 0.5) * r.venue.width).toBeCloseTo((old.x - 0.5) * v.width + 0.125, 8);
    expect((u.depth - 0.5) * r.venue.depth).toBeCloseTo((old.depth - 0.5) * v.depth - 0.25, 8);
    expect((1 - u.y) * r.venue.height).toBeCloseTo((1 - old.y) * v.height + 0.5, 8);
  });
});
