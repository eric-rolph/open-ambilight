import { describe, expect, it } from 'vitest';
import { validateShow, type Show } from '../model';
import { sampleCadCue } from '../mvrCadPreview';
import { buildPatch, encodeDmx } from '../patch';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { setKept } from '../programFields';
import { buildPlan } from '../showPlan';

function rig() {
  const s = createShow('blank');
  const cobra = factory.find(p => p.catalog === 'ayrton-cobra-39')!;
  s.fixtures = [applyPersonality(
    fixture('moving_head', 'truss', .2, .3, .4, { id: 'left', name: 'Left', dmxChannel: 1 }),
    cobra, true,
  )];
  s.cues[0].layers = [makeLayer({
    name: 'Burst', target: 'truss', level: 1, effect: 'solid', signal: 'off',
    panSpin: .5, tiltSpin: -.5, strobe: { mode: 'strobe', rate: 24 },
    program: { origin: 'assistant', fields: { panSpin: 'operator', tiltSpin: 'operator', strobe: 'operator' } },
  })];
  return validateShow(s);
}

const draft = (s: Show, text: string) => buildPlan(s, { cue: 0, layer: 0, fixture: 0 }, text).show;
const add = 'add 1 ayrton-cobra-39 truss';

// Only audition a copy. The second 39-channel Cobra, when present, starts at U1.040.
function bytes(s: Show, audition = false) {
  const show = structuredClone(s);
  if (audition) for (const f of show.fixtures) f.enabled = true;
  const sample = sampleCadCue(show, { index: 0 }, .25);
  const data = encodeDmx(buildPatch(show.fixtures), sample.frame.rgb, false, sample.outputAim);
  return show.fixtures.map((_, i) => [...data.slice(15 + i * 39, 18 + i * 39)]);
}

describe('final routing of protected shutter and continuous spin commands', () => {
  it('checks the final chart even when a temporary group change hides the protected layer during a swap', () => {
    const s = rig();
    const original = structuredClone(s);
    const swap = 'fixtures 1 swap robe-megapointe-39';
    expect(bytes(s)).toEqual([[159, 225, 92]]);
    expect(() => draft(s, swap)).toThrow(/24 Hz.*1–20 Hz/);
    expect(() => draft(s, ['fixtures 1 group floor', swap, 'fixtures 1 group truss'].join('\n')))
      .toThrow(/24 Hz.*1–20 Hz/);
    expect(s).toEqual(original);
  });

  it('does not silently extend a protected cue to a new, initially muted receiver', () => {
    const s = rig();
    const original = structuredClone(s);
    expect(() => draft(s, add)).toThrow(/Protected (panSpin|tiltSpin|strobe)/i);
    expect(s).toEqual(original);
  });

  it('protects the software shutter on new generic heads as well as mapped channels', () => {
    const s = rig();
    const layer = s.cues[0].layers[0];
    delete layer.panSpin;
    delete layer.tiltSpin;
    layer.program = { origin: 'assistant', fields: { strobe: 'operator' } };
    expect(() => draft(s, 'add 1 moving_head truss')).toThrow(/Protected strobe/i);
  });

  it('allows unrelated groups and masks that exclude the new receiver', () => {
    const s = rig();
    const floor = draft(s, 'add 1 ayrton-cobra-39 floor');
    expect(bytes(floor, true)).toEqual([[159, 225, 92], [0, 0, 0]]);
    s.cues[0].layers[0].mask = ['left'];
    expect(bytes(draft(s, add), true)).toEqual([[159, 225, 92], [0, 0, 0]]);
  });

  it('keeps the strobe protected when the operator only releases spin', () => {
    const s = rig();
    const layer = s.cues[0].layers[0];
    setKept(layer, 'panSpin', false);
    setKept(layer, 'tiltSpin', false);
    expect(() => draft(s, add)).toThrow(/Protected strobe/i);
  });

  it('allows the operator to release all three fields and keeps the added fixture muted', () => {
    const s = rig();
    for (const key of ['panSpin', 'tiltSpin', 'strobe']) setKept(s.cues[0].layers[0], key, false);
    const next = draft(s, add);
    expect(bytes(next)).toEqual([[159, 225, 92], [0, 0, 0]]);
    expect(bytes(next, true)).toEqual([[159, 225, 92], [159, 225, 92]]);
    expect(next.fixtures[1].enabled).toBe(false);
  });
});
