import { expect, it, vi } from 'vitest';
import * as receiver from '../consoleInput';
import * as transport from '../patch';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality, type Personality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { receiveRig, rehearseRig } from '../virtualRig';
import { trackingCommand } from '../trackingCommands';
import { ShowEngine } from '../engine';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';

function show() {
  const s = createShow('strip120');
  s.duration = 2;
  s.cues = s.cues.slice(0, 2);
  s.cues.forEach((c, i) => {
    c.time = i;
    c.fade = 0;
    c.layers = [makeLayer({ effect: 'solid', colors: [i ? '#ff0044' : '#19aa4f', '#e63c70', '#ffeecc'],
      target: 'all', signal: 'off', level: 1 })];
  });
  return s;
}

it('rehearses two holds and a burst interruption without changing or arming a split strip', () => {
  const s = show();
  s.fixtures = autoPatch(s.fixtures, 12, 477);
  const source = structuredClone(s);
  const r = rehearseRig({ plan: { show: s, audio: 'clock', mode: 'timeline', sensitivity: 1 } });
  expect(r).toMatchObject({ universes: 2, frames: 80, blackoutsUnderLight: 2, lostFrames: 3, mismatches: [],
    neverLit: [], missingCues: 0, darkErrors: 0, positionErrors: 0, focusSamples: 0, irisSamples: 0, frostSamples: 0 });
  expect(r.staleSlotSamples).toBeGreaterThan(0);
  expect(s).toEqual(source);
});

it('checks the final color byte of a large wall on its first frame', () => {
  const s = createShow('wall');
  s.cues = s.cues.slice(0, 1);
  s.duration = 1;
  const last = s.fixtures.at(-1)!;
  const real = receiver.paintConsole;
  const decoder = vi.spyOn(receiver, 'paintConsole').mockImplementationOnce((...args) => {
    const frame = real(...args);
    const pixels = frame.rgb.get(last.id)!;
    pixels[pixels.length - 1] ^= 128;
    return frame;
  });
  try {
    const r = rehearseRig({ plan: { show: s, audio: 'clock', mode: 'timeline', sensitivity: 1 } });
    expect(r).toMatchObject({ frames: 40, universes: 1177, darkErrors: 0,
      mismatches: [{ id: last.id, firstMismatch: 0, maxColorError: 128 }] });
  } finally {
    decoder.mockRestore();
  }
});

it('rehearses tracked macro and dual wheel moves through darkness without false readback errors', () => {
  const s = show();
  s.fixtures = [applyPersonality(fixture('moving_head', 'truss'),touringModes().find(m=>m.catalog==='lucius-43')!, true)];
  for (const move of ['prism1 macro8','prism2 1@forward45','secondgobo 5@reverse60'])
    trackingCommand(s, 'cue 1 fixture 1 '+move+' track',0);
  trackingCommand(s,'cue 2 fixture 1 level 0% track',0);
  const r = rehearseRig({ plan: { show: s, audio: 'clock', mode: 'timeline', sensitivity: 1 } });
  expect(r).toMatchObject({wheelSamples:240, mismatches:[], darkErrors:0, positionErrors:0});
});

it('checks VL stepped and indexed effects through live and zero-level frames', () => {
  const s = show();
  s.fixtures = [applyPersonality(fixture('moving_head', 'truss'),touringModes().find(m=>m.catalog==='vl3600-54')!, true)];
  for (const move of ['indexedgobo 1@stepforward50','secondgobo 2@reverse10','prism1 1@index0','prism2 1@index50'])
    trackingCommand(s, 'cue 1 fixture 1 '+move+' track',0);
  trackingCommand(s,'cue 2 fixture 1 level 0% track',0);
  const r = rehearseRig({ plan: { show: s, audio: 'clock', mode: 'timeline', sensitivity: 1 } });
  expect(r).toMatchObject({wheelSamples:320, mismatches:[], darkErrors:0, positionErrors:0});
});

it('round trips all touring modes and displays the actual intensity-only cells in neutral light', () => {
  const s = show();
  s.fixtures = autoPatch(touringModes().map(m => applyPersonality(fixture('moving_head', 'truss'), m, true)));
  const engine = new ShowEngine();
  engine.prepare(s.fixtures);
  const frame = engine.render({ show: s, cue: s.cues[0], time: 0, cueAge: 0, mix: 1,
    audio: EMPTY_AUDIO_ANALYSIS, blackout: false });
  const blinders = s.fixtures.filter(f => f.personality?.name === 'STRIKE Array 4');
  expect(blinders).toHaveLength(2);
  for (const f of blinders) {
    const rgb = frame.rgb.get(f.id)!;
    expect(rgb[0]).toBeGreaterThan(0);
    for (let i = 0; i < rgb.length; i++) expect(rgb[i]).toBe(rgb[i - i % 3]);
  }
  const report = rehearseRig({ plan: { show: s, audio: 'clock', mode: 'timeline', sensitivity: 1 } });
  expect(report).toMatchObject({ customModes: touringModes().length, mismatches: [], darkErrors: 0,
    positionErrors: 0, blackoutsUnderLight: 2 });
});

it('reads each view at its own offset and restores the original after a blackout probe', () => {
  const p = buildPatch(show().fixtures);
  const wire = encodeDmx(p, new Map());
  const data = new Uint8Array(wire.length * 2);
  data.set(wire);
  data.set(wire, wire.length);
  const first = data.subarray(0, wire.length);
  const second = data.subarray(wire.length);
  const rx = { protocol: 'Art-Net' as const, start: 0, records: new Map() };
  const read = (bytes: Uint8Array) => {
    receiveRig(bytes, p, rx);
    return rx.records.get(p.universes[0]).slots;
  };
  first[10] = 33;
  second[10] = 71;
  const slots = read(first);
  expect(slots[0]).toBe(33);
  first[10] = 40;
  expect(read(first)).toBe(slots);
  expect(slots[0]).toBe(40);
  expect(read(second)[0]).toBe(71);
  expect(read(wire)[0]).toBe(0);
  expect(read(first)[0]).toBe(40);
});

it('refuses damaged DMX records and invalid patches', () => {
  const s = show(), p = buildPatch(s.fixtures);
  const frame = encodeDmx(p, new Map());
  const rx = { protocol: 'Art-Net' as const, start: 0, records: new Map() };
  expect(() => receiveRig(frame.slice(0, 500), p, rx)).toThrow();
  frame[8] ^= 1;
  expect(() => receiveRig(frame, p, rx)).toThrow();
  s.fixtures.push({ ...s.fixtures[0], id: 'collision' });
  expect(() => rehearseRig({ plan: { show: s, audio: 'clock', mode: 'timeline', sensitivity: 1 } })).toThrow();
});

function opticalShow(fine = true) {
  const mode: Personality = {
    name: 'Variable beam', manufacturer: 'Test', mode: 'Optical', cells: 1, panRange: 540, tiltRange: 270,
    channels: [
      { name: 'Fine before coarse', role: fine ? 'focusFine' : 'off' },
      { name: 'Red', role: 'red' }, { name: 'Green', role: 'green' }, { name: 'Blue', role: 'blue' },
      { name: 'Focus', role: 'focus' },
      { name: 'Aperture', role: 'iris', range: [5, 205, 1, 0.2] },
      { name: 'Diffusion', role: 'frost', range: [13, 173, 0, 0.8] },
    ],
  };
  const s = show();
  const f = applyPersonality(fixture('spot', 'truss'), mode, true);
  f.focusDistance = fine ? 0.4 : 0.5;
  s.fixtures = autoPatch([f], 23, 506);
  Object.assign(s.cues[0].layers[0], { iris: 0.6, frost: 0.4 });
  Object.assign(s.cues[1].layers[0], { iris: 0.01, frost: 0.94 });
  return { plan: { show: s, audio: 'clock', mode: 'timeline', sensitivity: 1 } } as const;
}

it.each([false, true])('checks 8/16-bit focus, reversed iris and clipped frost at slot 512 (fine %s)', fine => {
  const samples: number[][] = [];
  const result = rehearseRig(opticalShow(fine), undefined, (data, i) => {
    if (i === 0 || i === 79) samples.push([data[515], data[519], data[520], data[521]]);
  });
  const focus = fine ? [102, 102] : [0, 128];
  expect(samples).toEqual([[...focus, 105, 93], [...focus, 205, 173]]);
  expect(result).toMatchObject({
    focusSamples: 80, irisSamples: 80, frostSamples: 80, focusDefaults: 0, irisDefaults: 0, frostDefaults: 0,
    positionErrors: 0, opticalByteErrors: 0, opticalLevelErrors: 0, mismatches: [],
  });
});

it('distinguishes default levels from targets and ignores unmapped and muted units', () => {
  const s = show();
  const mode = touringModes().find(m => m.catalog === 'rivale-42')!;
  s.fixtures = autoPatch([
    ...s.fixtures,
    applyPersonality(fixture('moving_head', 'truss'), mode, true),
    applyPersonality(fixture('moving_head', 'truss'), mode, false),
  ]);
  const result = rehearseRig({ plan: { show: s, audio: 'clock', mode: 'timeline', sensitivity: 1 } });
  expect(result).toMatchObject({
    focusSamples: 80, irisSamples: 80, frostSamples: 80, focusDefaults: 80, irisDefaults: 80, frostDefaults: 80,
    positionErrors: 0, mismatches: [],
  });
});

it('counts an authored focus change separately from the open cue default', () => {
  const input = opticalShow();
  const s = input.plan.show;
  delete s.fixtures[0].focusDistance;
  s.cues[1].layers[0].focusDistance = 0.8;
  const values: number[] = [];
  const result = rehearseRig(input, undefined, (bytes, tick) => {
    if (tick === 0 || tick === 79) values.push(bytes[519] * 256 + bytes[515]);
  });
  expect(values).toEqual([0, 52428]);
  expect(result).toMatchObject({ focusSamples: 80, focusDefaults: 40, mismatches: [] });
});

it('flags a wrong focus byte even if it sits exactly at half-step tolerance', () => {
  const real = transport.encodeDmx;
  const encoder = vi.spyOn(transport, 'encodeDmx').mockImplementation((...args) => {
    const frame = real(...args);
    frame[519] = 127; // 0.5 rounds up to 128. Both are within the permitted receiver error.
    return frame;
  });
  try {
    const result = rehearseRig(opticalShow(false));
    expect(result).toMatchObject({ opticalByteErrors: 80, opticalLevelErrors: 0 });
    expect(result.mismatches[0]?.optics[0]).toMatchObject({ key: 'focusDistance', byteErrors: 80 });
  } finally {
    encoder.mockRestore();
  }
});

it.each([['rivale-65', 38], ['lucius-68', 40]] as const)(
  'detects one-bit errors in the stationary iris on %s',
  (id, fineSlot) => {
    const s = show();
    const mode = touringModes().find(p => p.catalog === id)!;
    s.fixtures = [applyPersonality(fixture('moving_head', 'truss'), mode, true)];
    for (const cue of s.cues) cue.layers[0].iris = .25;
    const input = { plan: { show: s, audio: 'clock' as const, mode: 'timeline' as const, sensitivity: 1 } };
    expect(rehearseRig(input)).toMatchObject({ irisSamples: 80, mismatches: [], darkErrors: 0 });
    const real = transport.encodeDmx;
    const encoder = vi.spyOn(transport, 'encodeDmx').mockImplementation((...args) => {
      const frame = real(...args);
      if (!args[2]) frame[10 + fineSlot - 1] ^= 1;
      return frame;
    });
    try {
      const result = rehearseRig(input);
      expect(result.mismatches[0]?.optics[1]).toMatchObject({ key: 'iris', byteErrors: 80, levelErrors: 80 });
    } finally {
      encoder.mockRestore();
    }
  },
);

it('detects a one-bit fine focus error and an invalid iris byte in the emitted packet', () => {
  const real = transport.encodeDmx;
  const encoder = vi.spyOn(transport, 'encodeDmx').mockImplementation((...args) => {
    const frame = real(...args);
    if (!args[2]) {
      frame[515] ^= 1;
      frame[520] = 255;
    }
    return frame;
  });
  try {
    const result = rehearseRig(opticalShow());
    expect(result.positionErrors).toBe(4);
    expect(result.opticalByteErrors).toBe(160);
    expect(result.opticalLevelErrors).toBe(160);
    expect(result.mismatches).toMatchObject([{ firstMismatch: 0, optics: [
      { key: 'focusDistance', byteErrors: 80, levelErrors: 80 },
      { key: 'iris', byteErrors: 80, levelErrors: 80 },
      { key: 'frost', byteErrors: 0, levelErrors: 0 },
    ] }]);
  } finally {
    encoder.mockRestore();
  }
});

it('detects a bad receiver even if the transmitted bytes were correct', () => {
  const real = receiver.paintConsole;
  const decoder = vi.spyOn(receiver, 'paintConsole').mockImplementation((...args) => {
    const frame = real(...args);
    for (const aim of frame.aim.values()) aim.frost = (aim.frost ?? 0) + 0.003;
    return frame;
  });
  try {
    const result = rehearseRig(opticalShow());
    // A 0.8 span over 160 steps gives a half-step of 0.0025.
    expect(result.opticalByteErrors).toBe(0);
    expect(result.opticalLevelErrors).toBe(80);
    expect(result.mismatches[0]?.optics[2]).toMatchObject({ key: 'frost', byteErrors: 0, levelErrors: 80 });
  } finally {
    decoder.mockRestore();
  }
});
