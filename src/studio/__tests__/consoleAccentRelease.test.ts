import { describe, expect, it } from 'vitest';
import { paintConsole } from '../consoleInput';
import type { Frame } from '../engine';
import { buildPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';

function receiver() {
  const show = createShow('blank');
  show.master = show.levels.truss = 1;
  const modes = touringModes();
  show.fixtures = ['ayrton-cobra-39', 'jdc1-normal-23'].map((key, i) => {
    const unit = fixture('moving_head', 'truss');
    unit.id = i ? 'tube' : 'spin';
    unit.dmxUniverse = i + 1;
    return applyPersonality(unit, modes.find(m => m.catalog === key)!, true);
  });
  const patch = buildPatch(show.fixtures);
  const frame: Frame = { rgb: new Map(), aim: new Map() };
  // Simulate a desk independently of the Studio encoder. Cobra channels 6–10
  // drive both rotations, strobe and dimmer. JDC1 channels 3–7 control the
  // plates, flash duration and rate, and the white tube.
  const cobra = new Uint8Array(39);
  cobra.set([159, 225, 58, 255, 255], 5);
  const jdc = new Uint8Array(23);
  jdc.set([255, 92, 132, 0, 184], 2);
  jdc[11] = 255;
  const records = new Map([[1, { slots: cobra, expires: 100 }], [2, { slots: jdc, expires: 100 }]]);
  const paint = (now = 0, blackout = false) => paintConsole(frame, { records }, now, patch, show, blackout);
  paint();
  expect(frame.aim.get('spin')).toMatchObject({ panSpin: 31 / 61, tiltSpin: -31 / 61, strobe: { rate: 13 } });
  expect(frame.aim.get('tube')).toMatchObject({ strobeTube: 184 / 255, strobe: { duty: 92 / 255 } });
  return { frame, paint, records, cobra, jdc, show };
}

function expectReleased(frame: Frame) {
  for (const id of ['spin', 'tube']) {
    const aim = frame.aim.get(id)!;
    expect(aim.panSpin).toBeUndefined();
    expect(aim.tiltSpin).toBeUndefined();
    expect(aim.strobe).toBeUndefined();
    expect(aim.strobeTube).toBeUndefined();
  }
}

describe('console preview on a reused frame', () => {
  it('honors a console open shutter even when the fixture has a saved flash', () => {
    const { frame, paint, cobra, show } = receiver();
    const head = show.fixtures[0];
    head.strobe = { mode: 'random', rate: 12 };
    cobra[7] = 15;
    paint();
    // The stage falls back to the fixture setting for an unassigned shutter.
    expect(frame.aim.get(head.id)?.strobe ?? head.strobe).toMatchObject({ mode: 'open', rate: 0 });
    expect(head.strobe).toEqual({ mode: 'random', rate: 12 });
  });

  it('stops each axis and releases the two shutters and tube independently while the lights stay on', () => {
    const { frame, paint, cobra, jdc } = receiver();
    cobra[5] = 0;
    jdc[6] = 0;
    paint();
    expect(frame.aim.get('spin')?.panSpin).toBeUndefined();
    expect(frame.aim.get('spin')?.tiltSpin).toBe(-31 / 61);
    expect(frame.aim.get('tube')?.strobeTube).toBeUndefined();
    expect(frame.aim.get('tube')?.strobe?.duty).toBe(92 / 255);
    cobra.set([0, 15], 6);
    jdc[4] = 255;
    jdc[6] = 100;
    paint();
    expect(frame.aim.get('tube')?.strobe).toBeUndefined();
    expect(frame.aim.get('tube')?.strobeTube).toBe(100 / 255);
    jdc[6] = 0;
    expectReleased(paint());
    expect([...frame.rgb.get('spin')!]).toEqual([255, 255, 255]);
    expect([...frame.rgb.get('tube')!]).toEqual([255, 0, 0]);
  });

  it.each(['all zero', 'lost', 'truncated', 'expired', 'blackout'])('clears the last active packet on %s', reason => {
    const { frame, paint, records } = receiver();
    if (reason === 'lost') records.clear();
    for (const record of records.values()) {
      if (reason === 'all zero') record.slots.fill(0);
      if (reason === 'truncated') record.slots = record.slots.subarray(0, 3);
    }
    expectReleased(paint(reason === 'expired' ? 100 : 1, reason === 'blackout'));
    for (const rgb of frame.rgb.values()) expect(rgb).toEqual(new Uint8Array(3));
  });

  it('leaves an unaffected universe running and accepts a new packet after expiry', () => {
    const { frame, paint, records } = receiver();
    records.get(2)!.expires = 200;
    paint(100);
    expect(frame.aim.get('spin')?.panSpin).toBeUndefined();
    expect(frame.aim.get('tube')?.strobeTube).toBe(184 / 255);
    records.get(1)!.expires = 300;
    paint(200);
    expect(frame.aim.get('spin')?.panSpin).toBe(31 / 61);
    expect(frame.aim.get('tube')?.strobeTube).toBeUndefined();
  });
});
