import { describe, expect, it } from 'vitest';
import {
  checkRouteHandshake,
  parseRoutePlan,
  routeCoverage,
  validateRoutePlan,
  type DmxRoute,
  type RoutePlan,
} from '../dmxRoutes';

const art: DmxRoute = { protocol: 'artnet', ip: '192.0.2.5', first: 1, last: 4, start: 0 };
const sacn: DmxRoute = { protocol: 'sacn', ip: art.ip, first: 3, last: 6, start: 1 };
const plan: RoutePlan = { version: 1, routes: [art, sacn] };
const json = JSON.stringify(plan);
const rows = (...routes: unknown[]) => validateRoutePlan({ version: 1, routes });

describe('DMX route plans', () => {
  it('normalizes object field order without changing destination order or sharing mutable rows', () => {
    const swapped = { start: 0, first: 1, last: 4, protocol: 'artnet', ip: art.ip };
    const copy = validateRoutePlan({ routes: [swapped, sacn], version: 1 });
    swapped.start = 5;
    expect(JSON.stringify(copy)).toBe(json);
    expect(copy.routes[1]).not.toBe(sacn);
    expect(parseRoutePlan(json.replace('"ip"', '"\\u0069p"'))).toEqual(plan);
  });

  it('enforces the UTF-8 byte limit, including whitespace', () => {
    expect(parseRoutePlan(json.padEnd(65536))).toEqual(plan);
    expect(() => parseRoutePlan(json.padEnd(65537))).toThrow(/64 KiB/);
    expect(() => parseRoutePlan(json.padEnd(65535) + 'é')).toThrow(/64 KiB/);
  });

  it('rejects syntax that could be interpreted differently by the bridge', () => {
    for (const bad of ['\ufeff' + json, json.slice(1), json + '\0', json + '{}'])
      expect(() => parseRoutePlan(bad)).toThrow(/UTF-8 JSON/);
    for (const n of ['1.0', '1e0', '0.1E1', '1.00000000000000001'])
      expect(() => parseRoutePlan(json.replace('"first":1', `"first":${n}`))).toThrow(/integer/);
    expect(() => parseRoutePlan(json.replace('{', '{"version":2,'))).toThrow(/duplicate/);
    expect(() => parseRoutePlan(json.replace('"ip"', '"\\u0069p":"192.0.2.7","ip"'))).toThrow(/duplicate/);
  });

  it('requires exact keys, supported protocols, integer values and bounded route counts', () => {
    for (const bad of [
      null,
      [],
      true,
      { ...plan, foo: 2 },
      { ...plan, version: '1' },
      { ...plan, routes: {} },
    ])
      expect(() => validateRoutePlan(bad)).toThrow(/version 1/);
    for (const bad of [null, false, 0, {}, { ...art, foo: 2 }, { ...art, protocol: 'sACN' }])
      expect(() => rows(art, bad)).toThrow(/Route 2/);
    for (const key of ['first', 'last', 'start'])
      for (const value of [true, '2', null, NaN, Infinity, 2.5])
        expect(() => rows({ ...art, [key]: value })).toThrow(/Route 1/);
    const valid = Array.from({ length: 128 }, (_, i) => ({ ...art, ip: `192.0.2.${i + 1}` }));
    expect(rows(...valid).routes.length).toBe(128);
    expect(() => rows(...valid, art)).toThrow(/128/);
    expect(() => rows()).toThrow(/128/);
  });

  it('allows only canonical dotted decimal destinations within the configured octet limits', () => {
    for (const ip of ['1.0.0.1', '223.255.255.254', '127.0.0.1'])
      expect(rows({ ...art, ip }).routes[0].ip).toBe(ip);
    for (const ip of [
      '0.0.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '1.256.0.1',
      '1.0.0.0',
      '1.0.0.255',
      '1.00.1.1',
      '01.0.0.1',
      '1.0.0.1 ',
      '1.0.0.1\n',
      '1.0.0.1:9',
      '1.1.1',
      '1.1.1.1.1',
      '1.0.0.1/8',
      '1.+1.1.1',
      '1..1.1',
      '::1',
      'localhost',
      123,
    ])
      expect(() => rows({ ...art, ip })).toThrow(/IPv4/);
  });

  it('includes both endpoints and checks the final wire address of each protocol', () => {
    expect(rows({ ...art, first: 32768, last: 32768, start: 32767 })).toBeDefined();
    expect(rows({ ...sacn, start: 63996 })).toBeDefined();
    for (const change of [{ first: 0 }, { first: 5 }, { last: 32769 }])
      expect(() => rows({ ...art, ...change })).toThrow(/Studio/);
    for (const start of [-1, 32765]) expect(() => rows({ ...art, start })).toThrow(/Art-Net/);
    for (const start of [0, 63997]) expect(() => rows({ ...sacn, start })).toThrow(/sACN/);
  });

  it('checks both ranges per protocol and IP and counts mirrored outputs towards capacity', () => {
    const next = { ...art, first: 5, last: 8, start: 4 };
    expect(rows(art, next, sacn, { ...art, ip: '192.0.2.6' }).routes).toHaveLength(4);
    expect(() => rows(art, { ...next, first: 4 })).toThrow(/Route 2.*Studio.*route 1/);
    expect(() => rows(art, { ...next, start: 3 })).toThrow(/Route 2.*output.*route 1/);
    expect(() => rows(next, { ...art, last: 9 })).toThrow(/Studio/);
    expect(() => rows(next, { ...art, start: 5 })).toThrow(/output/);
    expect(rows({ ...art, last: 4092 }, sacn)).toBeDefined();
    expect(() => rows({ ...art, last: 4093 }, sacn)).toThrow(/Route 2.*4096/);
  });

  it('reports missing and mirrored universes once each, counts occupied addresses and preserves idle rows', () => {
    const mixed = rows(
      art,
      sacn,
      { ...art, first: 4, ip: '192.0.2.6' },
      { ...art, first: 20, last: 25, start: 50 },
    );
    expect(routeCoverage(mixed, [1, 3, 4, 4, 6, 7, 32768])).toEqual({
      missing: [7, 32768],
      mirrored: [3, 4],
      packets: 7,
      used: [3, 3, 1, 0],
    });
  });
});

describe('DMX route handshake', () => {
  it('accepts only a legacy bridge when neither side has a plan', () => {
    expect(() => checkRouteHandshake(1, undefined, undefined, [1])).not.toThrow();
    expect(() => checkRouteHandshake(1, plan, undefined, [1])).toThrow(/route plan/);
    expect(() => checkRouteHandshake(1, undefined, plan, [1])).toThrow(/route plan/);
    expect(() => checkRouteHandshake(1, null, undefined, [1])).toThrow(/route plan/);
    for (const version of ['1', '2', 0, 3, null, undefined])
      expect(() => checkRouteHandshake(version, undefined, undefined, [1])).toThrow(/Studio DMX/);
  });

  it('requires both matching plans, explicit review and full coverage for a routed session', () => {
    const actual = {
      routes: [{ start: 0, first: 1, last: 4, protocol: art.protocol, ip: art.ip }, sacn],
      version: 1,
    };
    expect(() => checkRouteHandshake(2, actual, plan, [1, 2, 4, 6])).not.toThrow();
    expect(() => checkRouteHandshake(2, actual, undefined, [1])).toThrow(/Review/);
    expect(() => checkRouteHandshake(2, undefined, plan, [1])).toThrow();
    expect(() => checkRouteHandshake(2, actual, plan, [1, 2, 7])).toThrow(/U7/);
    expect(() => checkRouteHandshake(2, rows(sacn, art), plan, [1])).toThrow(/differs/);
    expect(() => checkRouteHandshake(2, rows({ ...art, start: 1 }, sacn), plan, [1])).toThrow(/differs/);
    const invalid: RoutePlan = { ...plan, routes: [{ ...art, first: 0 }] };
    expect(() => checkRouteHandshake(2, invalid, invalid, [1])).toThrow(/Route 1/);
  });
});
