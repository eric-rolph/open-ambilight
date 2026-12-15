import { expect, it } from 'vitest';
import { checkRouteHandshake, parseRoutePlan, syncBroadcast, validateRoutePlan } from '../dmxRoutes';
import { targetsFor, routeWorksheet } from '../routePatch';
import { compareDestinations } from '../networkRehearsal';

const art = { protocol: 'artnet', ip: '192.0.2.10', first: 1, last: 1, start: 0 };
const group = { protocol: 'sacn', ip: 'multicast', first: 2, last: 101, start: 256 };
const transport = { sourceIp: '192.0.2.1', artSyncPrefix: 24, sacnPriority: 120, sacnSync: 63999 };
const config = { version: 2, routes: [art, group], transport };
it('binds the exact reviewed settings, derives the broadcast and expands per-universe groups', () => {
  const p = parseRoutePlan(JSON.stringify(config));
  expect(p).toEqual(config);
  expect(syncBroadcast(transport)).toBe('192.0.2.255');
  expect(syncBroadcast({ ...transport, sourceIp: '192.0.2.132', artSyncPrefix: 26 })).toBe('192.0.2.191');
  expect(targetsFor(p, 101)[0]).toMatchObject({ ip: '239.255.1.99', output: 355 });
  const ports = [{ universe: 101, slots: 1, pieces: [] }];
  expect(routeWorksheet(p, ports)).toContain('239.255.1.99,355');
  expect(compareDestinations(ports, p).targets[0].ip).toBe('239.255.1.99');
  expect(() => checkRouteHandshake(2, config, p, [1, 2, 101])).not.toThrow();
  for (const change of [
    { sacnPriority: 121 },
    { artSyncPrefix: 25 },
    { sourceIp: '192.0.2.3' },
    { sacnSync: 63888 },
  ])
    expect(() =>
      checkRouteHandshake(2, { ...config, transport: { ...transport, ...change } }, p, [1]),
    ).toThrow(/differs/);
});
it('rejects malformed, overlapping or ambiguous transport destinations', () => {
  for (const change of [
    { artSyncPrefix: 7 },
    { artSyncPrefix: 30 },
    { artSyncPrefix: 31 },
    { sourceIp: '192.0.3.1' },
    { sourceIp: '192.0.2.128', artSyncPrefix: 25 },
    { sourceIp: '192.0.2.010' },
    { sacnSync: 256 },
    { sacnSync: 355 },
    { sacnSync: 64000 },
    { sacnPriority: 201 },
    { sacnPriority: -1 },
    { extra: 0 },
  ])
    expect(() => validateRoutePlan({ ...config, transport: { ...transport, ...change } })).toThrow();
  for (const routes of [
    [art],
    [group],
    [{ ...art, ip: 'multicast' }, group],
    [art, group, { ...group, ip: '192.0.2.20' }],
  ])
    expect(() => validateRoutePlan({ ...config, routes })).toThrow();
  expect(() => validateRoutePlan({ version: 1, routes: [group] })).toThrow();
  expect(() =>
    parseRoutePlan(JSON.stringify(config).replace('"sacnSync":', '"sacnSync":0,"sacnSync":')),
  ).toThrow(/duplicate/);
});
