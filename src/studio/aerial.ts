// House-facing paths are visualizer choreography. They never supply yoke
// coordinates to DMX. Pan 0 faces the house, with signed tilt off the mount.
export const housePaths = {
  canopy: 'House · Opening fan',
  lattice: 'House · Scissors',
  rake: 'House · Side sweep',
  zipper: 'House · Zipper',
  search: 'House · Searchlights',
  wavefront: 'House · Tilt wave',
  flyout: 'House · Fly out',
} as const;
export type HousePath = keyof typeof housePaths;
export function isHousePath(path?: string): path is HousePath {
  return !!path && Object.hasOwn(housePaths, path);
}
export interface Formation {
  side: number;
  fraction: number;
  index: number;
}
// Keep mirror pairs in phase. Index alternates odd/even beams, depth adds
// parallax between flown pipes. A tilt bar has no pan motor.
export function aerialPose(
  path: HousePath,
  rank: Formation,
  depth: number,
  floor: boolean,
  batten: boolean,
  clock: number,
  travel = 0.9,
  spread = 0.86,
  phase = 0.5,
  roll = 0,
) {
  const { side, fraction: u, index } = rank;
  const sign = index % 2 ? -1 : 1;
  const theta = clock + phase * (u * Math.PI * 2 + depth * 1.7);
  const sweep = Math.sin(theta);
  const open = 0.5 + 0.5 * Math.cos(clock + depth * phase);
  let lift = 0,
    pan = 0;
  switch (path) {
    case 'canopy':
      pan = side * (2 + u * 37) * (0.37 + 0.63 * open);
      lift = 0.42 + 0.29 * sweep + 0.22 * u;
      break;
    case 'lattice':
      pan = -side * (11 + 31 * u + 14 * Math.sin(clock + depth)) + sign * 7;
      lift = 0.49 + 0.21 * sign + 0.2 * Math.cos(theta);
      break;
    case 'rake':
      pan = 44 * Math.sin(clock + 0.55 * depth) + side * u * 11;
      lift = 0.5 + 0.37 * Math.cos(clock + phase * depth + side * u * 0.4);
      break;
    case 'zipper':
      pan = side * (sign * 18 + u * 20 * Math.cos(clock));
      lift = 0.5 + 0.44 * sign * sweep;
      break;
    case 'search':
      pan = side * (u * 21 + 24 * sweep);
      lift = 0.5 + 0.45 * Math.cos(theta * 1.3 + sign * 0.32);
      break;
    case 'wavefront':
      pan = side * u * 8;
      lift = 0.5 + 0.47 * Math.sin(clock + phase * 6.28 * (0.76 * depth + side * u * 0.52));
      break;
    case 'flyout': {
      const bloom = (0.5 + 0.5 * Math.cos(clock * 1.4 - u * phase * 2)) ** 2;
      pan = side * ((8 + u * 40) * bloom - 13 * (1 - bloom));
      lift = 0.1 + 0.85 * bloom;
      break;
    }
  }
  if (batten && Math.abs(Math.sin((roll * Math.PI) / 180)) > 0.707) {
    // An upright batten pivots about a vertical hinge. The motor fans the
    // sheet sideways rather than tipping the long axis into the floor.
    const yaw = path === 'wavefront' ? side * (lift - 0.45) * 70 : pan;
    return { pan: yaw * (0.25 + 0.75 * spread) * travel, tilt: 87, zoom: 3 + lift * 5 };
  }
  const elevation = floor ? 51 + lift * 28 : batten ? 50 + lift * 37 : 64 + lift * 24;
  return {
    pan: batten ? 0 : pan * (0.25 + 0.75 * spread) * travel,
    tilt: (floor ? 62 : 76) + (elevation - (floor ? 62 : 76)) * travel,
    zoom: batten ? 3 + lift * 6 : 2.25 + 1.8 * lift,
  };
}
