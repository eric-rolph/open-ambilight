import { describe, it, expect } from 'vitest';
import { changeSeat, comparisonPose, locateMount, pairedAngles } from '../cadCamera';
import { seatAt, seatU, seatValid } from '../redBowl';
import { cameraAngles, cameraFor } from '../gpu/camera';
import { createShow, fixture } from '../presets';

describe('CAD camera match', () => {
  it('shares Studio camera names and poses and keeps seat edits off the main view', () => {
    const selected = { ...seatAt(40), standing: true, fit: true, crowd: 'seated' as const };
    expect(Object.values(pairedAngles)).toEqual(cameraAngles.map(a => a.name));
    for (const [i, key] of Object.keys(pairedAngles).entries()) {
      expect(comparisonPose(key, selected)).toEqual(cameraAngles[i]);
    }
    for (const view of ['seat', 'mix', 'bowl']) {
      const position = comparisonPose(view, selected);
      expect(position).toEqual({ yaw: 0, elevation: 0, zoom: 1, house: { ...selected, view } });
    }
    expect(selected.view).toBe('seat');
  });

  it('preserves lateral placement, skips the mix desk in either direction and bounds the input', () => {
    const initial = { ...seatAt(50), seat: 124, standing: true };
    const next = changeSeat(initial, 'row', 70);
    expect(seatU(next.row, next.seat)).toBeCloseTo(seatU(initial.row, initial.seat), 1);
    expect(next.standing).toBe(true);
    expect(changeSeat(next, 'row', Number.NaN)).toBe(next);
    expect(changeSeat(next, 'row', -200).row).toBe(1);
    expect(changeSeat(next, 'seat', 190).seat).toBe(24);
    const start = { ...initial, row: 10, seat: 44 };
    const across = changeSeat(start, 'seat', 45);
    expect(across.seat).toBe(61);
    expect(changeSeat(across, 'seat', 60)).toEqual(start);
    for (let row = 1; row <= 70; row++) {
      const v = changeSeat(initial, 'row', row);
      expect(seatValid(v.row, v.seat)).toBe(true);
    }
  });

  it('projects a selected mount into the same 16:10 lens and omits offscreen and behind-camera markers', () => {
    const venue = { ...createShow().venue, backdrop: 'rock' as const };
    const f = fixture('moving_head', 'truss', .55, .45, .4);
    for (const view of ['front', 'balcony', 'audience', 'seat', 'mix', 'bowl']) {
      const p = comparisonPose(view, seatAt(51));
      const camera = cameraFor(venue, p, 640, 400);
      const point = camera.project(f.x, f.y, f.depth);
      const m = locateMount(venue, p, f);
      expect(m?.x).toBeCloseTo(point.x / 640, 7);
      expect(m?.y).toBeCloseTo(point.y / 400, 7);
    }
    expect(locateMount(venue, cameraAngles[0], { ...f, x: 200 })).toBeUndefined();
    expect(locateMount(venue, cameraAngles[0], { ...f, depth: -200 })).toBeUndefined();
  });
});
