import type { Fixture } from './model';
import type { Aim, Point } from './heads';
import { goboSlots, wheelMotion, wheelSelector, splitWheel, previewTurns } from './goboSlots';
import { isVl } from './vlOptics';

// Rehearsal estimates until an operator enters observations. Angles are
// deflections from the main axis, not beam diameters or zoom settings.
export const estimatedFit = { circular: 6, linear: 9, travel: 360, rpm: 60 };
export function activeFit(f: Fixture) {
  return f.prismFit && f.prismFit.catalog === f.personality?.catalog ? f.prismFit : undefined;
}

type Insert = { token: string; home: boolean };
export function prismOptics(f: Fixture) {
  const p = f.personality;
  if (!p?.catalog) return;
  function insert(key: 'prism1' | 'prism2'): Insert | undefined {
    const slot = goboSlots(f, key)[1];
    if (!slot || !p) return;
    return { token: slot.value, home: p.channels[wheelSelector(p, key)].value === slot.byte };
  }
  const ring = insert('prism1'),
    line = insert('prism2');
  if (!ring || !line) return;
  const facets = isVl(p.catalog) ? 3 : p.catalog.startsWith('rivale-') ? 5 : 4;
  return { ring, line, facets, capacity: facets * 4 };
}

type Optics = NonNullable<ReturnType<typeof prismOptics>>;
type Fit = typeof estimatedFit;
const rad = Math.PI / 180;
function angle(insert: Insert, token: string | undefined, time: number, fit: Fit) {
  if (!token) return insert.home ? 0 : undefined;
  if (splitWheel(token) !== insert.token) return;
  const m = wheelMotion(token);
  if (!m) return 0;
  if (m.kind !== 'index') return previewTurns(m, time, fit.rpm) * Math.PI * 2;
  const start = isVl(token.split(':', 1)[0]) ? 0.5 : 0;
  return (m.percent * 0.01 - start) * fit.travel * rad;
}

// Write up to 20 lateral slopes in the housing's own pupil frame.
// Expansion happens only for inserted optics. No phase state accumulates
// between frames, so scrubbing or pausing produces the same image.
export function splitSlopes(
  out: Float64Array,
  optics: Optics,
  aim: Pick<Aim, 'prism1' | 'prism2'>,
  time: number,
  fit: Fit = estimatedFit,
) {
  const a = angle(optics.ring, aim.prism1, time, fit);
  const b = angle(optics.line, aim.prism2, time, fit);
  if (a === undefined && b === undefined) return 1;
  const n = a === undefined ? 1 : optics.facets,
    m = b === undefined ? 1 : 4;
  const radius = a === undefined ? 0 : Math.tan(fit.circular * rad);
  const half = b === undefined ? 0 : Math.tan(fit.linear * rad);
  const dx = Math.cos(b ?? 0) * half,
    dy = Math.sin(b ?? 0) * half;
  let j = 0;
  for (let i = 0; i < n; i++) {
    const phase = (a ?? 0) + (2 * Math.PI * i) / n;
    const x = radius * Math.cos(phase),
      y = radius * Math.sin(phase);
    for (let k = 0; k < m; k++) {
      const t = (2 * k) / 3 - 1;
      out[j++] = x + t * dx;
      out[j++] = y + t * dy;
    }
  }
  return n * m;
}
export type Basis = { ray: Point; right: Point; up: Point };
export const emptyBasis = (): Basis => {
  const point = () => ({ x: 0, y: 0, depth: 0 });
  return { ray: point(), right: point(), up: point() };
};
const dims = ['x', 'y', 'depth'] as const;
// Minimal rotation from the centre ray onto each facet. Rotate the gate
// and artwork with it, keeping both perpendicular to the deflected ray.
export function facetBasis(out: Basis, base: Basis, u: number, v: number) {
  const z = 1 / Math.sqrt(1 + u * u + v * v);
  const x = u * z,
    y = v * z;
  for (const d of dims) {
    const r = base.right[d],
      h = base.up[d],
      axis = base.ray[d];
    const correction = axis + (x * r + y * h) / (1 + z);
    out.ray[d] = z * axis + x * r + y * h;
    out.right[d] = r - x * correction;
    out.up[d] = h - y * correction;
  }
  return out;
}
