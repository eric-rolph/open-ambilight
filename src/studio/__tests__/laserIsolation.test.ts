import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine, toStrip } from '../engine';
import { fxLevel } from '../fx';
import { validateShow, type Show } from '../model';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { createShow, fixture, makeLayer } from '../presets';
import { buildPlan } from '../showPlan';

// Use the same render and encoding paths as Studio, without a bridge or a device.
function outputs(show: Show) {
  validateShow(show);
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const patch = buildPatch(show.fixtures);
  const count = show.fixtures.reduce((n, f) => n + f.ledCount, 0);
  const render = (time: number, blackout = false) => {
    const frame = engine.render({
      show, cue: show.cues[0], time, mix: 1, audio: EMPTY_AUDIO_ANALYSIS, blackout,
    });
    // Both functions allocate snapshots. The engine reuses its RGB buffers.
    return {
      pixels: toStrip(frame, show.fixtures, count),
      packet: encodeDmx(patch, frame.rgb, blackout, engine.outputAim),
    };
  };
  return {
    before: render(0),
    fade: render(1.04),
    active: render(3),
    blackout: render(3, true),
    restored: render(4),
    after: render(6),
  };
}

it('keeps strip pixels and addressed lighting bytes independent of simulated laser edits through blackout', () => {
  const base = createShow('blank');
  base.fixtures = autoPatch([
    fixture('strip', 'floor', 0.4, 0.8, 0.2, { ledCount: 120 }),
    fixture('moving_head', 'truss', 0.7, 0.1, 0.5),
  ]);
  base.cues[0].layers = [
    makeLayer({ target: 'floor', effect: 'wash', signal: 'off' }),
    makeLayer({ target: 'truss', effect: 'sweep', signal: 'off' }),
  ];
  const expected = outputs(base);
  expect(expected.active.pixels.some(rgb => rgb.some(Boolean))).toBe(true);
  expect(expected.blackout.pixels.every(rgb => rgb.every(value => value === 0))).toBe(true);
  expect(expected.active.packet).not.toEqual(expected.blackout.packet);

  const selection = { cue: 0, layer: 0, fixture: -1 };
  const added = buildPlan(base, selection, 'fx add laser 1 4').show;
  const edited = buildPlan(added, selection, [
    'fx last pattern tunnel', 'fx last rays 16', 'fx last color teal',
    'fx last phrasing chase', 'fx last duplicate 2', 'fx last pattern braid',
  ].join('\n')).show;
  expect(added.effects?.map(clip => clip.kind)).toEqual(['laser']);
  expect(edited.effects?.map(clip => clip.pattern)).toEqual(['tunnel', 'braid']);
  for (const show of [added, edited]) {
    for (const clip of show.effects!) expect(fxLevel(clip, 3)).toBeGreaterThan(0);
    expect(outputs(show)).toEqual(expected);
  }
});
