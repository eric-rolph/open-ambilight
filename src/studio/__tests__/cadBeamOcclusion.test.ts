import { expect, it } from 'vitest';
import { beamRig, beamSpot, deckAim, deckZoom, BeamObstruction, nearbyMark } from '../cadBeam';
import { createPiece } from '../scenic';
import { fixture, createShow } from '../presets';
import { applyPersonality } from '../personalities';
import { touringModes } from '../touring';

function example() {
  const show = createShow('blank');
  show.venue = { width: 18, height: 10, depth: 12 };
  const id = 'tour',
    p = { x: 9, depth: 6 };
  show.fixtures = [
    applyPersonality(
      fixture('moving_head', 'truss', 0.5, 0.2, 0.5, { id }),
      touringModes().find((m) => m.catalog === 'rivale-65')!,
      true,
    ),
  ];
  const optics = { ...deckAim(beamRig(show), id, p), zoom: 12 };
  const frame = { aim: new Map([[id, optics]]), rgb: new Map([[id, new Uint8Array([250, 100, 50])]]) };
  const riser = {
    ...createPiece('box', show.venue),
    x: 9,
    y: 0.18,
    z: 6,
    width: 0.26,
    depth: 0.26,
    height: 0.36,
    name: 'Riser',
  };
  show.set = [riser];
  return { show, rig: beamRig(show), id, p, frame, optics, riser };
}
it('keeps intended marks available while refusing blocked position and width holds', () => {
  const { rig, id, p, frame, optics } = example();
  const spot = beamSpot(rig, id, frame);
  expect(spot.state).toBe('Blocked');
  expect(spot.strike?.name).toBe('Riser');
  expect(spot.strike?.point[1]).toBeCloseTo(0.36);
  expect(spot.hit).toEqual(p);
  expect(() => deckAim(rig, id, p)).toThrow(BeamObstruction);
  expect(() => deckZoom(rig, id, p, spot.diameter!, optics)).toThrow('Riser');
  expect(beamSpot(rig, id, { ...frame, rgb: new Map() })).toMatchObject({ lit: false, state: 'Dark' });
});
it('traces outer rays separately and permits a clear centre', () => {
  const { show, id, p, frame, riser } = example();
  riser.x += 0.52;
  riser.width = 0.55;
  riser.depth = 0.65;
  const rig = beamRig(show);
  const spot = beamSpot(rig, id, frame);
  expect(spot.strike).toBeUndefined();
  expect(spot.shadow?.tested).toBe(64);
  expect(spot.shadow?.hits.length).toBeGreaterThan(0);
  expect(spot.shadow?.hits.length).toBeLessThan(64);
  expect(deckAim(rig, id, p)).toBeDefined();
});
it('searches within two metres and checks the width constraint before recommending a position', () => {
  const { rig, id, p, frame, show, riser, optics } = example();
  const spot = beamSpot(rig, id, frame);
  const m = nearbyMark(rig, id, p, (at) => {
    if (at.x < 9.31) throw Error('width');
    deckZoom(rig, id, at, spot.diameter!, optics);
  });
  expect(m).toEqual({ x: 9.4, depth: 6 });
  riser.width = riser.depth = 6;
  expect(nearbyMark(beamRig(show), id, p, () => {})).toBeUndefined();
});
