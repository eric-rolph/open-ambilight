import { describe, expect, it, vi } from 'vitest';
import { cameraAngles, cameraFor } from '../gpu/camera';
import { fixturePoint, hang, hungOffset, moveHung, moveMember } from '../hanging';
import { drawMounts, drawingView, pieceDrag, slideFixture, type PositionView } from '../positionDrawing';
import { positionStudy } from '../positionStudy';
import { createShow } from '../presets';
import { origin, transform, type Point3 } from '../scenic';
import type { Plot } from '../scenicPlot';

vi.mock('../ui', () => ({ esc: String }));

function close(actual: Point3, expected: Point3) {
  expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 6));
}

const viewport = { w: 829, h: 415 };
const plot: Plot = { left: 60, bottom: 340, scale: 14, handles: [], bounds: [] };
const cameras = cameraAngles.map(({ name }, angle) => ({ name, angle, ...viewport }));

describe('Lighting position studies', () => {
  it.each([
    { theatre: true, template: 'theatre', count: 36, rows: [12, 8, 8] },
    { theatre: false, template: 'amphitheatre', count: 400, rows: [24, 24, 24, 24, 8, 8, 8, 8, 8, 8] },
  ])(
    'fits the $template supports to existing patch coordinates and fixture numbers',
    ({ theatre, template, count, rows }) => {
      const s = positionStudy(theatre);
      const source = createShow(template);
      expect(s.fixtures).toHaveLength(count);
      expect(s.scenic).toBe(false);
      expect(s.venue).toEqual(source.venue);
      expect(s.fixtures.map(({ id, ...f }) => f)).toEqual(source.fixtures.map(({ id, ...f }) => f));
      expect(s.set!.map((p) => p.hung!.length)).toEqual(rows);
      const linked = s.set!.flatMap((p) => p.hung!);
      const spanCount = rows.reduce((n, m) => n + m, 0);
      expect(linked).toEqual(s.fixtures.slice(0, spanCount).map((f) => f.id));
      for (const [i, p] of s.set!.entries()) {
        const tower = !theatre && i >= 4;
        expect(p.roll).toBe(tower ? -90 : 0);
        const span = p.width - 1;
        for (const [j, id] of p.hung!.entries()) {
          const x = span * (j / (rows[i] - 1) - 0.5);
          close(hungOffset(s, i, id), [x, tower ? 0 : -0.5, 0]);
        }
        expect(hang(s, i, p.hung!, 'line', 0.5, tower ? 0 : 0.5)).toBe(s);
      }
    },
  );
});

describe('Drawing a lighting position', () => {
  it.each(cameras)('matches the GPU and drags in elevation or on the deck in $name', (view) => {
    const s = positionStudy();
    const v = s.venue;
    const i = 2,
      p = s.set![i];
    const start: Point3 = [p.x, p.y, p.z];
    const gpu = cameraFor(v, cameraAngles[view.angle], view.w, view.h);
    const a = gpu.project(p.x / v.width, 1 - p.y / v.height, p.z / v.depth);
    expect(drawingView(s, view)(start)).toEqual(a);
    for (const flat of [false, true]) {
      const goal: Point3 = [p.x + 0.72, p.y - (flat ? 0 : 0.3), p.z + (flat ? 0.46 : 0)];
      const b = gpu.project(goal[0] / v.width, 1 - goal[1] / v.height, goal[2] / v.depth);
      const q = pieceDrag(s, p, start, view, b.x - a.x, b.y - a.y, flat, 0);
      close([q.x, q.y, q.z], goal);
      const moved = moveHung(
        s,
        s.set!.map((piece) => (piece === p ? q : piece)),
      );
      expect(moved.fixtures[0]).toBe(s.fixtures[0]);
      for (const id of p.hung!) close(hungOffset(moved, i, id), hungOffset(s, i, id));
    }
  });

  it.each(cameras)(
    'slides a lamp in either direction along a truss and a vertical tower in $name',
    (view) => {
      const s = positionStudy();
      const project = drawingView(s, view);
      for (const i of [1, 5]) {
        const p = s.set![i],
          id = p.hung![4];
        const f = s.fixtures.find((f) => f.id === id)!;
        const world = transform(p, [p.x, p.y, p.z]);
        const [x, y, z] = hungOffset(s, i, id);
        const a = project(fixturePoint(f, s.venue));
        for (const step of [0.64, -0.47]) {
          const goal: Point3 = [x + step, y, z];
          const b = project(world(...goal));
          const offset = slideFixture(s, p, f, view, b.x - a.x, b.y - a.y, 0);
          close(offset, goal);
          const moved = moveMember(s, i, id, offset);
          expect(moved.fixtures.filter((fixture, j) => fixture !== s.fixtures[j])).toHaveLength(1);
          close(hungOffset(moved, i, id), goal);
        }
      }
    },
  );

  it('projects a compound rotation and snaps only the local width axis across plan, elevation, side and 3D', () => {
    const s = positionStudy(true);
    const p = s.set![0],
      id = p.hung![0];
    Object.assign(p, { x: 11, y: 5, z: 4.5, width: 5, yaw: -35, pitch: 18, roll: 34 });
    const rig = moveMember(s, 0, id, [-0.64, 0.17, -0.3]);
    const f = rig.fixtures[0];
    const world = transform(p, [p.x, p.y, p.z]);
    const elevations: PositionView[] = [
      { view: 'plan', plot },
      { view: 'front', plot },
      { view: 'side', plot },
    ];
    for (const view of [...elevations, ...cameras]) {
      const project = drawingView(rig, view);
      const a = project(fixturePoint(f, rig.venue));
      const b = project(world(1.36, 0.17, -0.3));
      const dx = b.x - a.x,
        dy = b.y - a.y;
      // Off-axis pointer movement should not move the lamp off its bar.
      close(slideFixture(rig, p, f, view, dx - 0.3 * dy, dy + 0.3 * dx, 0.1), [1.4, 0.17, -0.3]);
      for (const sign of [-1, 1])
        close(slideFixture(rig, p, f, view, sign * 100 * dx, sign * 100 * dy, 0), [sign * 2.5, 0.17, -0.3]);
    }
  });

  it('uses the same ordinate signs as the three orthographic drawings', () => {
    const s = positionStudy(true);
    const point: Point3 = [4, 6, 8];
    expect(drawingView(s, { view: 'front', plot })(point)).toEqual({ x: 116, y: 256 });
    expect(drawingView(s, { view: 'side', plot })(point)).toEqual({ x: 172, y: 256 });
    expect(drawingView(s, { view: 'plan', plot })(point)).toEqual({ x: 116, y: 228 });
  });

  it('rejects an end-on slide and a deck ray parallel to the horizon', () => {
    const s = positionStudy();
    const p = s.set![0],
      f = s.fixtures[0];
    expect(() => slideFixture(s, p, f, { view: 'side', plot }, 10, 2, 0)).toThrow(/view/i);
    expect(() => slideFixture(s, s.set![4], s.fixtures[96], { view: 'plan', plot }, 10, 2, 0)).toThrow(
      /view/i,
    );
    const view = cameras[0];
    const cam = cameraFor(s.venue, cameraAngles[0], view.w, view.h);
    const center: Point3 = [p.x, s.venue.height - cam.eye[1], p.z];
    expect(() => pieceDrag(s, { ...p, y: center[1] }, center, view, 0, 30, true, 0)).toThrow(/balcony/i);
  });

  it.each([cameras[4], cameras[5]])(
    'avoids a full-stage jump from a two-pixel Shift-drag in $name',
    (view) => {
      const s = positionStudy();
      const p = s.set![0];
      const center: Point3 = [p.x, p.y, p.z];
      for (const dy of [-2, 2]) {
        expect(() => pieceDrag(s, p, center, view, 0, dy, true, 0)).toThrow(/balcony/i);
        const raised = pieceDrag(s, p, center, view, 0, dy, false, 0);
        expect(raised.z).toBe(p.z);
        const move = pieceDrag(s, p, center, cameras[3], 0, dy, true, 0);
        expect(move.y).toBe(p.y);
        expect(Math.abs(move.z - p.z)).toBeLessThan(1);
      }
    },
  );

  it('snaps a fixture-relative piece in local metres while keeping its anchor fixed', () => {
    const s = positionStudy(true),
      f = s.fixtures[0];
    const p = { ...s.set![0], hung: undefined, fixtureId: f.id, x: 0.1, y: -0.2, z: 0.3 };
    const center = origin(p, s.venue, new Map([[f.id, f]]))!;
    const view = cameras[3],
      project = drawingView(s, view);
    const a = project(center);
    const b = project([center[0] + 0.57, center[1] - 0.39, center[2]]);
    const q = pieceDrag(s, p, center, view, b.x - a.x, b.y - a.y, false, 0.25);
    expect(q.fixtureId).toEqual(f.id);
    close([q.x, q.y, q.z], [0.75, -0.5, 0.3]);
  });

  it('draws numbered member handles in patch order, brings the selected lamp to the front and removes stale controls', () => {
    const s = positionStudy(true);
    const svg = {
      clientWidth: viewport.w,
      clientHeight: viewport.h,
      setAttribute: vi.fn(),
      replaceChildren: vi.fn(),
      innerHTML: '',
    };
    const el = svg as unknown as SVGSVGElement;
    drawMounts(el, s, 1, cameras[3], s.fixtures[14].id);
    expect(svg.setAttribute).toHaveBeenCalledWith('viewBox', '0 0 829 415');
    expect(svg.innerHTML).toContain('data-position="move"');
    const handles = [...svg.innerHTML.matchAll(/data-member="(\d+)"/g)].map((m) => +m[1]);
    expect(handles).toEqual([12, 13, 15, 16, 17, 18, 19, 14]);
    expect(svg.innerHTML).not.toMatch(/NaN|Infinity/);
    drawMounts(el, s, -1, cameras[3]);
    expect(svg.replaceChildren).toHaveBeenCalledOnce();
  });
});
