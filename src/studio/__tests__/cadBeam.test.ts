import { afterEach, expect, it } from 'vitest';
import { bindBodies, clearBodies } from '../bodyLibrary';
import { beamRig, beamSpot, deckAim } from '../cadBeam';
import type { Frame } from '../engine';
import { framePreset } from '../framing';
import { goboSlots } from '../goboSlots';
import type { Aim } from '../heads';
import { stockBody } from '../patchMoving';
import { applyPersonality } from '../personalities';
import { referencePhotometry } from '../photometry';
import { createShow, fixture } from '../presets';
import { touringModes } from '../touring';

afterEach(clearBodies);
const id = 'tour';
const mark = { x: 4, depth: 2 };
const rad = Math.PI / 180;
function setup() {
  const show = createShow('blank');
  show.venue = { width: 18, height: 10, depth: 12 };
  const f = applyPersonality(
    fixture('moving_head', 'truss', 0.5, 0.2, 0.5, { id }),
    touringModes().find((mode) => mode.catalog === 'rivale-65')!,
    true,
  );
  show.fixtures = [f];
  return { show, f };
}
function frame(aim: Partial<Aim> = {}, level = 255): Frame {
  return {
    aim: new Map([[id, { pan: 0, tilt: 0, zoom: 12, ...aim }]]),
    rgb: new Map([[id, new Uint8Array([0, 0, level])]]),
  };
}

it('solves a transferred axis without enabling a muted spare or changing the source', () => {
  const { show, f } = setup();
  const source = beamRig(show);
  const aim = deckAim(source, id, mark);
  const original = beamSpot(source, id, frame(aim));
  const spare = { ...f, x: 0.6, y: 0.33, enabled: false };
  const replacement = beamRig({ ...show, fixtures: [spare] });
  const restored = deckAim(replacement, id, original.hit!);
  expect(spare.enabled).toBe(false);
  expect(beamSpot(replacement, id, frame(restored))).toMatchObject({ state: 'Muted', lit: false });
  const preview = beamRig({ ...show, fixtures: [{ ...spare, enabled: true }] });
  expect(beamSpot(preview, id, frame(aim)).hit!.x).toBeGreaterThan(6);
  const projected = beamSpot(preview, id, frame(restored));
  expect(projected.hit!.x).toBeCloseTo(mark.x, 9);
  expect(projected.hit!.depth).toBeCloseTo(mark.depth, 9);
  expect(projected.diameter).not.toBeCloseTo(original.diameter!, 3);
  expect(beamSpot(source, id, frame(aim))).toEqual(original);
});

it('intersects an oblique finite-pupil cone, distinguishing its centre from the aim mark', () => {
  const { show } = setup();
  const rig = beamRig(show);
  const aim = deckAim(rig, id, mark);
  const spot = beamSpot(rig, id, frame(aim));
  expect(spot).toMatchObject({ state: 'On deck', lit: true, clipped: false, calibrated: false });
  const t = Math.hypot(5, 8, 4) - 0.266;
  expect(spot.throwM).toBeCloseTo(t, 9);
  expect(spot.diameter).toBeCloseTo(2 * (0.105 + t * Math.tan(6 * rad)), 9);
  const e = spot.ellipse!;
  expect(e.angle).toBeCloseTo(Math.atan2(-4, -5), 9);
  expect(e.x).toBeLessThan(mark.x);
  expect(e.length).toBeGreaterThan(e.width);
  // Independently check the two ellipse endpoints against the conic by
  // projecting distances back onto and perpendicular to the optical axis.
  for (const side of [-1, 1]) {
    const offset = Math.hypot(e.x - mark.x, e.depth - mark.depth) + (side * e.length) / 2;
    expect(Math.abs(offset * Math.cos(aim.tilt * rad))).toBeCloseTo(
      0.105 + (t + offset * Math.sin(aim.tilt * rad)) * Math.tan(6 * rad),
      9,
    );
  }
});

it('matches calibrated field feather and returns to the ordinary shader for masks and diffusion', () => {
  const { show, f } = setup();
  f.photometry = referencePhotometry(f);
  const rig = beamRig(show);
  const plain = beamSpot(rig, id, frame({ zoom: 20 }));
  expect(plain.calibrated).toBe(true);
  expect(plain.diameter).toBeCloseTo(2 * (8 - 0.266) * Math.tan(0.6 * 25 * rad), 9);
  expect(plain.ellipse!.length).toBeCloseTo(plain.diameter!, 9);
  const gobo = beamSpot(rig, id, frame({ zoom: 20, fixedGobo: goboSlots(f, 'fixedGobo')[1].value }));
  expect(gobo.calibrated).toBe(false);
  expect(gobo.diameter).toBeCloseTo(2 * (0.105 + (8 - 0.266) * Math.tan(10 * rad)), 9);
  const frost = beamSpot(rig, id, frame({ iris: 0.5, frost: 0.4 }));
  expect(frost.diameter).toBeCloseTo(
    2 * (0.105 * 0.5 + (8 - 0.266) * (0.5 * Math.tan(6 * rad) + 0.4 * 0.065)),
    9,
  );
  expect(beamSpot(rig, id, frame({ framing: framePreset('box') }))).toMatchObject({
    calibrated: false,
    clipped: true,
  });
});

it('handles linked suspension offsets, verifies the real lens, and rejects off-axis bodies', () => {
  const { show, f } = setup();
  const body = structuredClone(stockBody(false));
  const bind = () => bindBodies([f], [{ source: 'test', rows: [0], body }]);
  bind();
  const rig = beamRig(show);
  const aim = deckAim(rig, id, mark);
  const spot = beamSpot(rig, id, frame(aim));
  expect(spot.hit!.x).toBeCloseTo(mark.x, 9);
  expect(spot.throwM).toBeCloseTo(Math.hypot(5, 8 - 0.48, 4) - 0.266, 9);
  body.beams[0].origin[0] += 0.2;
  bind();
  expect(() => deckAim(beamRig(show), id, mark)).toThrow(/lens/);
});

it('matches the fallback pivot height and handles exact deck edges', () => {
  const { show } = setup();
  show.fixtures = [fixture('moving_head', 'truss', 0.05, 0.985, 0.01, { id })];
  const rig = beamRig(show);
  const corner = { x: 0, depth: 0 };
  const spot = beamSpot(rig, id, frame(deckAim(rig, id, corner)));
  expect(spot).toMatchObject({ state: 'On deck', hit: corner, clipped: true });
  expect(spot.note).toMatch(/deck edge/);
  expect(() => deckAim(rig, id, { x: NaN, depth: 0 })).toThrow(/deck/);
  expect(() => deckAim(rig, id, { x: 18.01, depth: 0 })).toThrow(/deck/);
});

it('withholds marks for dark, closed, obscured, split, off-deck and grazing rays', () => {
  const { show, f } = setup();
  const rig = beamRig(show);
  const blade = framePreset('open');
  blade.cuts[0] = 0.65;
  const closed = framePreset('open');
  closed.cuts = [0.6, 0, 0.6, 0];
  const cases: [Frame, string, boolean][] = [
    [frame({}, 0), 'Dark', false],
    [frame({ iris: 0 }), 'Closed', false],
    [frame({ framing: closed }), 'Closed', false],
    [frame({ framing: blade }), 'Masked axis', true],
    [frame({ prism1: goboSlots(f, 'prism1')[1].value }), 'Split prism', true],
    [frame({ tilt: 60 }), 'Outside deck', true],
    [frame({ tilt: 90 }), 'Away from deck', true],
  ];
  for (const [sample, state, lit] of cases) {
    const spot = beamSpot(rig, id, sample);
    expect(spot).toMatchObject({ state, lit });
    expect(spot.hit).toBeUndefined();
    expect(spot.ellipse).toBeUndefined();
  }
  f.y = 0.9;
  const grazing = beamSpot(beamRig(show), id, frame({ tilt: 75, zoom: 40 }));
  expect(grazing.state).toBe('Grazing');
  expect(grazing.hit).toBeUndefined();
  f.accessory = { name: 'Opaque', transmission: 0 };
  expect(beamSpot(beamRig(show), id, frame()).state).toBe('Closed');
});

it('does not turn an unmodelled prism macro or a range-limited beam into a target', () => {
  const { show, f } = setup();
  show.fixtures = [applyPersonality(f, touringModes().find((mode) => mode.catalog === 'lucius-43')!, true)];
  const rig = beamRig(show);
  const proxy = beamSpot(rig, id, frame({ prism1: 'lucius-43:macro4' }));
  expect(proxy.state).toBe('Unknown prism');
  expect(proxy.hit).toBeUndefined();
  expect(beamSpot(rig, id, frame({ prism1: 'lucius-43:0' })).state).toBe('On deck');
  show.venue.width = 60;
  const distant = beamSpot(beamRig(show), id, frame({ pan: 90, tilt: 70 }));
  expect(distant.state).toBe('Beyond preview');
  expect(distant.hit).toBeUndefined();
});

it('rejects absent, static, rotated, inverted, and mechanically unreachable requests', () => {
  const { show, f } = setup();
  expect(() => deckAim(beamRig(show), 'unknown', mark)).toThrow(/patched/);
  for (const edit of [
    { rotation: 10 },
    { mvr: { sourceId: id, basis: [0, 1, 0, -1, 0, 0, 0, 0, 1] } },
    { group: 'floor' as const },
  ])
    expect(() => deckAim(beamRig({ ...show, fixtures: [{ ...f, ...edit }] }), id, mark)).toThrow(/overhead/);
  show.fixtures = [fixture('spot', 'truss', 0.5, 0.2, 0.5, { id })];
  expect(() => deckAim(beamRig(show), id, mark)).toThrow(/pan and tilt/);
  f.personality!.tiltRange = 10;
  show.fixtures = [f];
  expect(() => deckAim(beamRig(show), id, mark)).toThrow(/travel/);
});
