/**
 * Independent one-based DMX examples from the charts in docs/touring-fixtures.md.
 * Do not calculate these offsets or expected values from the implementation.
 * The unlisted slots (including controls, programs and speeds) must stay zero.
 */
import { buildPatch, encodeDmx, type Aim } from './patch';
import { applyPersonality } from './personalities';
import { fixture } from './presets';
import { touringModes } from './touring';

type Slots = Record<number, number | number[]>;
interface Vector {
  width: number;
  aim: Aim;
  rgb: number[];
  held: Slots;
  light: Slots;
}

const rgb = [120, 80, 40];
const zones = [...rgb, 0, 120, 0, 0, 0, 80, 40, 40, 40, 80, 40, 120];
// Native master = 120. Extract shared white and divide each zone by master once.
const mix = [170, 85, 0, 85];
const zoneMix = [...mix, 0, 255, 0, 0, 0, 0, 170, 0, 0, 0, 0, 85, 85, 0, 170, 85];
const fine = (bytes: number[]) => bytes.flatMap((b) => [b, b]);
const fourTimes = (bytes: number[]) => [...bytes, ...bytes, ...bytes, ...bytes];
const level = [120, 120];
// Three quarters pan, one quarter tilt, one quarter focus, full zoom travel.
// Exercise both ends of the framing module, including nonzero LSBs.
const axes = [191, 255, 64, 0];
const lens = [255, 255];
const focus = [64, 0];
const native = { blade1a: 0.25, blade4b: 0.75, moduleturn: -0.5 };
const rivale: Aim = { pan: 135, tilt: -67.5, focusDistance: 0.25, zoom: 52, native };
const lucius: Aim = { ...rivale, tilt: -62.5, zoom: 50 };
const vl: Aim = { ...rivale, zoom: 50 };
const vlHolds: Slots = {
  3: axes,
  7: focus,
  9: lens,
  21: [127, 255],
  25: [127, 255],
  29: 64,
  36: [191, 64],
  39: [127, 255],
  42: [127, 255],
};
const vlLight: Slots = { 1: level, 12: [170, 85] };
const bar: Aim = { pan: 0, tilt: -52.5, zoom: 7 };
const wash: Aim = { pan: 135, tilt: -57.5, zoom: 35.2 };
const dim = { 6: [120, 120, 22] };
const washCtc = { 1: axes, 9: 96 };

const vectors: Record<string, Vector> = {
  'rivale-42': {
    width: 42,
    aim: rivale,
    rgb,
    held: { 1: axes, 10: lens, 12: focus, 33: 64, 40: [191, 64] },
    light: { 7: 15, 8: level, 17: [85, 170] },
  },
  'rivale-65': {
    width: 65,
    aim: { ...rivale, iris: 0.25 },
    rgb,
    held: { 1: axes, 11: lens, 13: focus, 37: [143, 255], 47: focus, 61: [191, 255, 64, 0] },
    light: { 8: 15, 9: level, 21: [85, 85, 170, 170] },
  },
  'lucius-43': {
    width: 43,
    aim: lucius,
    rgb,
    held: { 1: axes, 21: focus, 23: lens, 34: 64, 41: [191, 64] },
    light: { 6: [85, 170], 25: 50, 26: level },
  },
  'lucius-68': {
    width: 68,
    aim: { ...lucius, iris: 0.125 },
    rgb,
    held: { 1: axes, 29: focus, 31: lens, 39: [167, 255], 47: focus, 61: [191, 255, 63, 128] },
    light: { 7: [85, 85, 170, 170], 35: 50, 36: level },
  },
  'vl3600-49': { width: 49, aim: vl, rgb, held: vlHolds, light: vlLight },
  'vl3600-54': {
    width: 54,
    aim: vl,
    rgb,
    held: { ...vlHolds, 48: [255, 255, 255, 255, 255] },
    light: vlLight,
  },
  'strike-array-4-1': { width: 1, aim: bar, rgb, held: {}, light: { 1: 120 } },
  'strike-array-4-4': {
    width: 4,
    aim: bar,
    rgb: [40, 0, 0, 0, 80, 0, 0, 0, 120, 0, 0, 0],
    held: {},
    light: { 1: [40, 80, 120, 0] },
  },
  'jdc1-easy-11': {
    width: 11,
    aim: { pan: 0, tilt: -46.25 },
    rgb,
    held: { 1: 64 },
    light: { 8: [80, 40, 0, 40] },
  },
  'x4-bar-20-88': {
    width: 88,
    aim: bar,
    rgb: fourTimes(zones),
    held: { 1: 64, 8: 255 },
    light: { 3: [255, 120], 9: fourTimes(zoneMix) },
  },
  'x4-bar-20-89': {
    width: 89,
    aim: bar,
    rgb: fourTimes(zones),
    held: { 1: 64, 9: 255 },
    light: { 3: [255, 120, 120], 10: fourTimes(zoneMix) },
  },
  'rogue-r2x-wash-15': { width: 15, aim: wash, rgb, held: { 1: axes, 14: 255 }, light: { ...dim, 9: mix } },
  'rogue-r2x-wash-17': {
    width: 17,
    aim: wash,
    rgb,
    held: { 1: axes, 16: 255 },
    light: { 6: [120, 22], 8: mix },
  },
  'rogue-r2x-wash-22': {
    width: 22,
    aim: wash,
    rgb,
    held: { 1: axes, 21: 255 },
    light: { ...dim, 9: fine(mix) },
  },
  'rogue-r2x-wash-23': {
    width: 23,
    aim: wash,
    rgb,
    held: { ...washCtc, 22: 255 },
    light: { ...dim, 10: fine(mix) },
  },
  'rogue-r2x-wash-33': {
    width: 33,
    aim: wash,
    rgb: zones,
    held: { 1: axes, 32: 255 },
    light: { 6: [120, 22], 8: zoneMix },
  },
  'rogue-r2x-wash-33-ms': {
    width: 33,
    aim: wash,
    rgb: zones,
    held: { 1: axes, 12: 255 },
    light: { 6: [120, 22], 14: zoneMix },
  },
  'rogue-r2x-wash-54': {
    width: 54,
    aim: wash,
    rgb: zones,
    held: { 1: axes, 53: 255 },
    light: { ...dim, 9: fine(zoneMix) },
  },
  'rogue-r2x-wash-54-ms': {
    width: 54,
    aim: wash,
    rgb: zones,
    held: { 1: axes, 13: 255 },
    light: { ...dim, 15: fine(zoneMix) },
  },
  'rogue-r2x-wash-55': {
    width: 55,
    aim: wash,
    rgb: zones,
    held: { ...washCtc, 54: 255 },
    light: { ...dim, 10: fine(zoneMix) },
  },
  'rogue-r2x-wash-56': {
    width: 56,
    aim: wash,
    rgb: zones,
    held: { 1: axes, 55: 255 },
    light: { ...dim, 9: fine(zoneMix) },
  },
};

export function runTouringVectors(encode: typeof encodeDmx = encodeDmx) {
  const profiles = new Map(touringModes().map((p) => [p.catalog!, p]));
  const ids = new Set([...Object.keys(vectors), ...profiles.keys()]);
  return Array.from(ids, (mode) => {
    const p = profiles.get(mode);
    const label = p ? [p.manufacturer, p.name, p.mode].join(' ') : mode;
    const mismatches: string[] = [];
    let checks = 0;
    try {
      if (!p) throw Error('Missing factory profile');
      if (!Object.hasOwn(vectors, mode)) throw Error('Missing independent wire example');
      const { width, aim, rgb, held, light } = vectors[mode];
      if (p.channels.length !== width || p.cells * 3 !== rgb.length)
        throw Error('Unexpected channel or cell count');
      // Exercise an exact fit at the boundary between the last slot and the OAD2 hold mask.
      const unit = fixture('spot', 'truss', 0.5, 0.2, 0.5, {
        id: 'sample',
        dmxChannel: 513 - width,
        dmxUniverse: 1,
      });
      const patch = buildPatch([applyPersonality(unit, p, true)]);
      const colors = new Map([[unit.id, Uint8Array.from(rgb)]]);
      const aims = new Map([[unit.id, aim]]);
      let frame: Uint8Array<ArrayBuffer> | undefined;
      for (const state of ['lit', 'blackout', 'missing', 'restore']) {
        const live = state === 'lit' || state === 'restore';
        const expected = new Uint8Array(512);
        for (const [slot, value] of Object.entries(live ? { ...held, ...light } : held)) {
          expected.set(typeof value === 'number' ? [value] : value, 511 - width + Number(slot));
        }
        frame = encode(patch, state === 'missing' ? new Map() : colors, state === 'blackout', aims, frame);
        if (
          frame.length !== 586 ||
          new DataView(frame.buffer, frame.byteOffset).getUint32(0) !== 0x4f414432 ||
          frame[4] !== 0 ||
          frame[5] !== 1 ||
          frame[6] !== 0 ||
          frame[7] !== 0 ||
          frame[8] !== 0 ||
          frame[9] !== 1
        )
          throw Error('Expected one OAD2 universe at U1');
        for (let i = 0; i < 512; i++) {
          checks++;
          if (frame[i + 10] !== expected[i] && mismatches.length < 8) {
            const slot = i + 1 - (512 - width);
            mismatches.push(
              `${state} U1.${i + 1} (${slot > 0 ? 'slot ' + slot : 'unpatched'}) expected ${expected[i]}, got ${frame[i + 10]}`,
            );
          }
        }
      }
    } catch (e) {
      mismatches.push(e instanceof Error ? e.message : String(e));
    }
    return { mode, label, checks, mismatches };
  });
}
