import { describe, expect, it } from 'vitest';
import { paintConsole } from '../consoleInput';
import { equipment } from '../equipment';
import { meanLampColor } from '../optics';
import { trackingIssue } from '../tracking';
import { exportCsv, importCsv, exportMvr, importMvr } from '../exchange';
import { type Show, validateRig } from '../model';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality, importOfl, validatePersonality } from '../personalities';
import { fixture } from '../presets';
import { touringModes, touringChart } from '../touring';

const stage = () =>
  fixture('spot', 'truss', 0.5, 0.1, 0.7, {
    id: 'f',
    pan: 0,
    tilt: 0,
    zoom: 27.75,
    focusDistance: 0.25,
    gobo: 'prism',
  });
const mode = (catalog: string) => touringModes().find((p) => p.catalog === catalog)!;
const colors = new Map([['f', Uint8Array.of(128, 32, 0)]]);
const show = { master: 1, levels: { truss: 1 } } as Show;
function preview(patch: ReturnType<typeof buildPatch>, slots: Uint8Array) {
  const snapshot = { protocol: 'sACN' as const, start: 1, records: new Map([[1, { slots, expires: 1000 }]]) };
  return paintConsole({ rgb: new Map(), aim: new Map() }, snapshot, 0, patch, show);
}

describe('touring profiles', () => {
  it('validates every allowed choice, reserves exact mode footprints and keeps new assignments muted', () => {
    const profiles = touringModes();
    expect(new Set(profiles.map((p) => p.catalog)).size).toBe(profiles.length);
    expect(Object.fromEntries(profiles.map((p) => [p.catalog, p.channels.length]))).toMatchObject({
      'lucius-43': 43,
      'lucius-68': 68,
      'rivale-42': 42,
      'rivale-65': 65,
      'rogue-r2x-wash-15': 15,
      'strike-array-4-1': 1,
      'strike-array-4-4': 4,
      'x4-bar-20-88': 88,
      'x4-bar-20-89': 89,
      'jdc1-easy-11': 11,
      'vl3600-49': 49,
      'vl3600-54': 54,
    });
    for (const p of profiles) {
      validatePersonality(JSON.parse(JSON.stringify(p)));
      const chart = touringChart(p)!;
      expect(chart.url).toMatch(/^https:\/\//);
      for (const [name, values] of Object.entries(chart.options ?? {})) {
        for (const v of Object.keys(values)) {
          const copy = structuredClone(p);
          copy.channels.find((c) => c.name === name)!.value = +v;
          validatePersonality(copy);
        }
      }
      const f = applyPersonality(stage(), p);
      validateRig([f]);
      expect(f.enabled).toBe(false);
      const patch = buildPatch([f]);
      expect(patch).toMatchObject({
        valid: true,
        requiresReview: true,
        channels: p.channels.length,
        pixels: p.cells,
      });
      expect(encodeDmx(patch, colors).slice(10, 522).some(Boolean)).toBe(false);
    }
    const lucius = mode('lucius-68');
    const rig = autoPatch(
      Array.from({ length: 400 }, (_, i) => applyPersonality({ ...stage(), id: String(i) }, lucius)),
    );
    const patch = buildPatch(rig);
    expect(patch.valid).toBe(true);
    expect(patch.universes).toHaveLength(58);
    expect(patch.rows.every((row) => row.endChannel <= 512 && row.spans.length === 1)).toBe(true);
  });

  it('rejects tampering with chart identity, offsets, speed, wheel macros, reset, iris pulses and shutter bytes', () => {
    const p = mode('lucius-43');
    for (const [slot, value] of [
      [9, 160],
      [16, 78],
      [25, 64],
      [29, 192],
      [43, 85],
    ]) {
      const edited = structuredClone(p);
      edited.channels[slot - 1].value = value;
      if (slot === 43) edited.channels[slot - 1].role = 'fixed';
      expect(() => validatePersonality(edited)).toThrow();
      expect(buildPatch([{ ...applyPersonality(stage(), p), personality: edited }]).valid).toBe(false);
    }
    for (const edited of [
      { ...p, catalog: 'constructor' },
      { ...p, panRange: 630 },
      { ...p, channels: p.channels.slice(1) },
      { ...p, catalog: undefined },
    ])
      expect(() => validatePersonality(edited)).toThrow();
    expect(mode('lucius-43').channels[15].value).toBe(0);
  });

  it('uses stationary Lucius choices, 16-bit lenses, CMY and a steady shutter, holding only mechanics through blackout', () => {
    const p = mode('lucius-43');
    const defaults = buildPatch([applyPersonality(stage(), p, true)]);
    expect(encodeDmx(defaults, colors)[10 + 15]).toBe(0);
    p.channels[8].value = 67;
    p.channels[15].value = 74;
    p.channels[28].value = 96;
    p.channels[29].value = 64;
    const patch = buildPatch([applyPersonality(stage(), p, true)]);
    expect(patch.layoutKey).not.toBe(defaults.layoutKey);
    const slots = encodeDmx(patch, colors).slice(10, 53);
    expect([...slots.slice(0, 9)]).toEqual([128, 0, 128, 0, 0, 191, 255, 0, 67]);
    expect(slots[15]).toBe(74);
    expect([...slots.slice(20, 31)]).toEqual([64, 0, 128, 0, 50, 128, 128, 0, 96, 64, 0]);
    expect([...slots.slice(31)]).toEqual([...Array(10).fill(0), 127, 0]);
    const dark = encodeDmx(patch, colors, true).slice(10, 53);
    const held = [1, 2, 3, 4, 8, 9, 10, 13, 16, 19, 21, 22, 23, 24, 29, 30, 31, 34, 35, 36, 37, 38, 39, 40, 41, 42];
    for (let i = 0; i < 43; i++) {
      expect(!!(patch.holdMask![i >> 3] & (1 << (i & 7)))).toBe(held.includes(i + 1));
      expect(dark[i]).toBe(held.includes(i + 1) ? slots[i] : 0);
    }
    const rendered = preview(patch, slots);
    expect(rendered.aim.get('f')!.zoom).toBeCloseTo(27.75, 3);
    expect(rendered.aim.get('f')!.focusDistance).toBeCloseTo(0.25, 4);
    expect(rendered.rgb.get('f')).toEqual(colors.get('f'));
    for (const v of [0, 31, 64, 95, 128, 223]) {
      slots[24] = v;
      expect(preview(patch, slots).rgb.get('f')!.some(Boolean)).toBe(false);
    }
  });

  it('uses the Extended chart offsets and leaves autofocus, blades, macros and control inactive', () => {
    const patch = buildPatch([applyPersonality(stage(), mode('lucius-68'), true)]);
    const slots = encodeDmx(patch, colors).slice(10, 78);
    expect([...slots.slice(4, 10)]).toEqual([0, 0, 191, 255, 255, 255]);
    expect(slots.slice(10, 28).some(Boolean)).toBe(false);
    expect([...slots.slice(28, 37)]).toEqual([64, 0, 128, 0, 0, 0, 50, 128, 128]);
    expect(slots.slice(37, 62).some(Boolean)).toBe(false);
    expect([...slots.slice(62)]).toEqual([127, 0, 0, 0, 0, 0]);
    expect(preview(patch, slots).rgb.get('f')).toEqual(colors.get('f'));
  });

  it.each([
    { id: 'rivale-42', shutter: 7, wheel: 14, gobo: 24, iris: 26, frame: 41 },
    { id: 'rivale-65', shutter: 8, wheel: 17, gobo: 35, iris: 37, frame: 63 },
  ])(
    'maps $id V117 with continuous rotation, animation, blade and control commands off',
    ({ id, shutter, wheel, gobo, iris, frame }) => {
      const p = mode(id);
      p.channels[wheel - 1].value = 25;
      p.channels[gobo - 1].value = 94;
      p.channels[iris - 1].value = 48;
      const f = applyPersonality({ ...stage(), zoom: 28 }, p, true);
      const patch = buildPatch([f]);
      const slots = encodeDmx(patch, colors).slice(10, 10 + p.channels.length);
      expect(slots.slice(4, shutter - 1).some(Boolean)).toBe(false);
      expect([...slots.slice(shutter - 1, shutter + 6)]).toEqual([15, 128, 128, 128, 0, 64, 0]);
      expect(slots[wheel - 1]).toBe(25);
      expect(slots[gobo - 1]).toBe(94);
      expect(slots[gobo]).toBe(0);
      expect(slots[iris - 1]).toBe(48);
      expect(slots.slice(iris, frame - 1).some(Boolean)).toBe(false);
      expect(slots[frame - 1]).toBe(128);
      expect(slots.slice(frame).some(Boolean)).toBe(false);
      const result = preview(patch, slots);
      expect(result.rgb.get('f')).toEqual(colors.get('f'));
      expect(result.aim.get('f')!.zoom).toBeCloseTo(28, 3);
      slots[shutter - 1] = 21;
      expect(preview(patch, slots).rgb.get('f')!.some(Boolean)).toBe(false);
      const dark = encodeDmx(patch, colors, true).slice(10, 10 + p.channels.length);
      expect([...dark.slice(shutter - 1, shutter + 2)]).toEqual([0, 0, 0]);
      expect(dark[gobo - 1]).toBe(94);
      p.channels[gobo - 1].value = 100;
      expect(() => validatePersonality(p)).toThrow();
    },
  );
  it('maps Rogue RGBW, fine dimmer and zoom with default speed and no color macros or device commands', () => {
    const f = applyPersonality(stage(), mode('rogue-r2x-wash-15'), true);
    const patch = buildPatch([f]);
    const input = new Map([['f', Uint8Array.of(120, 80, 40)]]);
    const slots = encodeDmx(patch, input, false, new Map([['f', { pan: 0, tilt: 0, zoom: 60 }]])).slice(10, 25);
    expect([...slots]).toEqual([128, 0, 128, 0, 0, 120, 120, 22, 170, 85, 0, 85, 0, 255, 0]);
    expect(preview(patch, slots).aim.get('f')!.zoom).toBeCloseTo(35.2);
    for (const v of [0, 19, 25, 64, 70, 244]) {
      slots[7] = v;
      expect(preview(patch, slots).rgb.get('f')!.some(Boolean)).toBe(false);
    }
    for (const v of [20, 24, 65, 89, 229, 245, 255]) {
      slots[7] = v;
      expect(preview(patch, slots).rgb.get('f')).toEqual(input.get('f'));
    }
    expect(encodeDmx(patch, input, true)[17]).toBe(0);
  });

  it.each(['33', '33-ms', '54', '54-ms', '55', '56'])(
    'keeps five independently programmable zones and moving optics through exchange and feedback on %s', (suffix) => {
      const p = mode('rogue-r2x-wash-' + suffix);
      const f = applyPersonality(stage(), p, true);
      expect(f).toMatchObject({ kind: 'moving_head', profile: 'rgbw', ledCount: 5 });
      expect(equipment(f).controls).toMatchObject({ pixels: true, pan: true, tilt: true, zoom: true });
      expect(trackingIssue(f, 'cell:5:color', '#4080ff')).toBeUndefined();
      expect(trackingIssue(f, 'cell:6:level', .5)).toBeTruthy();
      expect(buildPatch([{ ...f, kind: 'strip' }]).valid).toBe(false);
      const venue = { width: 20, height: 10, depth: 5 };
      const rgb = Uint8Array.of(11, 12, 13, 0, 200, 90, 200, 0, 140, 42, 42, 42, 62, 85, 130);
      for (const rig of [importCsv(exportCsv([f])), importMvr(exportMvr([f], venue), venue).fixtures]) {
        expect(rig[0]).toMatchObject({ kind: 'moving_head', personality: p });
        const patch = buildPatch([{ ...rig[0], id: 'f', enabled: true }]);
        const slots = encodeDmx(patch, new Map([['f', rgb]])).slice(10, 10 + p.channels.length);
        if (!suffix.startsWith('33')) {
          // The first zone after white extraction is (0, 1, 2, 11) over master 200.
          const first = suffix === '54-ms' ? 15 : suffix === '55' ? 10 : 9;
          expect([...slots.slice(first - 1, first + 7)]).toEqual([0, 0, 1, 72, 2, 143, 14, 20]);
        }
        const read = preview(patch, slots);
        expect(read.rgb.get('f')).toEqual(rgb);
        expect(read.aim.get('f')!.zoom).toBeCloseTo(27.75, 0);
        expect(preview(patch, slots.slice(0, -1)).rgb.get('f')!.some(Boolean)).toBe(false);
      }
    },
  );
  it('contributes light from each zone to the shared lens and suppresses non-direct console states', () => {
    const p = mode('rogue-r2x-wash-56');
    const patch = buildPatch([applyPersonality(stage(), p, true)]);
    const b = new Uint8Array(15);
    b[12] = 255;
    const slots = encodeDmx(patch, new Map([['f', b]])).slice(10, 66);
    expect(meanLampColor(preview(patch, slots).rgb.get('f')!)).toEqual([51, 0, 0]);
    for (const [number, value] of [[49, 5], [50, 8], [51, 16], [53, 8], [56, 10]]) {
      const input = slots.slice();
      input[number-1] = value;
      expect(preview(patch, input).rgb.get('f')!.some(Boolean)).toBe(false);
    }
    const wrongOrder = mode('rogue-r2x-wash-54-ms');
    wrongOrder.channels = mode('rogue-r2x-wash-54').channels;
    expect(() => validatePersonality(wrongOrder)).toThrow();
  });
  it('uses the individual white intensities in STRIKE 4 Ch and a single intensity in 1 Ch', () => {
    const f = applyPersonality(stage(), mode('strike-array-4-4'), true);
    expect(f.optic).toBe('hybrid');
    const patch = buildPatch([f]);
    const input = new Map([['f', Uint8Array.of(33, 1, 2, 34, 66, 23, 0, 0, 99, 0, 0, 0)]]);
    const slots = encodeDmx(patch, input).slice(10, 14);
    expect([...slots]).toEqual([33, 66, 99, 0]);
    expect([...preview(patch, slots).rgb.get('f')!]).toEqual([33, 33, 33, 66, 66, 66, 99, 99, 99, 0, 0, 0]);
    const one = applyPersonality(f, mode('strike-array-4-1'), true);
    validateRig([one]);
    expect(one.optic).toBeUndefined();
    expect(encodeDmx(buildPatch([one]), colors)[10]).toBe(128);
  });

  it.each([88, 89])(
    'encodes all 20 X4 Bar cells, reversed zoom, blackout and shared intensity in %i channels',
    (count) => {
      const p = mode('x4-bar-20-' + count);
      const f = applyPersonality({ ...stage(), zoom: 7, tilt: 52.5 }, p, true);
      expect(f).toMatchObject({ ledCount: 20, kind: 'strip', profile: 'rgbw', optic: 'batten' });
      const patch = buildPatch([f]);
      const rgb = Uint8Array.from({ length: 60 }, (_, i) => (i * 53) % 128);
      rgb.set([128, 0, 0]);
      rgb.set([64, 64, 64], 57);
      const input = new Map([['f', rgb]]);
      const slots = encodeDmx(patch, input).slice(10, 10 + count);
      const first = count - 80;
      expect([...slots.slice(0, first)]).toEqual([
        191,
        255,
        255,
        128,
        ...(count === 89 ? [128] : []),
        0,
        0,
        0,
        255,
      ]);
      expect([...slots.slice(first, first + 4)]).toEqual([255, 0, 0, 0]);
      expect([...slots.slice(-4)]).toEqual([0, 0, 0, 128]);
      const view = preview(patch, slots);
      expect(view.rgb.get('f')).toEqual(rgb);
      expect(Math.abs(view.aim.get('f')!.tilt - 52.5)).toBeLessThanOrEqual(210 / 65535 / 2);
      expect(view.aim.get('f')!.zoom).toBe(7);
      const wide = encodeDmx(patch, input, false, new Map([['f', { pan: 0, tilt: 0, zoom: 50 }]])).slice(
        10,
        10 + count,
      );
      expect(wide[first - 1]).toBe(0);
      expect(preview(patch, wide).aim.get('f')!.zoom).toBe(50);
      slots[2] = 239;
      expect(preview(patch, slots).rgb.get('f')!.some(Boolean)).toBe(false);
      const dark = encodeDmx(patch, input, true).slice(10, 10 + count);
      expect([...dark.slice(0, 2)]).toEqual([191, 255]);
      expect(dark[first - 1]).toBe(255);
      expect(dark.filter(Boolean)).toHaveLength(3);
      const held = Array.from({ length: count }, (_, i) => i + 1).filter(
        (n) => patch.holdMask![(n - 1) >> 3] & (1 << ((n - 1) & 7)),
      );
      expect(held).toEqual([1, 2, first]);
      const rig = autoPatch(Array.from({ length: 6 }, (_, i) => ({ ...f, id: String(i) })));
      expect(rig[5]).toMatchObject({ dmxUniverse: 2, dmxChannel: 1 });
      const special = p.channels[first - 3];
      special.role = 'fixed';
      special.value = 255;
      expect(() => validatePersonality(p)).toThrow();
    },
  );
  it('uses grouped RGBW plates and holds only tilt on the JDC1 Mode 6 chart', () => {
    const p = mode('jdc1-easy-11');
    const f = applyPersonality({ ...stage(), tilt: 46.25, pan: -123 }, p, true);
    expect(f).toMatchObject({ kind: 'strip', optic: 'hybrid', ledCount: 1 });
    const patch = buildPatch([f]);
    const rgb = new Map([['f', Uint8Array.of(150, 65, 30)]]);
    const slots = encodeDmx(patch, rgb).slice(10, 21);
    expect([...slots]).toEqual([191, 255, 0, 0, 0, 0, 0, 120, 35, 0, 30]);
    const result = preview(patch, slots);
    expect(result.aim.get('f')!.tilt).toBeCloseTo(46.25, 2);
    expect(result.rgb.get('f')).toEqual(rgb.get('f'));
    expect([...encodeDmx(patch, rgb, true).slice(10, 21)]).toEqual([191, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect([...patch.holdMask!]).toEqual([3, ...Array(63).fill(0)]);
    for (const level of [0, 1, 127, 255]) {
      const monochrome = new Map([['f', Uint8Array.of(level, level, level)]]);
      expect([...encodeDmx(patch, monochrome).slice(12, 21)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, level]);
    }
    for (let i = 2; i < 7; i++) {
      const changed = structuredClone(p);
      changed.channels[i] = { ...changed.channels[i], role: 'fixed', value: 255 };
      expect(() => validatePersonality(changed)).toThrow(/Factory assignment/);
    }
    expect(buildPatch([{ ...f, dmxChannel: 503 }]).valid).toBe(false);
  });
  it.each(['strike-array-4-4', 'x4-bar-20-88', 'x4-bar-20-89', 'jdc1-easy-11'])(
    'preserves physical strip optics on %s through CSV and MVR',
    (id) => {
      const f = applyPersonality({ ...stage(), rotation: 90 }, mode(id), true);
      const venue = { width: 20, height: 10, depth: 5 };
      for (const fixtures of [importCsv(exportCsv([f])), importMvr(exportMvr([f], venue), venue).fixtures]) {
        expect(fixtures[0]).toMatchObject({ optic: f.optic, personality: f.personality, rotation: 90 });
        expect(buildPatch(fixtures).valid).toBe(true);
      }
      expect(buildPatch([{ ...f, optic: undefined }]).valid).toBe(false);
    },
  );
  it.each([90, -90])(
    'reverses the tilt-only X4 motor transform at %i° roll in read-only preview',
    (rotation) => {
      const f = applyPersonality({ ...stage(), rotation, tilt: -25 }, mode('x4-bar-20-88'), true);
      const patch = buildPatch([f]);
      const slots = encodeDmx(patch, new Map(), false, new Map([['f', { pan: 0, tilt: 30 }]])).slice(10, 98);
      const aim = preview(patch, slots).aim.get('f')!;
      expect(aim.pan).toBeCloseTo(30 * Math.sign(rotation), 2);
      expect(aim.tilt).toBe(f.tilt);
    },
  );
  it('preserves non-adjacent imported fine lens channels and rejects missing coarse companions', () => {
    const [p] = importOfl(
      JSON.stringify({
        name: 'Lens',
        manufacturer: { name: 'Test' },
        availableChannels: {
          Dim: { capability: { type: 'Intensity' } },
          Z: { capability: { type: 'Zoom' }, fineChannelAliases: ['Zf'] },
          F: { capability: { type: 'Focus' }, fineChannelAliases: ['Ff'] },
        },
        modes: [{ name: 'Fine', channels: ['Dim', 'Zf', 'F', 'Z', 'Ff'] }],
      }),
    );
    expect(p.channels.map((c) => c.role)).toEqual(['dimmer', 'zoomFine', 'focus', 'zoom', 'focusFine']);
    validatePersonality(p);
    p.channels[3].role = 'off';
    expect(() => validatePersonality(p)).toThrow(/coarse zoom/);
  });
});
