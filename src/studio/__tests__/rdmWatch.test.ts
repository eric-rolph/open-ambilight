import { it, expect } from 'vitest';
import { readWatch, exampleTrace, watchStatus } from '../rdmWatch';

const parts = () =>
  exampleTrace()
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
const encode = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

it('detects outliers, missing readings, recovery and sensor scale', () => {
  const trace = readWatch(exampleTrace());
  expect(trace.points.filter((x) => x.outside).map((x) => x.value)).toEqual([717, 740]);
  expect(trace.points.filter((x) => x.error)).toHaveLength(2);
  expect(trace.points.filter((x) => x.recovered).map((x) => x.value)).toEqual([665]);
  expect(trace.measure(523)).toEqual('52.3 °C');
  expect(watchStatus(trace, true)).toBe('Simulation');
  expect(trace.limits).toContain('max 70 °C');
});

it('separates following, static, missing, stale, future, and complete states', () => {
  const rows = parts();
  rows[0].simulated = false;
  rows[0].target = {
    ...rows[0].target,
    transport: 'rpt',
    deviceUid: '7FF0:00000003',
    scope: 'default',
    port: 8888,
    endpoint: 12,
  };
  rows[0].interval = 15;
  const trace = readWatch(encode(rows.slice(0, 4)));
  expect(trace.route).toContain('Endpoint 12');
  expect(watchStatus(trace, true, trace.last)).toBe('Following file');
  expect(watchStatus(trace, false, trace.last)).toContain('incomplete');
  expect(watchStatus(trace, true, trace.last + 26000)).toContain('Stale');
  expect(watchStatus(trace, true, trace.last - 9000)).toContain('future');
  expect(watchStatus(readWatch(encode(rows.slice(0, 8))), true, rows[7].at)).toContain('Missing');
  expect(watchStatus(readWatch(encode(rows)), true)).toBe('Saved · complete');
});

it('handles a first missing reading and ignores an in-flight partial record while following only', () => {
  const [header, first] = parts();
  const valid = encode([header, { at: first.at, error: 'No reply' }]);
  const partial = valid + '{"at":';
  expect(readWatch(partial, true).full).toEqual(valid);
  expect(readWatch(partial, true).points[0].value).toBeUndefined();
  expect(() => readWatch(partial)).toThrow();
  expect(readWatch(encode([header, { at: first.at, error: 'No reply' }, first])).points[1].recovered).toBe(
    true,
  );
});

it('rejects swapped definitions, reordered or extra records, unscaled values and forged footers', () => {
  const [header, first, second] = parts();
  for (const rows of [
    [header, first, first],
    [header, second],
    [header, first, { ...second, at: first.at - 1 }],
    [header, first, { ...second, error: 'failed' }],
    [header, { ...first, value: 32768 }],
    [header, { ...first, definition: { ...first.definition, number: 1 } }],
    [header, { ...first, definition: { ...first.definition, normalMin: 701 } }],
    [header, { finished: 'complete' }],
    [header, { finished: 'stopped' }, first],
    [{ ...header, simulated: 0 }, first],
    [{ ...header, interval: 1 }, first],
    [{ ...header, samples: 361 }, first],
    [{ ...header, target: { ...header.target, transport: 'unknown' } }, first],
  ])
    expect(() => readWatch(encode(rows))).toThrow();
});
