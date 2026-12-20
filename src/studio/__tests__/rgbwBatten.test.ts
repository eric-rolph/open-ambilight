import { expect, it } from 'vitest';
import { paintConsole, prepareReceiver } from '../consoleInput';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality, type Channel, type Personality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';

function rig(mode: Personality) {
  const show = createShow('blank');
  const f = applyPersonality(fixture('strip', 'rim', .5, .5, .5, {
    id: 'bar', dmxChannel: 513 - mode.channels.length,
  }), mode, true);
  show.fixtures = [f];
  show.master = show.levels.rim = 1;
  const patch = buildPatch(show.fixtures);
  expect(patch.valid).toBe(true);
  const frame = prepareReceiver(patch);
  const reception = (slots: Uint8Array) => {
    const records = new Map([[1, { slots, expires: 10 }]]);
    paintConsole(frame, { records }, 0, patch, show);
    return frame.rgb.get('bar')!;
  };
  return { show, patch, f, reception };
}

function cells(prefix: Channel[] = []): Personality {
  return {
    manufacturer: 'Lab', name: 'Batten', mode: 'Two cells', cells: 2, panRange: 1, tiltRange: 1,
    channels: [...prefix, ...[1, 2].flatMap(cell =>
      (['red', 'green', 'blue', 'white'] as const).map(role => ({ name: role, role, cell })))],
  };
}

it.each(['x4-bar-20-88', 'x4-bar-20-89'])('preserves every %s slot, including shared controls on dark frames', key => {
  const { patch, f, reception } = rig(touringModes().find(m => m.catalog === key)!);
  const plain = buildPatch([f]);
  delete plain.rows[0].custom!.rgbwStart;
  expect(patch.rows[0].custom!.rgbwStart).toBe(key.endsWith('89') ? 9 : 8);
  const rgb = new Uint8Array(60);
  const colors = new Map([['bar', rgb]]);
  const aim = new Map([['bar', { pan: 0, tilt: 41, zoom: 22 }]]);
  let packet: Uint8Array<ArrayBuffer> | undefined;
  for (let peak = 0; peak <= 255; peak++) {
    for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 23 + peak) % (peak + 1);
    packet = encodeDmx(patch, colors, false, aim, packet);
    const expected = encodeDmx(plain, colors, false, aim);
    if (packet.length !== expected.length || packet.some((n, i) => n !== expected[i]))
      throw Error('Changed byte at master ' + peak);
    // The four bytes are quantized independently before the common dimmer.
    const decoded = reception(packet.subarray(10, 522));
    const reference = rgb.map((_, i) => {
      const base = 442 + 4 * Math.floor(i / 3);
      return Math.round(Math.min(255, packet![base + i % 3] + packet![base + 3]) * peak / 255);
    });
    expect(decoded).toEqual(reference);
    expect(decoded.every((v, i) => Math.abs(v - rgb[i]) <= 1)).toBe(true);
  }
  expect(reception(packet!.subarray(10, 521)).some(Boolean)).toBe(false);
  for (const [blackout, image] of [[true, colors], [false, new Map()], [false, new Map([['bar', rgb.slice(3)]])]] as const) {
    packet = encodeDmx(patch, image, blackout, aim, packet);
    expect(packet).toEqual(encodeDmx(plain, image, blackout, aim));
    expect(packet.slice(442, 522).some(Boolean)).toBe(false);
  }
});

it('accepts a zero-offset RGBW run and saturates external white before applying fractional gain', () => {
  const { patch, show, reception } = rig(cells());
  expect(patch.rows[0].custom!.rgbwStart).toBe(0);
  const colors = new Map([['bar', new Uint8Array([71, 10, 54, 200, 128, 125])]]);
  const packet = encodeDmx(patch, colors);
  expect([...packet.slice(514, 522)]).toEqual([61, 0, 44, 10, 75, 3, 0, 125]);
  packet[521] = 242;
  show.master = .5;
  expect([...reception(packet.subarray(10, 522))]).toEqual([36, 5, 27, 128, 123, 121]);
});

it('keeps a subtractive master and a closed shutter ahead of local RGBW on external frames', () => {
  const { reception } = rig(cells([
    { name: 'Master', role: 'dimmer' }, { name: 'Cyan', role: 'cyan' },
    { name: 'Open', role: 'shutterOpen', value: 255 },
  ]));
  const slots = new Uint8Array(512);
  slots.set([255, 95, 255, 1, 2, 3, 7, 4, 5, 6, 11], 501);
  expect([...reception(slots)]).toEqual([167, 255, 255, 171, 255, 255]);
  slots[503] = 0;
  expect(reception(slots).some(Boolean)).toBe(false);
});

it('keeps per-cell dimmers, fine channels and swapped assignments out of the compact map', () => {
  for (const role of ['dimmer', 'redFine'] as const) {
    const { patch, reception } = rig(cells([{ role, cell: 1, name: 'Trim' }]));
    expect(patch.rows[0].custom!.rgbwStart).toBeUndefined();
    const slots = new Uint8Array(512);
    slots.set([255, 0, 20, 10, 0, 2, 5, 7, 3], 503);
    if (role === 'dimmer') slots[503] = 128;
    expect([...reception(slots)]).toEqual(role === 'dimmer' ? [0, 10, 5, 5, 8, 10] : [1, 20, 10, 5, 8, 10]);
  }
  const mode = cells();
  [mode.channels[1], mode.channels[4]] = [mode.channels[4], mode.channels[1]];
  const { patch, reception } = rig(mode);
  expect(patch.rows[0].custom!.rgbwStart).toBeUndefined();
  // The console preview must decode the physical slots independently.
  patch.rows[0].custom!.rgbwStart = 0;
  const slots = new Uint8Array(512);
  slots.set([8, 5, 12, 1, 9, 22, 20, 3], 504);
  expect([...reception(slots)]).toEqual([9, 10, 13, 8, 25, 23]);
});
