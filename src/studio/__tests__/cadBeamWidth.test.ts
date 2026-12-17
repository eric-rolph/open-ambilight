import { afterEach, expect, it } from 'vitest';
import { bindBodies, clearBodies } from '../bodyLibrary';
import { beamRig, beamSpot, deckAim, deckZoom } from '../cadBeam';
import { framePreset } from '../framing';
import type { Aim } from '../heads';
import { sampleCadCue } from '../mvrCadPreview';
import { buildPatch, encodeDmx } from '../patch';
import { stockBody } from '../patchMoving';
import { applyPersonality, type Personality } from '../personalities';
import { referencePhotometry } from '../photometry';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { editTrackingBatch, trackingIssue } from '../tracking';

afterEach(clearBodies);
const id = 'receiver',
  point = { x: 9, depth: 6 };
const open = { pan: 91, tilt: -39, zoom: 7 };
const rad = Math.PI / 180;
function setup(mode: string | Personality = 'rivale-65') {
  const show = createShow('blank');
  show.venue = { width: 18, height: 10, depth: 12 };
  const profile = typeof mode === 'string' ? touringModes().find((p) => p.catalog === mode)! : mode;
  const f = applyPersonality(
    fixture('moving_head', 'truss', 0.5, 0.2, 0.5, { id, dmxChannel: 3 }),
    profile,
    true,
  );
  show.fixtures = [f];
  show.cues[0].layers = [makeLayer({ target: 'truss', movement: 'pendulum', signal: 'off' })];
  return { show, f };
}

function projected(rig: ReturnType<typeof beamRig>, pose: Aim) {
  return beamSpot(rig, id, {
    aim: new Map([[id, pose]]),
    rgb: new Map([[id, new Uint8Array([255, 255, 255])]]),
  });
}

function reverse(fine: boolean): Personality {
  return {
    manufacturer: 'Bench',
    name: 'Inverted lens',
    mode: 'Test',
    cells: 1,
    panRange: 360,
    tiltRange: 180,
    channels: [
      { name: 'Pan', role: 'pan' },
      ...(fine ? [{ name: 'Low byte', role: 'zoomFine' as const }] : []),
      { name: 'Tilt', role: 'tilt' },
      { name: 'Zoom', role: 'zoom', range: [0, fine ? 65535 : 255, 50, 5] },
      { name: 'Intensity', role: 'dimmer' },
    ],
  };
}

it.each(['rivale-65', 'rogue-r2x-wash-15', reverse(false), reverse(true)])(
  'matches actual tracked recall and serialized coarse/fine zoom bytes for %s',
  (mode) => {
    const { show, f } = setup(mode);
    const rig = beamRig(show);
    const mark = { x: 5, depth: 4 },
      aim = deckAim(rig, id, mark);
    const result = deckZoom(rig, id, mark, 3.25, open);
    expect(trackingIssue(f, 'zoom', result.zoom)).toBeUndefined();
    const values = { ...aim, zoom: result.zoom };
    show.cues = editTrackingBatch(
      show.cues,
      (['pan', 'tilt', 'zoom'] as const).map((attr) => ({
        id,
        index: 0,
        owner: 'operator',
        attr,
        operation: 'only',
        value: values[attr],
        protect: true,
      })),
    );
    const recall = sampleCadCue(show, { index: 0 }, 0);
    expect(recall.outputAim.get(id)!.zoom).toBe(result.zoom);
    const bytes = buildPatch(show.fixtures);
    const encoded = encodeDmx(bytes, recall.motor.rgb, false, recall.outputAim);
    const channels = f.personality!.channels;
    const coarse = channels.findIndex((ch) => ch.role === 'zoom'),
      fine = channels.findIndex((ch) => ch.role === 'zoomFine');
    const offset = bytes.rows[0].spans[0].offset;
    expect(result.bits).toBe(fine < 0 ? 8 : 16);
    expect(result.code).toBe(
      fine < 0 ? encoded[offset + coarse] : encoded[offset + coarse] * 256 + encoded[offset + fine],
    );
    expect(projected(rig, values).diameter).toBe(result.diameter);
    const spread = typeof mode === 'string' ? (mode === 'rivale-65' ? 48 : 35.2 - 7.3) : -45;
    for (const direction of [-1, 1]) {
      const zoom = result.zoom + (direction * spread) / (2 ** result.bits - 1);
      const compared = projected(rig, { ...aim, zoom }).diameter!;
      expect(Math.abs(result.diameter - 3.25)).toBeLessThanOrEqual(Math.abs(compared - 3.25));
    }
  },
);

it('solves a muted linked suspension at the fitted aperture, frost and gobo without modifying the pose', () => {
  const { show, f } = setup();
  f.enabled = false;
  const body = structuredClone(stockBody(false));
  body.beams[0].radius = 0.23;
  bindBodies([f], [{ source: 'bench', rows: [0], body }]);
  const optics = Object.freeze({ ...open, iris: 0.7800044760025229, frost: 0.5, fixedGobo: 'rivale-65:2' });
  const at = (angle: number) =>
    2 *
    (0.23 * optics.iris + (8 - 0.746) * (Math.tan((rad * angle) / 2) * optics.iris + 0.065 * optics.frost));
  const rig = beamRig(show);
  const target = at(4 + (48 * 14683) / 65535),
    result = deckZoom(rig, id, point, target, optics);
  expect(result).toMatchObject({ code: 14683, bits: 16, calibrated: false });
  expect(result.diameter).toBeCloseTo(target, 11);
  expect(result.minimum).toBeCloseTo(at(4), 11);
  expect(result.maximum).toBeCloseTo(at(52), 11);
  expect(f.enabled).toBe(false);
  expect(() => deckZoom(rig, id, point, result.minimum - 1e-7, optics)).toThrow(/range.*m/);
  expect(() => deckZoom(rig, id, point, result.maximum + 1e-7, optics)).toThrow(/range.*m/);
});

it('uses the calibrated field cutoff and avoids interpolating across gaps or extrapolating readings', () => {
  const { show, f } = setup();
  f.photometry = referencePhotometry(f);
  const rig = beamRig(show);
  const measured = (field: number) => 2 * (8 - 0.266) * Math.tan(rad * field * 0.6);
  const result = deckZoom(rig, id, point, measured(25), open);
  expect(result).toMatchObject({ calibrated: true, code: 21845, zoom: 20 });
  expect(result.minimum).toBeCloseTo(measured(5), 10);
  expect(result.maximum).toBeCloseTo(measured(65), 10);
  expect(deckZoom(rig, id, point, measured(25), { ...open, fixedGobo: 'rivale-65:1' }).calibrated).toBe(
    false,
  );
  f.photometry!.samples = [
    { zoom: 12, field: 26, lux: 1200 },
    { zoom: 20, field: 23, lux: 1100 },
  ];
  const partial = beamRig(show);
  expect(() => deckZoom(partial, id, point, 2.1, open)).toThrow(/gap/);
  const fitted = deckZoom(partial, id, point, measured(23), open);
  expect(fitted).toMatchObject({ calibrated: true, code: 21845, zoom: 20 });
  expect(deckZoom(partial, id, point, 1.2, open).calibrated).toBe(false);
});

it('does not substitute an unrelated cone for a single reading between DMX steps', () => {
  const { show, f } = setup();
  f.photometry = referencePhotometry(f);
  f.photometry!.samples = [{ zoom: 12, field: 60, lux: 550 }];
  const rig = beamRig(show);
  const axis = deckAim(rig, id, point);
  const target = projected(rig, { ...axis, zoom: 12 });
  expect(target.calibrated).toBe(true);
  expect(() => deckZoom(rig, id, point, target.diameter!, open)).toThrow(/16-bit zoom step/);
});

it('respects both endpoints on descending channels and rejects invalid or unproven travel', () => {
  const { show, f } = setup(reverse(false));
  const rig = beamRig(show);
  const { minimum, maximum } = deckZoom(rig, id, point, 2, open);
  expect(deckZoom(rig, id, point, minimum, open)).toMatchObject({ zoom: 5, code: 255 });
  expect(deckZoom(rig, id, point, maximum, open)).toMatchObject({ zoom: 50, code: 0 });
  const zoom = f.personality!.channels.find((ch) => ch.role === 'zoom')!;
  zoom.range = [0, 254, 5, 50];
  expect(() => deckZoom(beamRig(show), id, point, 3, open)).toThrow(/patch.*zoom/i);
  delete zoom.range;
  expect(() => deckZoom(beamRig(show), id, point, 3, open)).toThrow(/endpoints/);
  delete f.personality;
  expect(() => deckZoom(beamRig(show), id, point, 3, open)).toThrow(/mapped zoom/);
});

it('withholds unsupported optical paths and unreachable positions', () => {
  const { show, f } = setup();
  const rig = beamRig(show);
  for (const diameter of [0, -1, Infinity, NaN])
    expect(() => deckZoom(rig, id, point, diameter, open)).toThrow(/positive/);
  expect(() => deckZoom(rig, id, { x: -1, depth: 0 }, 3, open)).toThrow(/deck/);
  const framing = framePreset('open');
  framing.cuts[0] = 0.6;
  for (const optics of [
    { iris: 0 },
    { iris: -1 },
    { frost: NaN },
    { prism1: 'rivale-65:1@forward50' },
    { framing },
  ])
    expect(() => deckZoom(rig, id, point, 2, { ...open, ...optics })).toThrow(/closed|masked|iris|prism/i);
  f.accessory = { name: 'Fixed lens', transmission: 1, angle: 20 };
  expect(() => deckZoom(beamRig(show), id, point, 2, open)).toThrow(/fixed-angle/);
  delete f.accessory;
  show.venue.width = 100;
  expect(() => deckZoom(beamRig(show), id, point, 3, open)).toThrow(/throw/);
});
