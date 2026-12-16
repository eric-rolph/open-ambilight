import { cameraAngles, cameraFor, type Viewpoint } from './gpu/camera';
import type { Fixture, Venue } from './model';
import { seatAt, seatInRow, seatU, type HouseView } from './redBowl';

const angles = ['front', 'left', 'right', 'balcony', 'houseLeft', 'houseRight', 'audience'] as const;
export const pairedAngles = Object.fromEntries(cameraAngles.map(({ name }, i) => [angles[i], name]));
export const houseAngles = { mix: 'Mix position', bowl: 'Full bowl', seat: 'Choose a seat' };

export function comparisonPose(id: string, house: HouseView): Viewpoint {
  if (id === 'seat' || id === 'mix' || id === 'bowl')
    return { yaw: 0, elevation: 0, zoom: 1, house: { ...house, view: id } };
  return cameraAngles[angles.findIndex(key => key === id)] ?? cameraAngles[0];
}

// Preserve the side of the room when rows change length. An adjacent step
// across the mix position must skip the gap instead of trapping the spinner.
export function changeSeat(house: HouseView, key: 'row' | 'seat', value: number): HouseView {
  if (!Number.isFinite(value)) return house;
  if (key === 'row') {
    const next = seatAt(value, seatU(house.row, house.seat));
    return { ...house, row: next.row, seat: next.seat };
  }
  const step = Math.sign(value - house.seat);
  return { ...house, seat: seatInRow(house.row, value, step) };
}

// The two render surfaces share a 16:10 projection. Position the locator at
// the base of the fixture, regardless of movement, intensity or enabled state.
export function locateMount(venue: Venue, pose: Viewpoint, f: Fixture) {
  const camera = cameraFor(venue, pose, 16, 10);
  const xyz = [f.x * venue.width, f.y * venue.height, f.depth * venue.depth];
  const depth = xyz.reduce((z, x, i) => z + (x - camera.eye[i]) * camera.forward[i], 0);
  if (depth < camera.near || depth > camera.far) return;
  const point = camera.project(f.x, f.y, f.depth);
  const x = point.x / 16, y = point.y / 10;
  if (x >= 0 && x <= 1 && y >= 0 && y <= 1) return { x, y };
}
