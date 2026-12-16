import { describe, expect, it } from 'vitest';
import { paintConsole } from '../consoleInput';
import type { Frame } from '../engine';
import { buildPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { pixelDecoder } from '../pixelDecoder';
import { createShow, fixture } from '../presets';

function input(cells: 8 | 64) {
  const show = createShow('blank');
  show.master = show.levels.center = 1;
  const first = 512 - cells * 3;
  const unit = applyPersonality(
    { ...fixture('matrix', 'center'), dmxChannel: first + 1, dmxUniverse: 7 },
    pixelDecoder(cells), true,
  );
  show.fixtures = [unit];
  // A receiver can be passed an offset view into a larger transport packet.
  const slots = new Uint8Array(540).subarray(14, 526).fill(255);
  const pixels = Uint8Array.from({ length: 3 * cells }, (_, i) => (i * 73 + 1) % 256);
  slots.set(pixels, first);
  const record = { slots, expires: 100 };
  const rx = { records: new Map([[7, record]]) };
  const frame: Frame = { rgb: new Map(), aim: new Map() };
  const patch = buildPatch([unit]);
  return { show, unit, pixels, record, rx, frame, patch };
}

describe('console decoder plans', () => {
  it.each([8, 64] as const)('reads %i cells through slot 512 and applies the current faders', (cells) => {
    const { show, unit, pixels, record, rx, frame, patch } = input(cells);
    const original = record.slots.slice();
    for (const [master, group] of [[1, 1], [0.5, 1], [0.72, 0.49], [0, 1], [1, 1]]) {
      show.master = master;
      show.levels.center = group;
      paintConsole(frame, rx, 0, patch, show);
      const gain = (master * group * 255) / 255;
      expect(frame.rgb.get(unit.id)).toEqual(pixels.map(x => Math.round(x * gain)));
    }
    expect(record.slots).toEqual(original);
    record.slots.fill(0);
    expect(frame.rgb.get(unit.id)).toEqual(pixels);
  });

  it('clears the entire segment if incomplete, expired, blacked out, or excluded by a solo', () => {
    const { show, unit, pixels, record, rx, frame, patch } = input(8);
    const unresolved = new Map<string, string>();
    const dark = new Uint8Array(pixels.length);
    const restore = () => {
      paintConsole(frame, rx, 0, patch, show, false, undefined, unresolved);
      expect(frame.rgb.get(unit.id)).toEqual(pixels);
      expect(unresolved.size).toBe(0);
    };
    restore();
    const full = record.slots;
    record.slots = full.subarray(0, 511);
    paintConsole(frame, rx, 0, patch, show, false, undefined, unresolved);
    expect(unresolved.get(unit.id)).toBe('Incomplete channel map');
    expect(frame.rgb.get(unit.id)).toEqual(dark);
    record.slots = full;
    restore();
    paintConsole(frame, rx, record.expires, patch, show);
    expect(frame.rgb.get(unit.id)).toEqual(dark);
    restore();
    paintConsole(frame, rx, 0, patch, show, true);
    expect(frame.rgb.get(unit.id)).toEqual(dark);
    restore();
    paintConsole(frame, rx, 0, patch, show, false, 'floor');
    expect(frame.rgb.get(unit.id)).toEqual(dark);
  });

  it('recompiles swapped channels only on repatch and ignores a wrong encoder shortcut', () => {
    const { show, unit, pixels, rx, frame, patch } = input(8);
    const read = (active: typeof patch) => paintConsole(frame, rx, 0, active, show).rgb.get(unit.id);
    expect(read(patch)).toEqual(pixels);
    const channels = unit.personality!.channels;
    [channels[0], channels[23]] = [channels[23], channels[0]];
    expect(read(patch)).toEqual(pixels);
    const edited = buildPatch([unit]);
    expect(edited.rows[0].custom!.packedRgb).toBe(false);
    edited.rows[0].custom!.packedRgb = true;
    const swapped = pixels.slice();
    [swapped[0], swapped[23]] = [pixels[23], pixels[0]];
    expect(read(edited)).toEqual(swapped);
    expect(read(patch)).toEqual(pixels);
  });

  it('discards a cached zoom calibration on repatch without changing an earlier preview', () => {
    const { show, unit, rx, frame } = input(8);
    unit.dmxChannel--;
    unit.personality!.channels.unshift({ name: 'Beam', role: 'zoom', range: [0, 255, 6, 48] });
    const oldPatch = buildPatch([unit]);
    const read = (patch: typeof oldPatch) => paintConsole(frame, rx, 0, patch, show).aim.get(unit.id)!.zoom;
    expect(read(oldPatch)).toBe(48);
    unit.personality!.channels[0].range = [0, 255, 54, 8];
    expect(read(buildPatch([unit]))).toBe(8);
    expect(read(oldPatch)).toBe(48);
  });
});
