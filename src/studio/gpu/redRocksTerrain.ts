import { bowlPoint } from '../redBowl';
import { rockRoom, studies } from '../rockPlots';
import type { Show } from '../model';
import survey from './redRocksHeight.json';

// Site identity survives a rename or a new touring patch via the house pieces.
// The three older touring studies predate the house object IDs. Never replace
// the landscape of an unrelated festival just because its backdrop is rock.
export function isRedRocksSite(show: Show) {
  const v = show.venue;
  return v.backdrop === 'rock' &&
    v.width === rockRoom.width && v.height === rockRoom.height && v.depth === rockRoom.depth &&
    (show.set?.some(p => p.id.startsWith('venue-redrocks-piece-')) ||
      Object.values(studies).some(name => name === show.name));
}

export function readRelief() {
  const bytes = atob(survey.deltaDm);
  if (bytes.length !== 2 * survey.x.length * survey.z.length) throw Error('Invalid Red Rocks elevation grid.');
  let sum = 0;
  const rise = Float32Array.from({ length: bytes.length / 2 }, (_, i) => {
    const d = bytes.charCodeAt(2 * i) | (bytes.charCodeAt(2 * i + 1) << 8);
    sum += (d << 16) >> 16;
    return sum / 10;
  });
  return { x: survey.x, z: survey.z, rise };
}

// Fit the earth under the existing virtual deck and seating. The DEM is
// bare ground, not a seat survey. Retain real elevations beyond the transition.
function grade(x: number, z: number, terrain: number) {
  const setback = -z;
  const middle = Math.min(70, Math.max(1, 1 + (setback - 6.5) / 1.22));
  const side = bowlPoint(middle, 1);
  const bank = Math.max(25, side.x + 8);
  const outside = Math.max(Math.abs(x) - bank, setback - 101, z - 21);
  if (outside >= 5) return terrain;
  const t = Math.max(0, outside / 5);
  const under = Math.min(terrain, side.rise - 1.45);
  return under + (terrain - under) * t * t * (3 - 2 * t);
}

let cached: ReturnType<typeof createTerrain> | undefined;
export function redRocksTerrain() {
  return cached ??= createTerrain();
}

function createTerrain() {
  const { x, z, rise } = readRelief();
  const cols = x.length;
  const rows = z.length;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      rise[k] = grade(x[i], z[j], rise[k]);
    }
  }
  // +X is audience right, +Z upstage, +Y down. Store one smooth normal per
  // sample so grazing light rakes across strata instead of revealing the grid.
  const normals = new Float32Array(3 * rise.length);
  const indices: number[] = [];
  for (let j = 0; j < rows; j++) {
    const b = Math.max(0, j - 1), f = Math.min(rows - 1, j + 1);
    for (let i = 0; i < cols; i++) {
      const l = Math.max(0, i - 1), r = Math.min(cols - 1, i + 1);
      const k = j * cols + i;
      const nx = (rise[j * cols + l] - rise[j * cols + r]) / (x[r] - x[l]);
      const nz = (rise[b * cols + i] - rise[f * cols + i]) / (z[f] - z[b]);
      const length = Math.hypot(nx, 1, nz);
      normals[3 * k] = nx / length;
      normals[3 * k + 1] = -1 / length;
      normals[3 * k + 2] = nz / length;
      if (i === cols - 1 || j === rows - 1) continue;
      // Use the shorter diagonal to preserve ridgelines on either bearing.
      const a = k, c = a + cols + 1, d = a + cols;
      if (Math.abs(rise[a] - rise[c]) < Math.abs(rise[a + 1] - rise[d]))
        indices.push(a, a + 1, c, a, c, d);
      else indices.push(a, a + 1, d, a + 1, c, d);
    }
  }
  return { x, z, rise, normals, indices: new Uint16Array(indices) };
}
