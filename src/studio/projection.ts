import type { Show } from './model';
import type { EffectClip } from './fx';

// Stage-normalized coordinates match the FX renderer. y grows down from grid,
// z grows upstage from the apron. Negative z lies beyond the front of stage.
export type Dot = { x: number; y: number };
export type Projector = Dot & { z: number; name: string; phase: number };
export type ZoneKind = 'audience' | 'performer' | 'crew';
export type Zone = Dot & { z: number; w: number; h: number; d: number; name: string; kind: ZoneKind };
export type ProjectionDesign = {
  projectors: Projector[];
  zones: Zone[];
  clipIds: string[];
  art: Dot[];
  closed: boolean;
  path: Dot[];
  depth: number;
  radius: number;
  beats: number;
};
export type Formation = 'line' | 'arc' | 'wings' | 'ring' | 'foh' | 'towers' | 'floor' | 'canopy';
export type Motif = 'diamond' | 'wave' | 'star' | 'hexagon' | 'tunnelRing' | 'curtain' | 'grid';
export interface CueProjection {
  formation?: Formation;
  motif?: Motif;
  count?: number;
  depth?: number;
  radius?: number;
  beats?: number;
  enabled?: boolean;
}
const VALID_FORMATIONS = new Set<string>(['line', 'arc', 'wings', 'ring', 'foh', 'towers', 'floor', 'canopy']);
const VALID_MOTIFS = new Set<string>(['diamond', 'wave', 'star', 'hexagon', 'tunnelRing', 'curtain', 'grid']);
export function validateCueProjection(p: unknown): asserts p is CueProjection {
  if (!p || typeof p !== 'object' || Array.isArray(p) || Object.getPrototypeOf(p) !== Object.prototype) {
    throw Error('Choose a valid per-cue laser projection override.');
  }
  const r = p as Record<string, unknown>;
  if (!keys(r, ['formation', 'motif', 'count', 'depth', 'radius', 'beats', 'enabled'])) {
    throw Error('Unexpected per-cue projection field.');
  }
  if (r.formation !== undefined && (typeof r.formation !== 'string' || !VALID_FORMATIONS.has(r.formation)))
    throw Error('Choose a valid laser formation.');
  if (r.motif !== undefined && (typeof r.motif !== 'string' || !VALID_MOTIFS.has(r.motif)))
    throw Error('Choose a valid laser motif.');
  if (r.count !== undefined && (typeof r.count !== 'number' || !Number.isInteger(r.count) || r.count < 1 || r.count > projectionLimits.sources))
    throw Error('Set per-cue laser projector count between 1 and 32.');
  if (r.depth !== undefined && (typeof r.depth !== 'number' || !valid(r.depth, -1, 1)))
    throw Error('Set per-cue laser depth between -1 and 1.');
  if (r.radius !== undefined && (typeof r.radius !== 'number' || !valid(r.radius, 0.01, 0.5)))
    throw Error('Set per-cue laser radius between 0.01 and 0.5.');
  if (r.beats !== undefined && (typeof r.beats !== 'number' || !valid(r.beats, 1, 128)))
    throw Error('Set per-cue laser period between 1 and 128 beats.');
  if (r.enabled !== undefined && typeof r.enabled !== 'boolean')
    throw Error('Set per-cue laser enabled flag to true or false.');
}
export const projectionLimits = { sources: 32, zones: 24, points: 24 };
const valid = (v: number, lo = 0, hi = 1) => Number.isFinite(v) && v >= lo && v <= hi;
const label = (v: string) => typeof v === 'string' && v.trim() && v.length <= 128 && !/[\x00-\x1f]/.test(v);
const pt = (p: Dot) => p && valid(p.x) && valid(p.y);
const keys = (v: object, names: string[]) => Object.keys(v).every((k) => names.includes(k));
const pointOnly = (p: Dot) => pt(p) && keys(p, ['x', 'y']);
const list = <T>(a: T[], min: number, max: number, fn: (v: T) => unknown) =>
  Array.isArray(a) && a.length >= min && a.length <= max && Array.from(a).every(fn);
export function validateProjection(d: ProjectionDesign) {
  if (
    !d ||
    !keys(d, ['projectors', 'zones', 'clipIds', 'art', 'closed', 'path', 'depth', 'radius', 'beats']) ||
    !list(
      d.projectors,
      1,
      projectionLimits.sources,
      (p) =>
        pt(p) && keys(p, ['x', 'y', 'z', 'phase', 'name']) && valid(p.z, -1, 1) && valid(p.phase) && label(p.name),
    )
  )
    throw Error('Check virtual projector positions, names and phase.');
  if (
    !list(
      d.zones,
      0,
      projectionLimits.zones,
      (p) =>
        pt(p) &&
        keys(p, ['x', 'y', 'z', 'w', 'h', 'd', 'name', 'kind']) &&
        valid(p.z, -1, 1) &&
        valid(p.w, 0.001, 1) &&
        valid(p.h, 0.001, 1) &&
        valid(p.d, 0.001, 2) &&
        p.w + p.x <= 1.0000001 &&
        p.h + p.y <= 1.0000001 &&
        p.z + p.d <= 1.0000001 &&
        label(p.name) &&
        ['audience', 'performer', 'crew'].includes(p.kind),
    )
  )
    throw Error('Zone bounds must fit the review area.');
  if (!list(d.clipIds, 0, 2048, label) || new Set(d.clipIds).size !== d.clipIds.length)
    throw Error('Choose a valid list of projection clips.');
  if (
    !list(d.art, 2, projectionLimits.points, pointOnly) ||
    !list(d.path, 1, projectionLimits.points, pointOnly) ||
    typeof d.closed !== 'boolean' ||
    !valid(d.depth, -1, 1) ||
    !valid(d.radius, 0.01, 0.5) ||
    !valid(d.beats, 1, 128)
  )
    throw Error('Check artwork points, path and timing.');
}

export function projectionFor(d: ProjectionDesign | undefined, c: EffectClip) {
  return d && c.kind === 'laser' && (!d.clipIds.length || d.clipIds.includes(c.id)) ? d : undefined;
}

// Count alone keeps the operator's projector order. Additional virtual
// projectors interpolate between mounts, leaving the authored bank untouched.
function resizeBank(bank: Projector[], count: number) {
  if (count === bank.length) return bank;
  const active = bank.slice(0, count);
  const extra = count - bank.length;
  const spans = Math.max(1, bank.length - 1);
  for (let i = 0; i < extra; i++) {
    const span = i % spans;
    const a = bank[span];
    // A single mount has no span. Extend a virtual row toward the farther wing.
    const b = bank[span + 1] ?? { ...a, x: a.x < 0.5 ? 0.9 : 0.1 };
    const steps = Math.ceil((extra - span) / spans);
    const t = (1 + Math.floor(i / spans)) / (steps + 1);
    active.push({
      name: 'Virtual ' + (active.length + 1),
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
      phase: a.phase + (b.phase - a.phase) * t,
    });
  }
  return active;
}

/** Resolve the effective 3D laser projection design at a cue's override (if any). */
export function resolveCueProjection(
  base: ProjectionDesign | undefined,
  override: CueProjection | undefined,
): ProjectionDesign | undefined {
  if (!override) return base;
  if (override.enabled === false) return undefined;
  const count = override.count ?? base?.projectors.length ?? 8;
  const projectors = override.formation
    ? makeFormation(override.formation, count)
    : base ? resizeBank(base.projectors, count) : makeFormation('ring', count);
  const motif = override.motif ? makeMotif(override.motif) : undefined;
  return {
    projectors,
    // A cue can add projectors, but cannot supply surveyed occupied areas.
    zones: base?.zones ?? [],
    clipIds: base?.clipIds ?? [],
    art: motif?.art ?? base?.art ?? makeMotif('hexagon').art,
    closed: motif?.closed ?? base?.closed ?? true,
    path: base?.path ?? [
      { x: 0.32, y: 0.32 },
      { x: 0.5, y: 0.19 },
      { x: 0.68, y: 0.32 },
      { x: 0.5, y: 0.48 },
    ],
    depth: override.depth ?? base?.depth ?? 0.12,
    radius: override.radius ?? base?.radius ?? 0.24,
    beats: override.beats ?? base?.beats ?? 16,
  };
}
export function makeFormation(form: Formation, n: number): Projector[] {
  return Array.from({ length: n }, (_, i) => {
    const u = n === 1 ? 0.5 : i / (n - 1),
      edge = Math.abs(2 * u - 1);
    const name = 'P' + String(i + 1).padStart(2, '0');
    if (form === 'ring') {
      // 360° suspended circular laser ring (Coachella Quasar / Tame Impala Halo)
      const a = (i * Math.PI * 2) / Math.max(1, n);
      return {
        name,
        x: 0.5 + 0.34 * Math.cos(a),
        y: 0.16,
        z: 0.52 + 0.32 * Math.sin(a),
        phase: i / Math.max(1, n),
      };
    }
    if (form === 'foh') {
      // Front-of-House / soundboard rear-throw array shooting back toward stage & sandstone
      return {
        name: 'FOH-' + String(i + 1).padStart(2, '0'),
        x: 0.28 + 0.44 * u,
        y: 0.38,
        z: -0.68,
        phase: 0.12 * edge,
      };
    }
    if (form === 'towers') {
      // Vertical flanking stage-left / stage-right laser towers
      const right = i % 2 === 1;
      const tier = Math.floor(i / 2) / Math.max(1, Math.ceil(n / 2) - 1);
      return {
        name: (right ? 'TR-' : 'TL-') + String(Math.floor(i / 2) + 1).padStart(2, '0'),
        x: right ? 0.94 : 0.06,
        y: 0.16 + 0.66 * tier,
        z: 0.34,
        phase: 0.25 * tier,
      };
    }
    if (form === 'floor') {
      // Downstage deck apron upward curtain array
      return {
        name: 'FL-' + String(i + 1).padStart(2, '0'),
        x: 0.08 + 0.84 * u,
        y: 0.94,
        z: 0.14,
        phase: 0.18 * u,
      };
    }
    if (form === 'canopy') {
      // Overhead 2D canopy grid spanning upstage and midstage trusses (Excision / Prydz)
      const cols = Math.max(2, Math.ceil(Math.sqrt(n * 2)));
      const rows = Math.max(1, Math.ceil(n / cols));
      const col = i % cols;
      const row = Math.floor(i / cols);
      return {
        name: 'CN-' + String(i + 1).padStart(2, '0'),
        x: cols === 1 ? 0.5 : 0.1 + 0.8 * (col / (cols - 1)),
        y: 0.12,
        z: rows === 1 ? 0.55 : 0.22 + 0.62 * (row / (rows - 1)),
        phase: (col + row) / Math.max(1, cols + rows),
      };
    }
    return {
      name,
      x: 0.1 + 0.8 * u,
      y: form === 'arc' ? 0.12 + 0.29 * edge ** 2 : form === 'wings' ? 0.46 - 0.34 * edge : 0.24,
      z: form === 'wings' ? 0.24 + 0.54 * edge : 0.78,
      phase: form === 'line' ? 0 : 0.21 * u,
    };
  });
}
export function makeMotif(m: Motif): Pick<ProjectionDesign, 'closed' | 'art'> {
  if (m === 'diamond')
    return {
      closed: true,
      art: [
        { x: 0.5, y: 0 },
        { x: 1, y: 0.5 },
        { x: 0.5, y: 1 },
        { x: 0, y: 0.5 },
      ],
    };
  if (m === 'hexagon')
    return {
      closed: true,
      art: Array.from({ length: 6 }, (_, i) => {
        const a = (i * Math.PI) / 3;
        return { x: 0.5 + 0.48 * Math.cos(a), y: 0.5 + 0.48 * Math.sin(a) };
      }),
    };
  if (m === 'tunnelRing')
    return {
      closed: true,
      art: Array.from({ length: 16 }, (_, i) => {
        const a = (i * Math.PI * 2) / 16;
        return { x: 0.5 + 0.46 * Math.cos(a), y: 0.5 + 0.46 * Math.sin(a) };
      }),
    };
  if (m === 'curtain')
    return {
      closed: false,
      art: Array.from({ length: 12 }, (_, i) => ({ x: i / 11, y: i % 2 === 0 ? 0.08 : 0.92 })),
    };
  if (m === 'grid')
    return {
      closed: false,
      art: [
        { x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.5 }, { x: 0.1, y: 0.5 },
        { x: 0.1, y: 0.9 }, { x: 0.9, y: 0.9 }, { x: 0.5, y: 0.9 }, { x: 0.5, y: 0.1 },
      ],
    };
  if (m === 'wave')
    return {
      closed: false,
      art: Array.from({ length: 19 }, (_, i) => ({ x: i / 18, y: 0.5 - 0.43 * Math.sin((i * Math.PI) / 6) })),
    };
  return {
    closed: true,
    art: Array.from({ length: 10 }, (_, i) => {
      const a = (i * Math.PI) / 5,
        r = i % 2 ? 0.22 : 0.5;
      return { x: 0.5 + r * Math.sin(a), y: 0.5 - r * Math.cos(a) };
    }),
  };
}
export function proposeProjection(
  show: Show,
  formation: Formation,
  motif: Motif,
  count?: number,
): ProjectionDesign {
  const laser = show.effects?.find((f) => f.kind === 'laser' && f.enabled);
  const d: ProjectionDesign = {
    projectors: makeFormation(formation, Math.max(1, Math.min(32, Math.round(count ?? laser?.count ?? 4)))),
    zones: structuredClone(
      show.projection?.zones ?? [
        { kind: 'audience', name: 'Audience', x: 0.04, y: 0.68, z: -1, w: 0.92, h: 0.32, d: 0.96 },
        { kind: 'performer', name: 'Performers', x: 0.24, y: 0.63, z: 0.05, w: 0.52, h: 0.37, d: 0.46 },
        { kind: 'crew', name: 'Stage crew', x: 0.01, y: 0.58, z: 0.05, w: 0.15, h: 0.42, d: 0.9 },
      ],
    ),
    clipIds: [],
    ...makeMotif(motif),
    depth: -0.25,
    radius: 0.16,
    beats: 16,
    path: [
      { x: 0.32, y: 0.32 },
      { x: 0.5, y: 0.19 },
      { x: 0.68, y: 0.32 },
      { x: 0.5, y: 0.48 },
    ],
  };
  validateProjection(d);
  return d;
}
export function projectionCenter(d: ProjectionDesign, p: Projector, beats: number): Dot {
  const phase = p.phase + beats / d.beats,
    n = d.path.length;
  const position = (phase - Math.floor(phase)) * n;
  const i = Math.min(n - 1, Math.floor(position)),
    a = d.path[i],
    b = d.path[(i + 1) % n];
  const t = (1 - Math.cos(Math.PI * (position - i))) * 0.5;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

// Each path leg sweeps the artwork inside a rectangle on its destination
// plane. At a fraction t along any ray, the rectangular bounds are linear in t.
// Clip those six inequalities to a common [0,1] interval. This encloses the
// entire interpolated motion including between frames, possibly over-reporting
// at gaps in the motif and at the corners of diagonal motion.
function crosses(p: Projector, z: Zone, depth: number, x0: number, x1: number, y0: number, y1: number) {
  let lo = 0,
    hi = 1;
  function limit(a: number, b: number) {
    // a + bt >= 0
    if (Math.abs(b) < 1e-12) return a >= -1e-8;
    const edge = (-1e-8 - a) / b;
    if (b > 0) lo = Math.max(lo, edge);
    else hi = Math.min(hi, edge);
    return hi >= lo;
  }
  return (
    limit(p.z - z.z, depth - p.z) &&
    limit(z.z + z.d - p.z, p.z - depth) &&
    limit(p.x - z.x, x1 - p.x) &&
    limit(z.x + z.w - p.x, p.x - x0) &&
    limit(p.y - z.y, y1 - p.y) &&
    limit(z.y + z.h - p.y, p.y - y0)
  );
}
export type ProjectionConflict = { projector: number; zone: number };
export function projectionConflicts(d: ProjectionDesign): ProjectionConflict[] {
  const xs = d.art.map((p) => (p.x * 2 - 1) * d.radius),
    ys = d.art.map((p) => (p.y * 2 - 1) * d.radius);
  const bounds = d.path.map((a, i) => {
    const b = d.path[(i + 1) % d.path.length];
    return [
      Math.min(a.x, b.x) + Math.min(...xs),
      Math.max(a.x, b.x) + Math.max(...xs),
      Math.min(a.y, b.y) + Math.min(...ys),
      Math.max(a.y, b.y) + Math.max(...ys),
    ] as const;
  });
  const out: ProjectionConflict[] = [];
  d.projectors.forEach((p, projector) =>
    d.zones.forEach((z, zone) => {
      if (bounds.some((box) => crosses(p, z, d.depth, ...box))) out.push({ projector, zone });
    }),
  );
  return out;
}

export function projectionReview(d: ProjectionDesign, show: Show) {
  const conflicts = projectionConflicts(d);
  const clips = (show.effects ?? [])
    .filter((c) => projectionFor(d, c))
    .map((c) => ({
      name: c.name,
      id: c.id,
      enabled: c.enabled,
      start: c.start,
      duration: c.duration,
      speed: c.speed,
      color: c.color,
    }));
  const missing = d.clipIds.filter((id) => !clips.some((c) => c.id === id));
  return {
    purpose: 'Virtual design for specialist review only. No exposure or clearance calculation.',
    venue: show.venue,
    basis:
      'Normalized stage width x, grid-to-floor y and upstage depth z. z < 0 is in front. Zones use their minimum corner and extents. Verify all areas against the current venue.',
    method:
      'Base design only. Full path swept rectangular bounds. May over-report. Excludes cue overrides, unlinked clips, obstructions, reflections and equipment behavior. Use Audience review for the scored intervals.',
    cueOverrides: show.cues.flatMap((cue, i) => cue.projection ? [{
      id: cue.id, start: cue.time, end: show.cues[i + 1]?.time ?? show.duration, projection: cue.projection,
    }] : []),
    design: d,
    clips,
    missing,
    missingAreas: (['audience', 'performer', 'crew'] as const).filter(
      (k) => !d.zones.some((z) => z.kind === k),
    ),
    conflicts: conflicts.map(({ projector, zone }) => ({
      projector: projector + 1,
      source: d.projectors[projector].name,
      zone: zone + 1,
      area: d.zones[zone].name,
    })),
  };
}
