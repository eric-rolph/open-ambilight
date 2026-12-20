import { expect, it, vi } from 'vitest';
import * as receiver from '../consoleInput';
import * as transport from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { runLab } from '../rigLab';
import { inspect } from '../labResults';
import { cadReplacements } from '../cadReplacements';
import { cadModeImpact } from '../cadModeImpact';

vi.mock('../ui', () => ({ clock: String, esc: String }));

function study(key = 'jdc1-normal-23', rate = 13) {
  const show = createShow('blank');
  show.master = show.levels.truss = 1;
  const mode = touringModes().find(m => m.catalog === key)!;
  show.fixtures = [applyPersonality(fixture('moving_head', 'truss', .5, .4, .25,
    { name:'Test', id:'lamp', dmxUniverse:7, dmxChannel:41 }), mode, true)];
  show.duration = 2;
  show.cues = show.cues.slice(0, 2);
  show.cues.forEach((c, i) => {
    c.time = i;
    c.fade = 0;
    c.layers = [makeLayer({
      target:'truss', effect:'solid', signal:'off', colors:['#ffffff','#ffffff','#ffffff'], level:1,
      strobe: i ? {mode:'open', rate:0, tube:0} : {mode:'pulse', rate, duty:.36, tube:.72},
      panSpin:i ? 0 : .5, tiltSpin:i ? 0 : -.5,
    })];
  });
  return {plan:{show, audio:'clock', mode:'timeline', sensitivity:1}} as const;
}

const lab = (input: ReturnType<typeof study>) => runLab({input, faults:[]});

it.each(['ayrton-cobra-39','jdc1-normal-23','color-strike-m-30'])('checks separate bytes, readback and blackout for %s', key => {
  const r = lab(study(key));
  expect(r.flags).toEqual([]);
  expect(r.result).toMatchObject({
    mismatches:[], accents:{samples:240, active:120, blackouts:6, byteErrors:0, receiverErrors:0},
  });
  expect(inspect(r, 'gear', 0)).toContain('240 channel samples');
});

it.each([
  ['ayrton-cobra-39', 46, 'panSpin', 159], ['ayrton-cobra-39', 47, 'tiltSpin', 225],
  ['jdc1-normal-23', 45, 'strobe', 132], ['jdc1-normal-23', 44, 'strobeDuration', 92],
  ['jdc1-normal-23', 47, 'beamDimmer', 184],
] as const)('detects a corrupt %s U7.%i without relying on a color difference', (key, slot, role, value) => {
  const encode = transport.encodeDmx;
  let injected = false;
  const mock = vi.spyOn(transport, 'encodeDmx').mockImplementation((...args) => {
    const bytes = encode(...args);
    if (args[0].universes[0] !== 7 || args[2] || injected) return bytes;
    injected = true;
    expect(bytes[9 + slot]).toBe(value);
    bytes[9 + slot] ^= 1;
    return bytes;
  });
  try {
    const r = lab(study(key));
    expect(r.flags).toContain('Receiver or cue discrepancy');
    expect(r.result.accents.byteErrors).toBe(1);
    expect(r.result.accents.receiverErrors).toBe(0);
    expect(r.result.mismatches).toMatchObject([{id:'lamp', maxColorError:0, firstMismatch:0,
      accent:{role, address:slot, expected:value, encoded:value ^ 1, tick:0, blackout:false}}]);
    expect(inspect(r, 'gear', 0)).toContain('U7.' + String(slot).padStart(3,'0'));
  } finally { mock.mockRestore(); }
});

it('detects a stale motor at Stop on valid packets', () => {
  const paint = receiver.paintConsole;
  const mock = vi.spyOn(receiver, 'paintConsole').mockImplementation((...args) => {
    const frame = paint(...args);
    const lamp = frame.aim.get('lamp')!;
    if (lamp.panSpin === undefined && frame.rgb.get('lamp')!.some(Boolean)) lamp.panSpin = .5;
    return frame;
  });
  try {
    const r = lab(study('ayrton-cobra-39'));
    expect(r.result.accents).toMatchObject({byteErrors:0, receiverErrors:40});
    expect(r.result.mismatches).toMatchObject([{firstMismatch:1, accent:{role:'panSpin',tick:40,expected:0,encoded:0}}]);
    expect(inspect(r, 'gear', 0)).toContain('Receiver');
  } finally { mock.mockRestore(); }
});

it('detects a receiver losing Open and exposing the saved fixture flash', () => {
  const input = study('ayrton-cobra-39');
  input.plan.show.fixtures[0].strobe = {mode:'random', rate:12};
  expect(lab(input).result.mismatches).toEqual([]);
  const paint = receiver.paintConsole;
  const mock = vi.spyOn(receiver, 'paintConsole').mockImplementation((...args) => {
    const frame = paint(...args);
    const lamp = frame.aim.get('lamp')!;
    if (lamp.strobe?.mode === 'open') delete lamp.strobe;
    return frame;
  });
  try {
    const r = lab(input);
    expect(r.result.accents).toMatchObject({byteErrors:0, receiverErrors:40});
    expect(r.result.mismatches[0].accent).toMatchObject({
      role:'strobe',tick:40,expected:15,encoded:15,expectedValue:null,received:12,
    });
  } finally { mock.mockRestore(); }
});

it('does not let zero RGB hide a hot tube during emergency blackout', () => {
  const encode = transport.encodeDmx;
  const mock = vi.spyOn(transport, 'encodeDmx').mockImplementation((...args) => {
    const bytes = encode(...args);
    if (args[0].universes[0] === 7 && args[2]) bytes[9+47] = 184;
    return bytes;
  });
  try {
    const r = lab(study());
    expect(r.flags).toContain('Receiver or cue discrepancy');
    expect(r.result.accents.byteErrors).toBe(2);
    expect(r.result.mismatches[0].accent).toMatchObject({role:'beamDimmer',blackout:true,expected:0,encoded:184});
  } finally { mock.mockRestore(); }
});

it('distinguishes a clipped rate from a corrupt packet and a missing channel function', () => {
  const limited = lab(study('robe-megapointe-39', 24));
  expect(limited.flags).toContain('Receiver or cue discrepancy');
  expect(limited.result.accents).toMatchObject({unverified:40, byteErrors:0, receiverErrors:0});
  expect(inspect(limited, 'gear', 0)).toContain('24 Hz outside 1–20 Hz');
  const custom = study();
  const p = custom.plan.show.fixtures[0].personality!;
  delete p.catalog;
  delete p.channels[4].range;
  const unknown = lab(custom);
  expect(unknown.flags).toContain('Receiver or cue discrepancy');
  expect(unknown.result.mismatches[0].accent).toMatchObject({reason:'Missing frequency range',expected:null});
  expect(unknown.result.accents.receiverErrors).toBe(0);
});

it('reports an ambiguous blackout and still verifies a narrow frequency span at full precision', () => {
  const input = study('jdc1-normal-23', 13.005);
  const p = input.plan.show.fixtures[0].personality!;
  delete p.catalog;
  p.channels[4].range = [0,249,.5,25];
  const zero = lab(input);
  expect(zero.result.accents).toMatchObject({unverified:2,byteErrors:0,receiverErrors:0});
  expect(zero.result.mismatches[0].accent).toMatchObject({role:'strobe',blackout:true,encoded:0});
  p.channels[4].range = [10,249,13,13.005];
  expect(lab(input).result.mismatches).toEqual([]);
});

it('counts a muted lamp as held off and rejects leaked spin regardless of its speed or dimmer', () => {
  const input = study('ayrton-cobra-39');
  const show = input.plan.show;
  show.fixtures[0].enabled = false;
  show.fixtures.push(fixture('spot','truss'));
  expect(lab(input).result.accents).toMatchObject({samples:240,active:0,byteErrors:0,receiverErrors:0});
  const encode = transport.encodeDmx;
  const mock = vi.spyOn(transport, 'encodeDmx').mockImplementation((...args) => {
    const data = encode(...args);
    if (args[0].universes.includes(7) && !args[2]) data[10+514+45] = 128;
    return data;
  });
  try {
    const r = lab(input);
    expect(r.result.mismatches[0].accent).toMatchObject({address:46,expected:0,encoded:128});
    expect(r.result.accents).toMatchObject({byteErrors:80, receiverErrors:0});
  } finally { mock.mockRestore(); }
});

it.each(['jdc1-normal-23','jdc1-spix-68'])('flags the conflicting Open and 25 Hz declarations in %s', key => {
  const r = lab(study(key,25));
  expect(r.flags).toContain('Receiver or cue discrepancy');
  // Rate and duration share one ambiguity. Don't count it as a decoder defect.
  expect(r.result.accents).toMatchObject({byteErrors:0, receiverErrors:0, unverified:40});
  expect(r.result.mismatches[0].accent).toMatchObject({role:'strobe', expected:250, encoded:250});
  expect(inspect(r, 'gear', 0)).toContain('250 also means Open');
  expect(lab(study(key,24.95)).result.accents.unverified).toBe(40);
  expect(lab(study(key,24.9)).result.mismatches).toEqual([]);
  const s = study('color-strike-m-30',25).plan.show;
  if (key === 'jdc1-normal-23') {
    expect(cadModeImpact(s, 'lamp', key, new Map())?.rows.some(row =>
      row.status === 'blocked' && row.detail.includes('25 Hz'))).toBe(true);
    expect(() => cadReplacements(s, new Map([['lamp', key]]))).toThrow(/250.*open/i);
  }
});
