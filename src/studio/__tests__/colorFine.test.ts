import { describe, expect, it } from 'vitest';
import { paintConsole } from '../consoleInput';
import type { Show } from '../model';
import { buildPatch, encodeDmx, type Patch } from '../patch';
import {
  applyPersonality,
  validatePersonality,
  type Channel,
  type ChannelRole,
  type Personality,
} from '../personalities';
import { fixture } from '../presets';

const slots = (cell: number | undefined, ...roles: ChannelRole[]): Channel[] =>
  roles.map((role) => ({ name: role, role, cell }));
const mode = (...channels: Channel[]): Personality => ({
  manufacturer: 'Test',
  name: 'Bar',
  mode: 'Mixed resolution',
  cells: Math.max(1, ...channels.map((ch) => ch.cell ?? 0)),
  panRange: 540,
  tiltRange: 270,
  channels,
});
const patchFor = (...channels: Channel[]) =>
  buildPatch([applyPersonality(fixture('spot', 'center'), mode(...channels), true)]);
const colors = (patch: Patch, ...values: number[]) =>
  new Map([[patch.rows[0].id, Uint8Array.from(values)]]);
function preview(patch: Patch, data: number[]) {
  const records = new Map([[1, { slots: Uint8Array.from(data), expires: 100 }]]);
  const frame = paintConsole(
    { rgb: new Map(), aim: new Map() },
    { protocol: 'Art-Net', start: 0, records },
    0,
    patch,
    { master: 1, levels: { center: 1 } } as Show,
  );
  return [...frame.rgb.get(patch.rows[0].id)!];
}

describe('16-bit additive color and intensity', () => {
  it('expands source bytes by 257 with the full 0–65535 range', () => {
    const patch = patchFor(...slots(undefined, 'red', 'green', 'blue', 'blueFine', 'greenFine', 'redFine'));
    const output = encodeDmx(patch, colors(patch, 0, 127, 255));
    expect([...output.slice(10, 16)]).toEqual([0, 127, 255, 255, 127, 0]);
  });

  it('encodes normalized RGBW before rounding, including nonadjacent and reversed fine slots', () => {
    const patch = patchFor(
      ...slots(undefined, 'whiteFine', 'dimmer', 'red', 'green', 'blue', 'white'),
      ...slots(undefined, 'blueFine', 'greenFine', 'redFine', 'dimmerFine'),
    );
    const input = colors(patch, 60, 30, 10);
    const output = encodeDmx(patch, input);
    const bytes = [...output.slice(10, 20)];
    // White is 1/6 (0x2aab), red is 5/6 (0xd555), green is 1/3 (0x5555).
    expect(bytes).toEqual([171, 60, 213, 85, 0, 42, 0, 85, 85, 60]);
    expect(preview(patch, bytes)).toEqual([60, 30, 10]);
    const dark = encodeDmx(patch, input, true, undefined, output);
    expect(dark.slice(10, 20)).toEqual(new Uint8Array(10));
    expect(patch.holdMask).toEqual(new Uint8Array(64));
  });

  it('separates white independently for each RGBW cell and keeps dark cells at zero', () => {
    const cells = [1, 2, 3].flatMap((cell) =>
      slots(cell, 'red', 'redFine', 'green', 'greenFine', 'blue', 'blueFine', 'white', 'whiteFine'),
    );
    const patch = patchFor(...cells);
    const rgb = [31, 34, 98, 0, 0, 0, 255, 255, 255];
    const bytes = [...encodeDmx(patch, colors(patch, ...rgb)).slice(10, 34)];
    expect(bytes).toEqual([
      0, 0, 3, 3, 67, 67, 31, 31,
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 255, 255,
    ]);
    expect(preview(patch, bytes)).toEqual(rgb);
  });

  it('pairs each cell independently and applies local and master dimmers exactly once', () => {
    const patch = patchFor(
      ...slots(undefined, 'dimmer', 'dimmerFine'),
      ...slots(1, 'dimmer', 'red', 'green', 'blue'),
      ...slots(2, 'dimmerFine', 'red', 'green', 'blue', 'redFine', 'greenFine', 'blueFine', 'dimmer'),
    );
    const rgb = [60, 10, 0, 10, 5, 0];
    const bytes = [...encodeDmx(patch, colors(patch, ...rgb)).slice(10, 24)];
    expect(bytes).toEqual([60, 60, 255, 255, 43, 0, 171, 255, 128, 0, 255, 0, 0, 42]);
    expect(preview(patch, bytes)).toEqual(rgb);
  });

  it('mixes fractional white and color before rounding and keeps local 8-bit controls independent', () => {
    const patch = patchFor(
      ...slots(undefined, 'red', 'redFine', 'green', 'greenFine', 'blue', 'blueFine'),
      ...slots(1, 'white', 'whiteFine'),
      ...slots(2, 'red'),
    );
    expect(preview(patch, [0, 255, 0, 100, 0, 255, 0, 100, 7])).toEqual([1, 1, 1, 7, 0, 1]);
  });

  it('uses the low byte of a cell dimmer even without a master', () => {
    const patch = patchFor(...slots(1, 'dimmerFine', 'dimmer'), ...slots(2, 'dimmer'));
    expect(preview(patch, [255, 0, 128])).toEqual([1, 1, 1, 128, 128, 128]);
    expect([...encodeDmx(patch, colors(patch, 42, 19, 0, 0, 255, 41)).slice(10, 13)]).toEqual([42, 42, 255]);
  });

  it.each(['red', 'green', 'blue', 'white', 'dimmer'] as const)(
    'requires a matching %s coarse channel on the same cell or master',
    (role) => {
      const fine = `${role}Fine` as const;
      for (const p of [
        mode(...slots(1, role), ...slots(2, fine)),
        mode(...slots(undefined, role), ...slots(1, fine)),
        mode(...slots(1, role), ...slots(undefined, fine)),
      ])
        expect(() => validatePersonality(p)).toThrow(/coarse/);
      expect(() => validatePersonality(mode(...slots(1, role, fine, fine)))).toThrow(/duplicate/i);
    },
  );
});
