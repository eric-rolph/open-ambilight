import { expect, it } from 'vitest';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { receiveRig, rehearseRig } from '../virtualRig';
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
    neverLit: [], missingCues: 0, darkErrors: 0, positionErrors: 0 });
  expect(r.staleSlotSamples).toBeGreaterThan(0);
  expect(s).toEqual(source);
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
