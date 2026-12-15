import { it, expect } from 'vitest';
import { productionNightfall } from '../nightfallRig';
import { createShow } from '../presets';
import type { RoutePlan } from '../dmxRoutes';
import { qualificationSheet, reviewQualification } from '../qualification';

const plan: RoutePlan = {
  version: 2,
  transport: { sourceIp: '192.0.2.10', artSyncPrefix: 24, sacnSync: 63999, sacnPriority: 120 },
  routes: [
    { protocol: 'artnet', ip: '192.0.2.25', first: 1, last: 101, start: 0 },
    { protocol: 'sacn', ip: 'multicast', first: 1, last: 101, start: 255 },
  ],
};

function records(text: string) {
  expect(text.startsWith('\uFEFF')).toBe(true);
  expect(text.endsWith('\r\n')).toBe(true);
  const [keys, ...rows] = text
    .slice(1, -2)
    .split('\r\n')
    .map((line) =>
      Array.from(
        line.matchAll(/(?:^|,)(?:"((?:""|[^"])*)"|(\d+))(?=,|$)/g),
        (m) => m[2] ?? m[1].replaceAll('""', '"'),
      ),
    );
  expect(new Set(keys).size).toBe(keys.length);
  return rows.map((values) => {
    expect(values.length).toBe(keys.length);
    return Object.fromEntries(keys.map((key, i) => [key, values[i]]));
  });
}

it('matches recorded results to routes and rejects adverse, incomplete, stale and duplicate records', () => {
  const s = createShow('strip120');
  const csv = qualificationSheet(s, plan),
    source = JSON.stringify(s);
  const [header] = csv.split('\r\n');
  const entry = records(csv)[0];
  const fields = Object.keys(entry);
  const line = (record: Record<string, string>) =>
    fields.map((key) => '"' + record[key].replaceAll('"', '""') + '"').join(',');
  const review = (...rows: string[]) => reviewQualification(s, [header, ...rows].join('\r\n'), plan);
  expect(review(line(entry)).lines[0].detail).toContain('Missing');
  const filled = Object.fromEntries(
    Object.entries(entry).map(([k, v], i) => [k, i < fields.indexOf('Serial or UID') ? v : v || 'Observed']),
  );
  filled.Disposition = 'Pass';
  filled['UTC date and time'] = '2026-12-15T13:14:15Z';
  const row = line(filled);
  expect(review(row).lines[0].issue).toBe(false);
  expect(review(row).summary).toContain('No physical verification');
  expect(review(row, row).lines[0].detail).toContain('Duplicate');
  expect(review().lines[0].detail).toContain('Missing');
  expect(review(line({ ...filled, 'Fixture ID': 'no such unit' })).lines).toHaveLength(2);
  for (const [key, value] of [
    ['Operator', ''],
    ['Evidence reference', 'N/A'],
    ['Disposition', 'Hold'],
    ['Signal loss and recovery', 'Failed on standby'],
    ['Studio range', 'U1.12'],
    ['Pan', 'ok'],
    ['UTC date and time', '2026-02-31T00:00:00Z'],
  ])
    expect(review(line({ ...filled, [key]: value })).lines[0].issue, key).toBe(true);
  expect(reviewQualification(s, header + '\n' + row).lines[0].detail).toContain('Assignment changed');
  expect(() => review('bad,row')).toThrow(/columns/);
  expect(() => reviewQualification(s, 'not a worksheet')).toThrow(/columns/);
  expect(JSON.stringify(s)).toBe(source);
});

it('prepares all 400 tour fixtures with routed spans and only applicable verification fields', () => {
  const show = productionNightfall(false, 'redrocks');
  const before = JSON.stringify(show);
  const csv = qualificationSheet(show, plan);
  expect(qualificationSheet(show, plan)).toBe(csv);
  expect(JSON.stringify(show)).toBe(before);
  const rows = records(csv);
  expect(rows).toHaveLength(400);
  expect(new Set(rows.map((r) => r['Fixture ID'])).size).toBe(400);
  expect(rows.reduce((sum, r) => sum + Number(r['Total slots']), 0)).toBe(40440);
  expect(
    rows.every(
      (r) =>
        r.Operator === '' &&
        r['Evidence reference'] === '' &&
        r.Disposition === '' &&
        r['Signal loss and recovery'] === '',
    ),
  ).toBe(true);
  expect(rows[0]).toMatchObject({
    Manufacturer: 'Ayrton',
    Model: 'Rivale Profile',
    'Studio mode': 'Extended 65 ch · V117',
    'Studio range': 'U1.1–65',
    'Gobo rotation': '',
    'Circular prism and rotation': '',
    'Linear prism and rotation': '',
    'Prism macros and blackout': 'N/A',
    Pan: '',
    Tilt: '',
    'Cell order': 'N/A',
    Framing: '',
    'Steady shutter': '',
  });
  expect(rows[0].Destinations).toContain('Art-Net 0 192.0.2.25 from 192.0.2.10 ArtSync 192.0.2.255');
  expect(rows[0].Destinations).toContain(
    'sACN 255 239.255.0.255 multicast from 192.0.2.10 priority 120 sync 63999',
  );
  expect(rows[7].Destinations).toContain('sACN 256 239.255.1.0');
  expect(rows[96]).toMatchObject({
    Manufacturer: 'Vari-Lite', 'Gobo rotation': '', 'Second gobo selection and rotation': '',
    'Circular prism and rotation': '', 'Linear prism and rotation': '',
    'Prism macros and blackout': 'N/A', Framing: '',
  });
  expect(rows[192]).toMatchObject({
    'Cell order': '',
    Cells: '64',
    'Color response': '',
    Pan: 'N/A',
    Zoom: 'N/A',
    Framing: 'N/A',
  });
  expect(rows[320]).toMatchObject({ Manufacturer: 'GLP', Tilt: '', Pan: 'N/A', 'Cell order': '' });
});

it('lists only occupied slots of split strips and distinguishes absent routes from uncovered addresses', () => {
  const show = createShow('strip120');
  show.fixtures = [
    { ...show.fixtures[0], dmxUniverse: 101, dmxChannel: 507, ledCount: 6, profile: 'rgb', enabled: false },
  ];
  const rows = records(qualificationSheet(show, plan));
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    'Studio range': 'U101.507–512',
    Span: '1 of 2',
    Allocation: 'Disabled · reserved',
  });
  expect(rows[1]).toMatchObject({ 'Studio range': 'U102.1–12', Span: '2 of 2', Destinations: 'Unrouted' });
  expect(records(qualificationSheet(show))[0].Destinations).toBe('No route plan');
  show.fixtures[0].dmxChannel = 506;
  expect(records(qualificationSheet(show))[0]['Studio range']).toBe('U101.506–511');
});

it('changes the assignment tag after a patch or routing edit', () => {
  const show = createShow('strip120');
  const tag = (p?: RoutePlan) => records(qualificationSheet(show, p))[0]['Assignment tag'];
  const unrouted = tag(),
    routed = tag(plan);
  expect(unrouted).not.toBe(routed);
  expect(tag(plan)).toBe(routed);
  show.fixtures[0].dmxChannel++;
  expect(tag(plan)).not.toBe(routed);
});

it('neutralizes formulas, hidden characters, separators and quoted multiline input', () => {
  const show = createShow('strip120');
  show.name = ' \u200B\t=1+1';
  show.fixtures[0].name = '＠SUM("1",2)\r\n=2';
  show.fixtures[0].id = '\0-1';
  const rows = records(qualificationSheet(show));
  expect(rows).toHaveLength(1);
  expect(rows[0].Project).toBe("'   =1+1");
  expect(rows[0].Fixture).toBe('\'＠SUM("1",2)  =2');
  expect(rows[0]['Fixture ID']).toBe("' -1");
  for (const trigger of ['=', '+', '-', '@', '＝', '＋', '－', '＠']) {
    show.name = trigger + '1';
    expect(records(qualificationSheet(show))[0].Project).toBe("'" + show.name);
  }
});

it('refuses malformed routes, empty and conflicting patches before creating a worksheet', () => {
  const show = createShow('strip120');
  expect(() => qualificationSheet(show, { version: 1, routes: [{ ...plan.routes[0], ip: '=bad' }] })).toThrow(
    /IPv4/,
  );
  show.fixtures.push({ ...show.fixtures[0], id: 'other' });
  expect(() => qualificationSheet(show)).toThrow(/Overlap/);
  show.fixtures = [];
  expect(() => qualificationSheet(show)).toThrow(/patch/);
});
