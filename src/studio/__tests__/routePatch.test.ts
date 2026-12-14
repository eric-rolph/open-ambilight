import { describe, it, expect } from 'vitest';
import { distributeRoutes, patchPorts, targetsFor, routeWorksheet } from '../routePatch';
import { buildPatch } from '../patch';
import { type Fixture } from '../model';
import { applyPersonality } from '../personalities';
import { touringModes } from '../touring';
const f = {
  id: 'leds',
  name: 'Border',
  profile: 'rgb',
  enabled: true,
  ledCount: 171,
  dmxUniverse: 1,
  dmxChannel: 4,
} as Fixture;

describe('universe planner', () => {
  it('packs only occupied ports, with predictable offsets and fresh starts at node boundaries', () => {
    const plan = distributeRoutes([1, 2, 9, 12, 13, 14, 15], 'sacn', '192.0.2.11', 4, 101);
    expect(plan.routes.map((r) => [r.ip, r.first, r.last, r.start])).toEqual([
      ['192.0.2.11', 1, 2, 101],
      ['192.0.2.11', 9, 9, 103],
      ['192.0.2.11', 12, 12, 104],
      ['192.0.2.12', 13, 15, 101],
    ]);
    expect(targetsFor(plan, 8)).toEqual([]);
    expect(targetsFor(plan, 15)).toEqual([{ ip: '192.0.2.12', output: 103, protocol: 'sACN', number: 4 }]);
  });
  it('rejects overflow, ambiguous addresses, empty and impossible splits', () => {
    for (const [ip, n, start] of [
      ['192.0.2.254', 1, 1],
      ['192.0.2.011', 2, 1],
      ['192.0.2.1', 0, 1],
      ['192.0.2.1', 2, 32767],
    ] as const) {
      expect(() => distributeRoutes([1, 2], 'artnet', ip, n, start)).toThrow();
    }
    expect(() => distributeRoutes([], 'artnet', '192.0.2.1', 4, 0)).toThrow();
    expect(() =>
      distributeRoutes(
        Array.from({ length: 129 }, (_, i) => 2 * i + 1),
        'artnet',
        '192.0.2.1',
        256,
        0,
      ),
    ).toThrow();
  });
  it('counts physical slots per universe across a pixel boundary and a multi-cell mode', () => {
    const mode = touringModes().find((m) => m.cells > 1)!;
    const head = applyPersonality(
      { ...f, id: 'head', name: 'Other', dmxUniverse: 2, dmxChannel: 16, rotation: 0 },
      mode,
      true,
    );
    const patch = buildPatch([head, f]);
    expect(patch.errors).toEqual([]);
    const ports = patchPorts(patch);
    expect(ports[0]).toMatchObject({
      universe: 1,
      slots: 507,
      pieces: [{ name: 'Border', first: 4, last: 510 }],
    });
    expect(ports[1]).toMatchObject({
      universe: 2,
      slots: 6 + mode.channels.length,
      pieces: [
        { first: 1, last: 6 },
        { first: 16, last: 15 + mode.channels.length },
      ],
    });
    const plan = distributeRoutes([1], 'artnet', '192.0.2.12', 4, 0);
    expect(() => routeWorksheet(plan, ports)).toThrow(/U2/);
    plan.routes.push(...distributeRoutes([1, 2], 'sacn', '192.0.2.13', 4, 3).routes);
    expect(routeWorksheet(plan, ports).trim().split('\r\n').slice(1)).toEqual([
      '1,1,507,1,Art-Net,192.0.2.12,0',
      '1,1,507,2,sACN,192.0.2.13,3',
      '2,2,' + (6 + mode.channels.length) + ',2,sACN,192.0.2.13,4',
    ]);
  });
});
