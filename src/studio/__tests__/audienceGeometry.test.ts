import { it, expect } from 'vitest';
import { bowlReview, bowlVolumes } from '../audienceGeometry';
import { bowlPoint, bowlSegments, endSeat, seatU, seatValid } from '../redBowl';
import { createShow } from '../presets';
import { proposeProjection } from '../projection';
import { rockRoom } from '../rockPlots';

function study(level: number) {
  const show = createShow('four');
  show.venue = { ...rockRoom };
  const design = proposeProjection(show, 'line', 'diamond', 1);
  const y = 1 - level / show.venue.height;
  design.projectors = [{ x: 0.5, y, z: 0.5, name: 'Study', phase: 0 }];
  design.path = [{ x: 0.5, y }];
  design.art = [
    { x: 0.49, y: 0.5 },
    { x: 0.51, y: 0.5 },
  ];
  design.depth = -0.05;
  design.radius = 0.01;
  return { show, design };
}

it('covers every eligible modeled seat on the curved rows and distinguishes the mix break', () => {
  const volumes = bowlVolumes(2);
  let seats = 0;
  for (let r = 1; r <= 70; r++) {
    const boxes = volumes.filter((v) => v.row === r);
    const audience = boxes.filter((v) => v.kind === 'audience');
    for (let i = 1; i <= endSeat(r); i++) {
      if (!seatValid(r, i)) continue;
      seats++;
      const { x, rise, z } = bowlPoint(r, seatU(r, i));
      if (
        !audience.some(
          (box) =>
            box.d0 <= -z &&
            -z <= box.d1 &&
            box.x0 <= x &&
            x <= box.x1 &&
            box.h0 <= rise &&
            box.h1 >= rise + 2,
        )
      )
        throw Error('Uncovered ' + r + ' / ' + i);
    }
    const centre = boxes.filter((v) => v.x0 <= 0 && v.x1 >= 0).map((v) => v.kind);
    expect([...new Set(centre)]).toEqual([r >= 8 && r <= 15 ? 'crew' : 'audience']);
  }
  expect(seats).toBe(8765);
});

it('catches an intersection high in the bowl beyond both the drawing plane and the mixing position', () => {
  const { show, design } = study(12);
  const report = bowlReview(show, design, 2);
  expect(report.unresolved).toEqual([]);
  expect(report.sources).toEqual([{ x: 0, height: 12, distance: -10 }]);
  expect(report.rows).toHaveLength(70);
  expect(report.rows[69].rise).toBeCloseTo(30.48);
  expect(report.rows[69].distance).toBeCloseTo(-bowlPoint(70, 0.5).z);
  expect(report.rows.slice(0, 15).every((r) => !r.crew.length && !r.projectors.length)).toBe(true);
  expect(report.rows.filter((r) => r.projectors.length).map((r) => r.row)).toEqual([26, 27, 28, 29]);
  expect(bowlReview(show, design, 3).rows[23].projectors).toEqual([0]);
});

it('keeps FOH crew separate and includes a ray tangent to the top of the occupied interval', () => {
  const { show, design } = study(bowlPoint(11, 0.5).rise + 2);
  const row = bowlReview(show, design, 2).rows[10];
  expect(row.crew).toEqual([0]);
  expect(row.projectors).toEqual([]);
  expect(bowlReview(show, design, 1.99).rows[10].crew).toEqual([]);
  const boundary = bowlPoint(11, bowlSegments(11)[0][1]).x;
  const x = 0.5 + boundary / show.venue.width;
  design.projectors[0].x = design.path[0].x = x;
  const overlap = bowlReview(show, design, 2).rows[10];
  expect(overlap.crew).toEqual([0]);
  expect(overlap.projectors).toEqual([0]);
});

it('covers movement between poses including the closing leg and reports each source once per row', () => {
  const { show, design } = study(12);
  const y = design.projectors[0].y;
  const a = { x: 0.1, y },
    b = { x: 0.9, y };
  for (const point of [a, b]) {
    design.path = [point];
    expect(bowlReview(show, design, 2).rows[26].projectors).toEqual([]);
  }
  design.path = [a, { x: 0.1, y: 1 }, { x: 0.9, y: 1 }, b];
  design.projectors.push({ ...design.projectors[0], phase: 0.68 });
  expect(bowlReview(show, design, 2).rows[26].projectors).toEqual([0, 1]);
});

it('handles off-centre sources and artwork offsets in renderer coordinates', () => {
  const { show, design } = study(12);
  design.projectors[0].x = 0.75;
  design.path = [{ x: 0.75, y: design.projectors[0].y }];
  design.art = [
    { x: 0.5, y: 0.95 },
    { x: 0.5, y: 1 },
  ];
  design.radius = 0.4;
  const report = bowlReview(show, design, 2);
  expect(report.sources[0].x).toBe(8.5);
  expect(report.slopes[0]?.low).toBeCloseTo((-0.4 * 14) / 11);
  expect(report.slopes[0]?.high).toBeCloseTo((-0.9 * 0.4 * 14) / 11);
  expect(report.rows[26].projectors).toEqual([]);
  design.art.push({ x: 0.5, y: 0.5 });
  expect(bowlReview(show, design, 2).rows[26].projectors).toEqual([0]);
});

it('marks coplanar, rearward and unmodeled projections unresolved and rejects invalid occupancy', () => {
  const { show, design } = study(11);
  design.depth = 0.5;
  design.projectors.push({ ...design.projectors[0], z: 0.25 }, { ...design.projectors[0], z: 0.75 });
  const report = bowlReview(show, design, 2);
  expect(report.unresolved).toEqual([0, 1]);
  expect(report.slopes).toEqual([undefined, undefined, { low: 0, high: 0 }]);
  expect(report.rows.find((r) => r.projectors.length)?.projectors).toEqual([2]);
  for (const height of [0, -1, NaN, Infinity]) expect(() => bowlReview(show, design, height)).toThrow();
  show.venue.backdrop = 'stage';
  expect(bowlReview(show, design, 2)).toMatchObject({ rows: [], unresolved: [0, 1, 2] });
});
