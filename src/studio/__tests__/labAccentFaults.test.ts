import { expect, it } from 'vitest';
import type { LabFault } from '../labFaults';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { runLab } from '../rigLab';
import { touringModes } from '../touring';

function rehearse(faults: LabFault[]) {
  const show = createShow('blank');
  show.master = show.levels.truss = 1;
  const modes = touringModes();
  show.fixtures = ['ayrton-cobra-39', 'jdc1-normal-23'].map((key, i) => {
    const unit = fixture('moving_head', 'truss', .5, .4, .25, {
      name: i ? 'Hybrid' : 'Head', id: 'unit' + i, dmxUniverse: 7, dmxChannel: i ? 101 : 41,
    });
    return applyPersonality(unit, modes.find(m => m.catalog === key)!, true);
  });
  show.duration = 2;
  show.cues = show.cues.slice(0, 2);
  show.cues.forEach((cue, i) => {
    cue.time = i;
    cue.fade = 0;
    cue.layers = [makeLayer({
      target: 'all', effect: 'solid', signal: 'off', level: 1, colors: ['#ffffff', '#ffffff', '#ffffff'],
      strobe: i ? { mode: 'open', rate: 0, tube: 0 } : { mode: 'pulse', rate: 13, duty: .36, tube: .72 },
      panSpin: i ? 0 : .5, tiltSpin: i ? 0 : -.5,
    })];
  });
  return runLab({ input: { plan: { show, audio: 'clock', mode: 'timeline', sensitivity: 1 } }, faults });
}

const fault: LabFault = { kind: 'channel', universe: 7, channel: 46, fixture: 1, value: 0, start: 4, duration: 8, delay: 3 };

it('detects individual channel faults even when RGB and the absolute pose stay identical', () => {
  // Move the rate inside the flashing band so duration can still be read.
  const cases = [
    [46, 0, 'Pan spin'], [47, 0, 'Tilt spin'], [105, 120, 'Shutter rate'],
    [104, 127, 'Duration'], [107, 0, 'Hybrid tube'],
  ] as const;
  const report = rehearse(cases.map(([channel, value]) => ({ ...fault, channel, value })));
  expect(report.flags).toEqual([]);
  expect(report.result.mismatches).toEqual([]);
  for (const [i, [, , control]] of cases.entries()) {
    expect(report.failures[i]).toMatchObject({
      affected: 1, exposed: 1, failureFrames: 8, changedSlots: 8, firstMs: 100, rejoinedMs: 300,
      worstLevel: 0, undecoded: 0, accents: [{ control, samples: 8 }],
      examples: [{ peakColorError: 0, aimError: 0, accents: [control] }],
    });
  }
});

it('counts changed control samples across the stop without counting a fixture twice or blaming a healthy frame', () => {
  const report = rehearse([
    { ...fault, kind: 'hold', start: 40 },
    { ...fault, kind: 'delay', start: 40 },
    { ...fault, start: 40, value: 159 },
    { ...fault, start: 40, value: 0 },
  ]);
  for (const [i, frames] of [8, 3].entries()) {
    const f = report.failures[i];
    expect(f).toMatchObject({ affected: 2, maxAffected: 2, failureFrames: frames, worstLevel: 0, rejoinedMs: 1200 });
    expect(Object.fromEntries(f.accents.map(a => [a.control, a.samples]))).toEqual({
      'Shutter rate': 2 * frames, Duration: frames, 'Pan spin': frames, 'Tilt spin': frames, 'Hybrid tube': frames,
    });
    expect(f.examples.map(e => e.accents.length)).toEqual([3, 3]);
  }
  expect(report.failures[2]).toMatchObject({ affected: 1, accents: [{ control: 'Pan spin', samples: 8 }] });
  expect(report.failures[3]).toMatchObject({ affected: 0, failureFrames: 0, accents: [], examples: [] });
});

it('separates a different Open byte from missing or undecodable control samples', () => {
  const report = rehearse([
    { ...fault, channel: 48, value: 18, start: 40 }, // Cobra 15 and 18 are both Open.
    { ...fault, channel: 48, value: 100 }, // Outside the supported Cobra shutter states.
    { ...fault, kind: 'lost' },
    { ...fault, kind: 'offline' },
  ]);
  expect(report.failures[0]).toMatchObject({ changedSlots: 8, affected: 0, accents: [] });
  expect(report.failures[1]).toMatchObject({ undecoded: 8, affected: 1, accents: [] });
  expect(report.failures[2]).toMatchObject({ affected: 2, accents: [] });
  expect(report.failures[3]).toMatchObject({ affected: 1, accents: [] });
});
