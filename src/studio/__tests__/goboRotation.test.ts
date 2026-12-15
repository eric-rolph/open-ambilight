import { describe, expect, it } from 'vitest';
import { paintConsole } from '../consoleInput';
import { equipment, matchedPose } from '../equipment';
import { goboSlots, matchingDetent } from '../goboSlots';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality, validatePersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';
import { trackingCommand } from '../trackingCommands';
import { trackingIssue } from '../tracking';

const rig = (catalog: string) => {
  const s = createShow('blank');
  const mode = touringModes().find((p) => p.catalog === catalog)!;
  s.fixtures = [applyPersonality({ ...fixture('spot', 'truss'), id: 'a' }, mode, true)];
  return s;
};
const rgb = new Map([['a', Uint8Array.of(60, 60, 60)]]);
const maps = [
  ['rivale-42', 21, 27, 29],
  ['rivale-65', 32, 39, 42],
  ['lucius-43', 10, 17, 19],
  ['lucius-68', 15, 23, 26],
] as const;

describe('Factory optical drives', () => {
  it.each(maps)(
    '%s separates both prism drives from the gobo wheels and neighbouring slots',
    (id, gobo, p1, p2) => {
      const s = rig(id),
        f = s.fixtures[0],
        patch = buildPatch([f]);
      const lucius = id.startsWith('lucius');
      const extended = p2 - p1 === 3;
      const pos = {
        pan: f.pan,
        tilt: f.tilt,
        zoom: f.zoom,
        focusDistance: f.focusDistance,
        prism1: id + ':1@forward100',
        prism2: id + ':1@reverse100',
        secondGobo: id + ':7@index100',
      };
      const aim = new Map([['a', pos]]);
      const base = encodeDmx(patch, rgb);
      const wire = encodeDmx(patch, rgb, false, aim);
      const expected = base.slice();
      const first = lucius ? 96 : 192,
        second = lucius ? 160 : 192;
      expected.set(extended ? [first, 128, 0] : [first, 128], p1 + 9);
      expected.set(extended ? [second, 255, 255] : [second, 255], p2 + 9);
      if (lucius) expected.set([74, 127, 255], gobo + 12);
      expect(wire).toEqual(expected);
      const rx = {
        protocol: 'sACN' as const,
        start: 1,
        records: new Map([[1, { slots: wire.slice(10, 522), expires: 10 }]]),
      };
      const result = paintConsole({ rgb: new Map(), aim: new Map() }, rx, 0, patch, s);
      expect(result.aim.get('a')).toMatchObject({ prism1: pos.prism1, prism2: pos.prism2 });
      expect(result.aim.get('a')?.secondGobo).toBe(lucius ? pos.secondGobo : undefined);
      const dark = encodeDmx(patch, rgb, true, aim);
      for (const i of [p1, p2]) {
        expect(dark[i + 10]).toBe(0);
        if (extended) expect(dark[i + 11]).toBe(0);
      }
      expect(
        encodeDmx(
          patch,
          rgb,
          false,
          new Map([
            ['a', { ...pos, secondGobo: undefined, prism1: id + ':macro17', prism2: id + ':1@reverse101' }],
          ]),
        ),
      ).toEqual(base);
    },
  );

  it.each(['lucius-43', 'lucius-68'])(
    '%s allows only named, lit macro cues and clears the selector on loss',
    (id) => {
      const show = rig(id),
        f = show.fixtures[0],
        patch = buildPatch([f]);
      const slot = id === 'lucius-43' ? 17 : 23;
      const cmd = (v: string) => trackingCommand(show, 'cue 1 fixture 1 prism1 ' + v + ' track', 0);
      for (const bad of ['2', '255', 'macro0', 'macro17', 'macro1@reverse20', '1@forward0'])
        expect(() => cmd(bad)).toThrow();
      expect(patch.holdMask![(slot - 1) >> 3] & (1 << ((slot - 1) % 8))).toBe(0);
      for (let n = 1; n <= 16; n++) {
        expect(cmd('macro' + n)?.detail).toContain('Macro ' + n);
        const token = show.cues[0].tracking!.a.prism1!.value!;
        const aim = new Map([['a', { pan: 0, tilt: 0, prism1: token }]]);
        const expected = encodeDmx(patch, rgb);
        expected[slot + 9] = 132 + (n - 1) * 8;
        expect(encodeDmx(patch, rgb, false, aim)).toEqual(expected);
        for (const wire of [
          encodeDmx(patch, rgb, true, aim),
          encodeDmx(patch, new Map(), false, aim),
          encodeDmx(patch, new Map([['a', new Uint8Array(3)]]), false, aim),
        ])
          expect(wire[slot + 9]).toBe(0);
      }
      expect(matchingDetent(f, rig('rivale-65').fixtures[0], 'prism1', id + ':macro4')).toBeUndefined();
      expect(matchingDetent(f, rig('lucius-68').fixtures[0], 'prism1', id + ':macro4')).toBe(
        'lucius-68:macro4',
      );
      expect(() => trackingCommand(rig('rivale-42'), 'cue 1 fixture 1 prism1 macro1 only', 0)).toThrow();
    },
  );

  it.each(maps)(
    '%s encodes only documented selector, spin and static insert ranges',
    (id, selector, first, second) => {
      const show = rig(id);
      const f = show.fixtures[0],
        mode = f.personality!;
      const lucius = id.startsWith('lucius');
      mode.channels[first - 1].value = lucius ? 96 : 192;
      mode.channels[second - 1].value = lucius ? 160 : 192;
      if (lucius) mode.channels[selector + 2].value = 74;
      const patch = buildPatch([f]),
        start = 10 + selector - 1;
      const baseline = encodeDmx(patch, rgb);
      expect(baseline[first + 9]).toBe(lucius ? 96 : 192);
      expect(baseline[second + 9]).toBe(lucius ? 160 : 192);
      if (lucius) expect(baseline[start + 3]).toBe(74);
      const held = (n: number) => !!(patch.holdMask![(n - 1) >> 3] & (1 << ((n - 1) % 8)));
      expect([selector, selector + 1, selector + 2].map(held)).toEqual([true, false, false]);
      const bytes = {
        index1: 328,
        index50: 16384,
        index100: 32767,
        forward1: 48639,
        forward100: 32768,
        reverse1: 49664,
        reverse100: 65535,
      };
      for (const [motion, word] of Object.entries(bytes)) {
        const token = id + ':2@' + motion;
        const aims = new Map([
          [
            'a',
            { pan: f.pan, tilt: f.tilt, zoom: f.zoom, focusDistance: f.focusDistance, indexedGobo: token },
          ],
        ]);
        const wire = encodeDmx(patch, rgb, false, aims);
        const expected = baseline.slice();
        expected.set([24, word >> 8, word & 255], start);
        expect(wire).toEqual(expected);
        const rx = {
          protocol: 'sACN' as const,
          start: 1,
          records: new Map([[1, { slots: wire.slice(10, 522), expires: 10 }]]),
        };
        const result = paintConsole({ rgb: new Map(), aim: new Map() }, rx, 0, patch, show);
        expect(result.aim.get('a')?.indexedGobo).toBe(token);
        for (const packet of [encodeDmx(patch, rgb, true, aims), encodeDmx(patch, new Map(), false, aims)])
          expect([...packet.slice(start, start + 3)]).toEqual([24, 0, 0]);
      }
      mode.channels[first - 1].value = lucius ? 128 : 127;
      expect(() => validatePersonality(mode)).toThrow();
    },
  );

  it('validates commands and keeps direction and rate during mode swaps and preview', () => {
    const s = rig('lucius-43'),
      f = s.fixtures[0];
    const cmd = (v: string) => trackingCommand(s, 'cue 1 fixture 1 indexedgobo ' + v + ' track', 0);
    for (const bad of ['0@reverse50', '1@forward0', '1@index101', '7@reverse30', '6@255', '5@reverse-1'])
      expect(() => cmd(bad)).toThrow();
    expect(cmd('2@reverse50')?.detail).toMatch(/Reverse 50%/);
    const value = s.cues[0].tracking!.a.indexedGobo!.value!;
    expect(matchingDetent(f, rig('lucius-68').fixtures[0], 'indexedGobo', value)).toBe(
      'lucius-68:2@reverse50',
    );
    const pose = { pan: 0, tilt: 0, indexedGobo: value };
    const preview = (time: number) => matchedPose(f, pose, equipment(f), time).rotation!;
    expect(preview(1) - preview(0)).toBeCloseTo(-Math.PI);
    expect(trackingIssue(f, 'fixedGobo', value)).toBeTruthy();
    expect(trackingIssue(rig('vl3600-54').fixtures[0], 'indexedGobo', 'vl3600-54:1@forward50')).toBeUndefined();
    expect(trackingIssue(f, 'indexedGobo', 'lucius-43:1@stepforward50')).toBeTruthy();
  });

  it('does not treat unexpected fixture properties as stored wheel instructions', () => {
    const f = rig('lucius-43').fixtures[0],
      patch = buildPatch([f]);
    Object.assign(f, { prism1: 'lucius-43:macro1' });
    expect(encodeDmx(patch, rgb)[26]).toBe(0);
  });

  it('keeps legacy profiles locked and rejects partial updates', () => {
    const f = rig('rivale-42').fixtures[0],
      m = f.personality!;
    m.channels[20] = { name: 'Rotating gobo', role: 'off' };
    expect(() => validatePersonality(m)).toThrow();
    m.channels[21].role = m.channels[22].role = 'off';
    m.channels[26] = { name: 'Prism 1', role: 'off' };
    m.channels[28] = { name: 'Prism 2', role: 'off' };
    for (let i = 32; i < 40; i++) m.channels[i].role = 'off';
    m.channels[40] = { name: 'Frame parallel', role: 'optic', value: 128 };
    validatePersonality(m);
    expect(goboSlots(f, 'indexedGobo')).toEqual([]);
    expect(goboSlots(f, 'fixedGobo')).toHaveLength(10);
    expect(buildPatch([f]).valid).toBe(true);
  });
});
