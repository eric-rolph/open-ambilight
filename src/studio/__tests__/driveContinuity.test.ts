import { expect, it } from 'vitest';
import { HeadDrive } from '../heads';

it('retains the exact yoke trajectory through fractional ticks, a freeze and a stall', () => {
  const a = Object.freeze({ pan: -23, tilt: 17, zoom: 9, iris: 0.3 });
  const b = Object.freeze({ pan: 92, tilt: -81, zoom: 20, secondGobo: 'lucius-68:2' });
  const drive = new HeadDrive(a);
  drive.update(a, 0);
  const first = drive.update(b, 0.025);
  const turn = drive.update(a, 0.042);
  const freeze = drive.update(b, 0.042);
  drive.update(a, 0.059);
  const stalled = drive.update(b, 0.27);
  const resumed = drive.update(a, 0.295);

  // Retain samples from the original integrator. Each frame must keep its
  // own optics even when angular motion is frozen or the next cue has begun.
  expect(first).toMatchObject({ pan: -22.65416666666667, tilt: 16.7375, secondGobo: b.secondGobo });
  expect(turn).toMatchObject({ pan: -22.431107474189496, tilt: 16.57541723609925, iris: a.iris });
  expect(freeze).toEqual({ ...b, pan: turn.pan, tilt: turn.tilt, zoom: turn.zoom });
  expect(stalled).toMatchObject({ pan: -17.378719601170072, tilt: 12.816424229146858 });
  expect(resumed).toMatchObject({ pan: -15.535844480388072, tilt: 11.433896703006763 });
  expect(resumed.zoom).toBeCloseTo(15.034098715481267, 12);
});
