import { describe, expect, it } from 'vitest';
import { beamByte, beamControls, beamDefaults, beamLevel, fitBeam } from '../beamControl';
import { paintConsole } from '../consoleInput';
import type { Aim } from '../heads';
import type { Show } from '../model';
import { buildPatch, encodeDmx, type Patch } from '../patch';
import { applyPersonality, validatePersonality, type Personality } from '../personalities';
import { fixture } from '../presets';
import { touringModes } from '../touring';

const custom = (): Personality => ({
  name: 'Variable beam',
  manufacturer: 'Test',
  mode: 'Static',
  cells: 1,
  panRange: 540,
  tiltRange: 270,
  channels: [
    { name: 'Steady', role: 'shutterOpen', value: 22 },
    { name: 'Dimmer', role: 'dimmer' },
    { name: 'Iris', role: 'iris', range: [0, 200, 1, 0.16] },
    { name: 'Frost', role: 'frost', range: [12, 212, 0, 1] },
  ],
});
const light = (mode: Personality) =>
  applyPersonality({ ...fixture('spot', 'center'), id: 'key' }, mode, true);
const rgb = (level = 170) => new Map([['key', Uint8Array.of(level, level, level)]]);
const aim = (iris?: number, frost?: number) => new Map([['key', { pan: 0, tilt: 0, iris, frost }]]);
const slots = (packet: Uint8Array) => packet.slice(10, 522);
function consoleFrame(patch: Patch, data: Uint8Array) {
  const records = new Map([[1, { slots: data, expires: 100 }]]);
  const frame = paintConsole(
    { rgb: new Map(), aim: new Map() },
    { protocol: 'sACN', start: 1, records },
    0,
    patch,
    { master: 1, levels: { center: 1 } } as Show,
  );
  return { aim: frame.aim.get('key')!, rgb: [...frame.rgb.get('key')!] };
}
const held = (patch: Patch, slot: number) => !!(patch.holdMask![(slot - 1) >> 3] & (1 << ((slot - 1) & 7)));

describe('beam channels on the wire and in console preview', () => {
  it('holds only mechanics across a mask boundary and closes the shutter on silence, mute and blackout', () => {
    const rig = { ...light(custom()), dmxChannel: 7 };
    const patch = buildPatch([rig]);
    const target = aim(0.58, 0.75);
    const live = encodeDmx(patch, rgb(), false, target);
    expect([...slots(live).slice(6, 10)]).toEqual([22, 170, 100, 162]);
    const expected = new Uint8Array(64);
    expected[1] = 3; // Slots 9 and 10, with shutter and dimmer excluded.
    expect(patch.holdMask).toEqual(expected);
    expect(live.slice(-64)).toEqual(expected);
    for (const [colors, blackout] of [
      [rgb(0), false],
      [new Map(), false],
      [rgb(), true],
    ] as const) {
      const dark = encodeDmx(patch, colors, blackout, target, live);
      expect([...slots(dark).slice(6, 10)]).toEqual([0, 0, 100, 162]);
    }
    const muted = buildPatch([{ ...rig, enabled: false }]);
    expect(slots(encodeDmx(muted, rgb()))).toEqual(new Uint8Array(512));
    expect([...slots(encodeDmx(muted, rgb(), false, target)).slice(6, 10)]).toEqual([0, 0, 100, 162]);
  });

  it('clamps the aperture and diffusion to their physical intervals without sending adjacent effect bytes', () => {
    const mode = custom();
    const patch = buildPatch([light(mode)]);
    const [iris, frost] = beamControls(mode);
    expect([...slots(encodeDmx(patch, rgb())).slice(0, 4)]).toEqual([22, 170, 0, 12]);
    for (const [map, lo, hi] of [
      [iris, 0, 200],
      [frost, 12, 212],
    ] as const) {
      for (let value = 0; value <= 255; ++value) {
        const n = beamLevel(map, value);
        if (value < lo || value > hi) expect(n).toBeUndefined();
        else expect(beamByte(map, n!)).toBe(value);
      }
    }
    expect(fitBeam(mode, { pan: 0, tilt: 0, iris: 0, frost: 1.1 }).iris).toBeCloseTo(0.16);
    expect([...slots(encodeDmx(patch, rgb(1), false, aim(-1, 2))).slice(0, 4)]).toEqual([22, 1, 200, 212]);
    expect([...slots(encodeDmx(patch, rgb(), false, aim(2, -1))).slice(0, 4)]).toEqual([22, 170, 0, 12]);
  });

  it('previews only the reviewed shutter byte, while optics remain readable in the dark', () => {
    const patch = buildPatch([light(custom())]);
    const values = Uint8Array.of(22, 200, 100, 162);
    const frame = consoleFrame(patch, values);
    expect(frame.rgb).toEqual([200, 200, 200]);
    expect(frame.aim.iris).toBeCloseTo(0.58);
    expect(frame.aim.frost).toBeCloseTo(0.75);
    for (const other of [0, 1, 21, 23, 64, 255]) {
      values[0] = other;
      const closed = consoleFrame(patch, values);
      expect(closed.rgb).toEqual([0, 0, 0]);
      expect(closed.aim.iris).toBeCloseTo(0.58);
    }
    for (const [iris, frost] of [
      [201, 11],
      [255, 213],
    ]) {
      const unknown = consoleFrame(patch, Uint8Array.of(22, 200, iris, frost));
      expect(unknown.aim.iris).toBeUndefined();
      expect(unknown.aim.frost).toBeUndefined();
    }
    expect(consoleFrame(patch, Uint8Array.of(22, 200, 100)).rgb).toEqual([0, 0, 0]);
  });

  it('blocks missing, duplicated or malformed assignments before encoding', () => {
    for (const value of [undefined, 0, 256, 1.5, NaN]) {
      const p = custom();
      p.channels[0].value = value;
      expect(() => validatePersonality(p)).toThrow();
    }
    for (const range of [
      undefined,
      [0, 0, 1, 0],
      [0, 256, 1, 0],
      [5, 4, 1, 0],
      [0, 200, -1, 0],
      [0, 200, 1, 1],
      [0, 200, 0, Infinity],
    ] as const) {
      const p = custom();
      p.channels[2].range = range ? [...range] : undefined;
      expect(() => validatePersonality(p)).toThrow();
    }
    const duplicated = custom();
    duplicated.channels.push({ ...duplicated.channels[0] });
    expect(() => validatePersonality(duplicated)).toThrow();
    const misplaced = custom();
    misplaced.channels[1].range = [0, 255, 0, 1];
    expect(() => validatePersonality(misplaced)).toThrow();
  });
});

// Expected bytes and one-based slot numbers are independent of the map builder.
// Catalogue, iris, primary frost and independent secondary frost (zero when absent).
const profiles = [
  ['rivale-42', 26, 31, 32],
  ['rivale-65', 37, 45, 46],
  ['lucius-43', 29, 30, 31],
  ['lucius-68', 39, 41, 42],
  ['vl3600-49', 28, 44, 0],
  ['vl3600-54', 28, 44, 0],
] as const;
describe('factory stationary iris and diffusion', () => {
  it.each([['rivale-65', 37], ['lucius-68', 39]] as const)(
    '%s resolves all stationary words and preserves saved coarse-only maps at slot %i',
    (id, iris) => {
      const mode = touringModes().find((p) => p.catalog === id)!;
      const patch = buildPatch([light(mode)]);
      expect(held(patch, iris)).toBe(true);
      expect(held(patch, iris + 1)).toBe(true);
      const map = beamControls(mode).find((m) => m.key === 'iris')!;
      for (let word = 0; word <= 65535; word++) {
        const level = beamLevel(map, word);
        if (word < 49152 ? level === undefined || beamByte(map, level) !== word : level !== undefined)
          throw Error('Invalid iris round trip at word ' + word);
      }
      const live = slots(encodeDmx(patch, rgb(), false, aim(.25)));
      expect([...live.slice(iris - 1, iris + 1)]).toEqual([143, 255]);
      for (const coarse of [192, 223, 224, 255]) {
        live[iris - 1] = coarse;
        const feedback = consoleFrame(patch, live);
        expect(feedback.aim.iris).toBeUndefined();
        expect(feedback.rgb).toEqual([0, 0, 0]);
      }
      const old = structuredClone(mode);
      old.channels[iris] = { name: 'Iris fine', role: 'off' };
      const legacy = buildPatch([light(old)]);
      expect(legacy.layoutKey).not.toBe(patch.layoutKey);
      expect(held(legacy, iris + 1)).toBe(false);
      const oldSlots = slots(encodeDmx(legacy, rgb(), false, aim(.25)));
      expect([...oldSlots.slice(iris - 1, iris + 1)]).toEqual([143, 0]);
      expect(consoleFrame(legacy, oldSlots).aim.iris).toBe(.25);
      mode.channels[iris].value = 255;
      expect(() => validatePersonality(mode)).toThrow(/Factory assignment/);
    },
  );
  it.each(profiles)(
    '%s restricts iris and frost to their documented stationary ranges and leaves other slots untouched',
    (id, iris, frost, secondary) => {
      const mode = touringModes().find((p) => p.catalog === id)!;
      const aperture = secondary ? [191, 143, 96, 48, 0] : [200, 150, 100, 50, 0];
      const fine = id === 'rivale-65' || id === 'lucius-68';
      const diffusion = secondary ? [0, 64, 128, 191, 255] : [0, 15, 23, 37];
      mode.channels[iris - 1].value = aperture[1];
      mode.channels[frost - 1].value = diffusion[2];
      if (secondary) mode.channels[secondary - 1].value = 191;
      const patch = buildPatch([light(mode)]);
      expect(patch.valid).toBe(true);
      expect(held(patch, iris)).toBe(true);
      expect(held(patch, frost)).toBe(true);
      const base = slots(encodeDmx(patch, rgb()));
      expect(base[iris - 1]).toBe(aperture[1]);
      expect(base[frost - 1]).toBe(diffusion[2]);
      if (secondary) expect(base[secondary - 1]).toBe(191);
      expect(slots(encodeDmx(patch, rgb(), false, aim(undefined, 1)))[iris - 1]).toBe(aperture[1]);
      expect(slots(encodeDmx(patch, rgb(), false, aim(1)))[frost - 1]).toBe(diffusion[2]);

      const defaults: Aim = { pan: 0, tilt: 0 };
      beamDefaults(mode, defaults);
      expect(defaults.iris).toBeCloseTo(fine ? 1 - 143 * 256 / 49151 : .25, 12);
      expect(defaults.frost).toBeCloseTo(2 / (diffusion.length - 1));
      const override: Aim = { pan: 0, tilt: 0, iris: 1, frost: 0 };
      beamDefaults(mode, override);
      expect(override).toMatchObject({ iris: 1, frost: 0 });
      const expected = base.slice();
      for (let n = 0; n <= 255; ++n) {
        const x = n / 255;
        const current = slots(encodeDmx(patch, rgb(), false, aim(x, x)));
        if (fine) {
          const word = Math.round((1 - x) * 49151);
          expected[iris - 1] = word >> 8;
          expected[iris] = word & 255;
        } else expected[iris - 1] = aperture[Math.round(x * 4)];
        expected[frost - 1] = diffusion[Math.round(x * (diffusion.length - 1))];
        const mismatch = current.findIndex((v, i) => v !== expected[i]);
        expect(mismatch, `Unexpected channel at step ${n} of the ${id} fade`).toBe(-1);
        if (n % 51 === 0) {
          const fitted = fitBeam(mode, { pan: 0, tilt: 0, iris: x, frost: x });
          const read = consoleFrame(patch, current);
          expect(read.aim.iris).toBeCloseTo(fitted.iris!);
          expect(read.aim.frost).toBeCloseTo(fitted.frost!);
          expect(read.aim.iris).toBeCloseTo(fine ? x : Math.round(x * 4) / 4);
          expect(read.aim.frost).toBeCloseTo(Math.round(x * (diffusion.length - 1)) / (diffusion.length - 1));
        }
      }
      const dark = slots(encodeDmx(patch, rgb(), true, aim(0, 1)));
      expect(dark[iris - 1]).toBe(aperture[0]);
      if (fine) expect(dark[iris]).toBe(255);
      expect(dark[frost - 1]).toBe(diffusion.at(-1));
      if (secondary) expect(dark[secondary - 1]).toBe(191);
      const unknown = base.slice();
      unknown[iris - 1] = 201;
      unknown[frost - 1] = 1;
      const read = consoleFrame(patch, unknown);
      expect(read.aim.iris).toBeUndefined();
      expect(read.aim.frost).toBeUndefined();
    },
  );
});
