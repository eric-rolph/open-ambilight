import { describe, expect, it, vi } from 'vitest';
import { consoleMergePlan, mergeLayout, parameterCount, recallConsoleMerge } from '../dmxParameters';
import { ConsoleInput, decodeConsole } from '../consoleInput';
import { autoPatch, buildPatch } from '../patch';
import { patchPorts, portParameters, distributeRoutes, targetsFor } from '../routePatch';
import { applyPersonality } from '../personalities';
import { touringModes } from '../touring';
import type { Fixture, Show } from '../model';

const head = {
  id: 'p',
  name: 'Profile',
  group: 'truss',
  profile: 'head',
  ledCount: 1,
  pan: 0,
  tilt: 0,
  dmxUniverse: 1,
  dmxChannel: 1,
  rotation: 0,
  enabled: true,
} as Fixture;
const strip = { ...head, id: 's', profile: 'rgb', ledCount: 171, dmxUniverse: 2 } as Fixture;

describe('parameter-aware console merge plans', () => {
  it('counts words once and assigns every pixel to its own side of a universe boundary', () => {
    const p = buildPatch([head, strip]);
    expect(p.channels).toBe(521);
    expect(p.rows.map(parameterCount)).toEqual([6, 513]);
    expect(patchPorts(p).map((u) => u.slots)).toEqual([8, 510, 3]);
    expect([...portParameters(p)]).toEqual([
      [1, 6],
      [2, 510],
      [3, 3],
    ]);
    const m = consoleMergePlan(
      p,
      new Map([
        [2, 'htp'],
        [3, 'ltp'],
      ]),
    );
    expect(m.universes).toEqual([
      {
        universe: 1,
        mode: 'mixed',
        pairs: [
          [1, 2],
          [3, 4],
        ],
        intensity: [5],
      },
      { universe: 2, mode: 'htp', pairs: [], intensity: [] },
      { universe: 3, mode: 'ltp', pairs: [], intensity: [] },
    ]);
    const recalled = recallConsoleMerge(p, JSON.stringify(m));
    expect(consoleMergePlan(p, recalled)).toEqual(m);
    expect(() => recallConsoleMerge(buildPatch([strip]), JSON.stringify(m))).toThrow(/patch/);
    m.universes[0].pairs[0][1] = 8;
    expect(() => recallConsoleMerge(p, JSON.stringify(m))).toThrow(/patch/);
    expect(() => consoleMergePlan(buildPatch([head, head]), new Map())).toThrow();
  });
  it('handles non-adjacent and reversed trims, individual cells and literal channels', () => {
    const unit = applyPersonality(
      { ...head, dmxChannel: 97 },
      {
        name: 'Test',
        manufacturer: 'Studio',
        mode: 'Split cells',
        cells: 2,
        panRange: 540,
        tiltRange: 270,
        channels: [
          { name: 'Trim', role: 'dimmerFine', cell: 2 },
          { name: 'R', role: 'red', cell: 1 },
          { name: 'R', role: 'red', cell: 2 },
          { name: 'D', role: 'dimmer', cell: 2 },
          { name: 'Hold', role: 'fixed', value: 23 },
          { name: 'Open', role: 'shutterOpen', value: 27 },
          { name: 'Trim', role: 'redFine', cell: 1 },
          { name: 'Spare', role: 'off' },
        ],
      },
    );
    const p = buildPatch([unit]);
    expect(p.channels).toBe(8);
    expect(parameterCount(p.rows[0])).toBe(3);
    expect(consoleMergePlan(p, new Map()).universes[0]).toMatchObject({
      pairs: [
        [98, 103],
        [100, 97],
      ],
      intensity: [100],
    });
  });
  it('groups manufacturer blade trims, wheel drives and iris words even where stored roles are reserved', () => {
    for (const mode of touringModes()) {
      const p = buildPatch([applyPersonality(head, mode)]);
      const u = consoleMergePlan(p, new Map()).universes[0];
      const count = parameterCount(p.rows[0]);
      expect(count).toBeGreaterThan(0);
      expect(count + u.pairs.length).toBeLessThanOrEqual(p.channels);
      expect(new Set(u.pairs.flat()).size).toBe(2 * u.pairs.length);
      if (mode.catalog === 'rivale-65') {
        expect(count).toBe(26);
        expect(u.pairs).toHaveLength(21);
        expect(u.pairs).toContainEqual([37, 38]);
      }
      if (mode.catalog === 'lucius-68') {
        expect(count).toBe(28);
        expect(u.pairs).toHaveLength(22);
      }
    }
  });
  it('maps 1024 occupied virtual universes to sixteen 64-port nodes on both protocols', () => {
    const p = buildPatch(autoPatch([{ ...strip, ledCount: 170 * 1024 }]));
    expect(p.valid).toBe(true);
    expect(parameterCount(p.rows[0])).toBe(522240);
    expect(consoleMergePlan(p, new Map()).universes).toHaveLength(1024);
    for (const protocol of ['artnet', 'sacn'] as const) {
      const start = protocol === 'artnet' ? 0 : 1;
      const routes = distributeRoutes(p.universes, protocol, '192.0.2.1', 64, start);
      expect(targetsFor(routes, 1024)[0]).toMatchObject({ ip: '192.0.2.16', output: start + 63 });
    }
  });
  it('rejects previews after re-patch and keeps a matching OAC2 frame isolated from output', async () => {
    const p = buildPatch([head]);
    const raw = Uint8Array.of(
      79,
      65,
      67,
      50,
      1,
      0,
      0,
      1,
      0,
      1,
      0,
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      8,
      128,
      1,
      128,
      1,
      50,
      255,
      0,
      0,
    );
    new DataView(raw.buffer).setUint32(10, mergeLayout(p));
    expect(decodeConsole(raw, 0).mergeLayout).toBe(mergeLayout(p));
    expect(() => decodeConsole(raw.slice(0, 13), 0)).toThrow();
    const show = { master: 1, levels: { truss: 1 } } as Show;
    const input = new ConsoleInput(vi.fn());
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(raw)));
    try {
      await input.start();
      expect([...input.preview(p, show).rgb.get('p')!]).toEqual([50, 0, 0]);
      expect(input.status).toContain('Parameter merge');
      expect([...input.preview(buildPatch([{ ...head, dmxChannel: 2 }]), show).rgb.get('p')!]).toEqual([
        0, 0, 0,
      ]);
      expect(input.status).toContain('patch changed');
    } finally {
      input.stop();
      vi.unstubAllGlobals();
    }
  });
});
