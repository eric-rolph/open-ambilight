import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { makeExecutor } from '../executorDesign';
import { PlaybackRack } from '../executorRuntime';
import { motorPose, trackedAxis } from '../fixtureAxis';
import { blendPose } from '../heads';
import { validateShow } from '../model';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';

const tilt = (value: number) => ({ bar: { tilt: { value, kind: 'move', owner: 'operator' } } }) as const;

describe('Local tilt on a rolled GLP X4 Bar 20', () => {
  it.each([90, -90])('preserves main and playback motor tilt at %i° roll', (rotation) => {
    const show = createShow('blank');
    const mode = touringModes().find((m) => m.catalog === 'x4-bar-20-89')!;
    const f = applyPersonality(
      fixture('strip', 'truss', 0.5, 0.5, 0.5, {
        id: 'bar',
        rotation,
        pan: 0,
        tilt: -12,
      }),
      mode,
      true,
    );
    show.fixtures = [f];
    show.cues = [{ ...show.cues[0], fade: 0, tracking: tilt(24), layers: [makeLayer({ movement: 'hold' })] }];
    const bus = { ...makeExecutor(1, show.cues), trackingPriority: 50, attack: 0, release: 0, motion: true };
    bus.steps[0].tracking = tilt(-32);
    show.executors = [bus];
    validateShow(show);
    const patch = buildPatch(show.fixtures);
    const engine = new ShowEngine(),
      rack = new PlaybackRack();
    engine.prepare(show.fixtures);
    const sign = Math.sign(rotation);
    function check(time: number, target: number) {
      const frame = engine.render({
        show,
        cue: show.cues[0],
        time,
        mix: 1,
        blackout: false,
        audio,
        executors: rack.advance(time, show.bpm),
      });
      expect(frame.aim.get('bar')).toMatchObject({ pan: sign * target, tilt: -12 });
      expect(engine.outputAim.get('bar')).toMatchObject({ pan: 0, tilt: target });
      // Skip the eight-byte frame header and two-byte universe ID.
      const [coarse, fine] = encodeDmx(patch, frame.rgb, false, engine.outputAim).subarray(10, 12);
      expect(((coarse * 256 + fine) * 210) / 65535 - 105).toBeCloseTo(target, 2);
    }
    check(0, 24);
    show.equipmentPreview = true;
    check(1, 24);
    rack.change(bus, 'go', 2, show.bpm);
    check(2, -32);
    rack.change(bus, 'off', 3, show.bpm);
    check(3, 24);
    const aimed = blendPose(f, { pan: 0, tilt: -12 }, { pan: sign * 24, tilt: -12 }, 0.5, 0.5, {
      tilt: 0.75,
      pan: 0.25,
      zoom: 0,
      iris: 0,
      frost: 0,
      framing: 0,
      gobo: 0,
    });
    expect(motorPose(f, aimed).tilt).toBe(18);
  });

  it('leaves a horizontal batten and a moving head in their native axes', () => {
    const bar = fixture('strip', 'wings', 0.5, 0.5, 0.5, { optic: 'batten' });
    const head = fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { rotation: 90 });
    for (const f of [bar, head]) {
      expect(trackedAxis(f, 'tilt', -32)).toEqual(['tilt', -32]);
      expect(motorPose(f, { pan: 13, tilt: -32 })).toEqual({ pan: 13, tilt: -32 });
    }
  });
});
