import { describe, expect, it } from 'vitest';
import { computeFixtureLedCoords } from '../../engine/stageDesigner';
import { cameraAngles, cameraFor } from '../gpu/camera';
import { hazeRange } from '../gpu/haze';
import { SheetPlan } from '../gpu/sheets';
import { type Frame } from '../engine';
import { isLamp } from '../heads';
import { createShow, fixture } from '../presets';
import { buildScenery } from '../gpu/scenery';

const venue = { width: 34, height: 14, depth: 20 };
function bar(ledCount = 20, rotation = 90) {
  return fixture('strip', 'truss', 0.5, 0.3, 0.74, {
    optic: 'batten',
    ledCount,
    width: 0.08,
    rotation,
    zoom: 4,
    tilt: 90,
  });
}

describe('House beams and audience views', () => {
  it('projects narrow forward throws past the crowd without extending a wide wash or rear focus', () => {
    const start = venue.depth * 0.82;
    const narrow = hazeRange(venue, start, -1, Math.tan((2 * Math.PI) / 180));
    const wash = hazeRange(venue, start, -1, Math.tan((21 * Math.PI) / 180));
    const rear = hazeRange(venue, start, 1, 0.02);
    expect(start - narrow).toBeLessThan(-0.85 * venue.depth);
    expect(wash).toBe(rear);
    expect(narrow).toBeGreaterThan(wash);
    expect(narrow).toBeLessThanOrEqual(venue.width * 1.14);
  });
  it('keeps center audience heads in the lower part of the new camera framing', () => {
    for (const pose of cameraAngles.slice(4)) {
      const { project } = cameraFor(venue, pose, 1024, 550);
      const head = project(0.5, 0.98, -0.25);
      expect(head.y).toBeGreaterThan(550 * 0.68);
      expect(head.y).toBeLessThan(550);
      expect(head.x).toBeGreaterThan(0);
      expect(head.x).toBeLessThan(1024);
    }
  });
});

describe('Batten and hybrid optical sheets', () => {
  it('keeps the full Waves rig within the geometry budget and preserves its vertical tilt lines', () => {
    const show = createShow('waves');
    const paths = new Map(show.fixtures.map((f) => [f.id, computeFixtureLedCoords(f)]));
    const plan = new SheetPlan(show.fixtures, paths);
    const frame: Frame = {
      rgb: new Map(show.fixtures.map((f) => [f.id, new Uint8Array(3 * f.ledCount).fill(128)])),
      aim: new Map(),
    };
    expect(plan.populate(show.venue, frame)).toBe(132);
    expect(plan.rows.filter((row) => row.f.optic === 'hybrid')).toHaveLength(12);
    for (const [i, { f }] of plan.rows.entries()) {
      if (f.optic !== 'batten') continue;
      expect(plan.data[i * 16 + 9]).toBeCloseTo(1);
      expect(plan.data[i * 16 + 3]).toBeCloseTo(0.5);
    }
    expect(buildScenery(show).indices.length / 3).toBeLessThan(85000);
  });
  it('keeps the physical width of a one-zone panel in the visualizer', () => {
    const f = { ...bar(1, 0), optic: 'hybrid' as const };
    const plan = new SheetPlan([f], new Map([[f.id, computeFixtureLedCoords(f)]]));
    expect(plan.populate(venue, { rgb: new Map([[f.id, Uint8Array.of(40, 60, 120)]]), aim: new Map() })).toBe(1);
    expect(plan.data[3]).toBeCloseTo((venue.width * f.width) / 2);
    expect(plan.data[8]).toBeCloseTo(1);
    expect(plan.data[14]).toBe(1);
  });
  it('follows the actual projected endpoints and preserves all 20 independent cell colors', () => {
    const f = bar(),
      path = computeFixtureLedCoords(f);
    const plan = new SheetPlan([f], new Map([[f.id, path]]));
    const rgb = Uint8Array.from({ length: 60 }, (_, i) => (i * 11) % 256);
    const frame: Frame = {
      rgb: new Map([[f.id, rgb]]),
      aim: new Map([[f.id, { tilt: 88, pan: -27, zoom: 5 }]]),
    };
    const copy = structuredClone(frame);
    expect(isLamp(f)).toBe(false);
    expect(plan.populate(venue, frame)).toBe(1);
    expect(plan.data[3]).toBeCloseTo((venue.height * f.width) / 2);
    expect(plan.data[8]).toBeCloseTo(0);
    expect(plan.data[9]).toBeCloseTo(1);
    expect(plan.data[4]).toBeLessThan(0);
    expect(plan.data[6]).toBeLessThan(-0.8);
    expect(plan.data[14]).toBe(20);
    for (let i = 0; i < 20; i++) {
      expect([...plan.cells.subarray(i * 4, i * 4 + 3)]).toEqual([...rgb.subarray(i * 3, i * 3 + 3)]);
    }
    expect(frame).toEqual(copy);
  });
  it('excludes plain strips, black cells and disabled sheets from the volumetric pass', () => {
    const dark = bar(),
      muted = bar(),
      wide = bar(12, 0),
      plain = bar();
    plain.optic = undefined;
    muted.enabled = false;
    wide.optic = 'hybrid';
    wide.zoom = 42;
    const plan = new SheetPlan([dark, muted, wide, plain], new Map());
    expect(plan.rows).toHaveLength(3);
    const frame: Frame = {
      rgb: new Map(
        [dark, muted, wide, plain].map((f) => [
          f.id,
          new Uint8Array(3 * f.ledCount).fill(f === dark ? 0 : 120),
        ]),
      ),
      aim: new Map(),
    };
    expect(plan.populate(venue, frame)).toBe(1);
    expect(plan.data[14]).toBe(12);
    expect(plan.data[15]).toBeLessThan(-0.2);
    frame.rgb.clear();
    expect(plan.populate(venue, frame)).toBe(0);
  });
  it('uses one frustum per strip and averages longer spans into the optical texture', () => {
    const fixtures = Array.from({ length: 132 }, () => bar(40));
    const plan = new SheetPlan(fixtures, new Map());
    const rgb = Uint8Array.from({ length: 120 }, (_, i) => (i % 6 < 3 ? 20 : 120));
    const frame: Frame = { rgb: new Map(fixtures.map((f) => [f.id, rgb])), aim: new Map() };
    expect(plan.populate(venue, frame)).toBe(132);
    expect(plan.cells.byteLength).toBeLessThan(12000);
    expect(plan.cells[(131 * 20 + 19) * 4]).toBe(70);
    expect(plan.data[16 * 131 + 12]).toBe(60);
    expect(plan.data[16 * 131 + 13]).toBe(8);
  });
});
