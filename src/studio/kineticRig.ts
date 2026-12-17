/**
 * Automated kinetic rigging & hoist motion (Justice Hyperdrama robotic pods,
 * Phish / Chris Kuroda CyberHoist trusses, Tame Impala tilting Halo ring,
 * tracking video walls).
 *
 * Purely deterministic & time-addressed: scrubbing or seeking restores the exact
 * physical truss pose and propagates world-space offsets to every hung fixture.
 * Rehearsal/pre-visualization only — never transmits physical hoist commands.
 */
import type { Cue, Fixture, Show, Venue } from './model';
import { origin, transform, type Point3, type SetPiece } from './scenic';

export const kineticMotions = {
  static: 'Cue target only',
  wave: 'Hoist wave',
  breathe: 'Vertical breathe',
  chevron: 'Articulated chevron',
  tiltSweep: 'Halo tilt sweep',
  splitOpen: 'Split & open',
  orbit: 'Precession orbit',
} as const;

export type KineticMotion = keyof typeof kineticMotions;

export interface KineticPose {
  liftY?: number;
  slideX?: number;
  slideZ?: number;
  pitch?: number;
  roll?: number;
  yaw?: number;
}

export interface KineticConfig {
  motion: KineticMotion;
  liftRange?: number;
  slideRange?: number;
  tiltRange?: number;
  speed?: number;
  phase?: number;
  /** Advisory CyberHoist speed limit in m/s for rehearsal feasibility checks. */
  maxHoistSpeed?: number;
  /** Rehearsal-only boundary marker; never authorizes physical motor output. */
  simulatedOnly?: true;
}

const VALID_MOTIONS = new Set<string>(Object.keys(kineticMotions));
const numIn = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

export function validateKineticConfig(k: unknown): asserts k is KineticConfig {
  if (!k || typeof k !== 'object' || Array.isArray(k) || Object.getPrototypeOf(k) !== Object.prototype) {
    throw Error('Choose a valid kinetic automation configuration.');
  }
  const r = k as Record<string, unknown>;
  const allowed = new Set(['motion', 'liftRange', 'slideRange', 'tiltRange', 'speed', 'phase', 'maxHoistSpeed', 'simulatedOnly']);
  if (Object.keys(r).some((key) => !allowed.has(key))) throw Error('Unexpected kinetic configuration field.');
  if (typeof r.motion !== 'string' || !VALID_MOTIONS.has(r.motion)) throw Error('Choose a valid kinetic motion.');
  if (r.liftRange !== undefined && !numIn(r.liftRange, 0, 15)) throw Error('Set kinetic lift range from 0 to 15 m.');
  if (r.slideRange !== undefined && !numIn(r.slideRange, 0, 15)) throw Error('Set kinetic slide range from 0 to 15 m.');
  if (r.tiltRange !== undefined && !numIn(r.tiltRange, 0, 90)) throw Error('Set kinetic tilt range from 0° to 90°.');
  if (r.speed !== undefined && !numIn(r.speed, 0, 4)) throw Error('Set kinetic speed from 0 to 4.');
  if (r.phase !== undefined && !numIn(r.phase, 0, 1)) throw Error('Set kinetic phase from 0 to 1.');
  if (r.maxHoistSpeed !== undefined && !numIn(r.maxHoistSpeed, 0.05, 5)) throw Error('Set hoist speed limit from 0.05 to 5 m/s.');
  if (r.simulatedOnly !== undefined && r.simulatedOnly !== true) throw Error('Invalid simulatedOnly flag.');
}

export function validateKineticPose(p: unknown): asserts p is KineticPose {
  if (!p || typeof p !== 'object' || Array.isArray(p) || Object.getPrototypeOf(p) !== Object.prototype) {
    throw Error('Choose a valid kinetic cue pose.');
  }
  const r = p as Record<string, unknown>;
  const allowed = new Set(['liftY', 'slideX', 'slideZ', 'pitch', 'roll', 'yaw']);
  if (Object.keys(r).some((key) => !allowed.has(key))) throw Error('Unexpected kinetic cue pose field.');
  for (const k of ['liftY', 'slideX', 'slideZ'] as const) {
    if (r[k] !== undefined && !numIn(r[k], -25, 25)) throw Error(`Set kinetic ${k} from −25 to 25 m.`);
  }
  for (const k of ['pitch', 'roll', 'yaw'] as const) {
    if (r[k] !== undefined && !numIn(r[k], -180, 180)) throw Error(`Set kinetic ${k} from −180° to 180°.`);
  }
}

export function validateCueKinetic(map: unknown, pieceIds: ReadonlySet<string>): void {
  if (!map || typeof map !== 'object' || Array.isArray(map) || Object.getPrototypeOf(map) !== Object.prototype) {
    throw Error('Expected a kinetic pose map keyed by set piece ID.');
  }
  for (const [id, pose] of Object.entries(map as Record<string, unknown>)) {
    if (pieceIds.size && !pieceIds.has(id)) throw Error(`Kinetic cue references missing set piece "${id}".`);
    validateKineticPose(pose);
  }
}

function sCurve(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function proceduralOffset(k: KineticConfig, beat: number, sideSign: number): Required<KineticPose> {
  const tau = Math.PI * 2;
  const speed = k.speed ?? 1;
  const phase = (k.phase ?? 0) * tau;
  const lift = k.liftRange ?? 0;
  const slide = k.slideRange ?? 0;
  const tilt = k.tiltRange ?? 0;
  const angle = (beat / 16) * speed * tau + phase;

  switch (k.motion) {
    case 'wave':
      return {
        liftY: lift * Math.sin(angle),
        slideX: 0,
        slideZ: 0,
        pitch: tilt * Math.cos(angle),
        roll: 0,
        yaw: 0,
      };
    case 'breathe':
      return {
        liftY: lift * (0.5 - 0.5 * Math.cos(angle)),
        slideX: 0,
        slideZ: slide * 0.4 * Math.sin(angle),
        pitch: 0,
        roll: 0,
        yaw: 0,
      };
    case 'chevron': {
      // Alternating robotic pods articulate into mirrored V-chevrons (Justice Hyperdrama)
      const s = Math.sin(angle);
      return {
        liftY: lift * 0.65 * Math.sin(angle * 0.5),
        slideX: 0,
        slideZ: slide * 0.5 * s,
        pitch: tilt * 0.6 * Math.cos(angle),
        roll: sideSign * tilt * s,
        yaw: 0,
      };
    }
    case 'tiltSweep':
      return {
        liftY: lift * 0.35 * Math.sin(angle * 0.5),
        slideX: 0,
        slideZ: 0,
        pitch: tilt * Math.sin(angle),
        roll: tilt * 0.55 * Math.cos(angle * 0.5),
        yaw: 0,
      };
    case 'splitOpen': {
      const open = 0.5 - 0.5 * Math.cos(angle);
      return {
        liftY: lift * open,
        slideX: sideSign * slide * open,
        slideZ: -slide * 0.35 * open,
        pitch: tilt * 0.5 * open,
        roll: sideSign * tilt * 0.4 * open,
        yaw: sideSign * tilt * 0.25 * open,
      };
    }
    case 'orbit':
      // Circular Halo/UFO precession tilt (Tame Impala)
      return {
        liftY: lift * 0.4 * Math.sin(angle * 0.5),
        slideX: 0,
        slideZ: 0,
        pitch: tilt * Math.sin(angle),
        roll: tilt * Math.cos(angle),
        yaw: 0,
      };
    default:
      return { liftY: 0, slideX: 0, slideZ: 0, pitch: 0, roll: 0, yaw: 0 };
  }
}

export function hasKineticRig(show: Show): boolean {
  return !!(
    show.set?.some((p) => p.kinetic !== undefined) ||
    show.cues.some((c) => c.kinetic && Object.keys(c.kinetic).length > 0)
  );
}

export interface KineticEvaluation {
  set: SetPiece[];
  /** Updated fixture clones for fixtures hung on animated pieces. */
  fixtures: Fixture[];
  /** Per-piece animated delta transforms (useful for attached WallSurfaces & PSN export). */
  deltas: Map<string, Required<KineticPose>>;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function inverseTransform(p: SetPiece, center: Point3, worldPt: Point3): Point3 {
  const rad = Math.PI / 180;
  const [sy, cy, sx, cx, sz, cz] = [
    Math.sin(p.yaw * rad),
    Math.cos(p.yaw * rad),
    Math.sin(p.pitch * rad),
    Math.cos(p.pitch * rad),
    Math.sin(p.roll * rad),
    Math.cos(p.roll * rad),
  ];
  const dx = worldPt[0] - center[0];
  const dy = worldPt[1] - center[1];
  const dz = worldPt[2] - center[2];
  // Invert yaw (Y), then pitch (X), then roll (Z) matching scenic.ts transform()
  const a = cy * dx - sy * dz;
  const c = sy * dx + cy * dz;
  const b = cx * dy + sx * c;
  const z = -sx * dy + cx * c;
  const x = cz * a + sz * b;
  const y = -sz * a + cz * b;
  return [x, y, z];
}

/**
 * Evaluate live animated set pieces and propagate 3D rigid transforms to all
 * fixtures hung on moving trusses/pods.
 */
export function evaluateKineticSet(
  show: Show,
  time: number,
  cue?: Cue,
  previous?: Cue,
  mix = 1,
): KineticEvaluation {
  const pieces = show.set ?? [];
  const deltas = new Map<string, Required<KineticPose>>();
  if (!pieces.length) return { set: pieces, fixtures: show.fixtures, deltas };

  const beat = (time * show.bpm) / 60;
  const t = sCurve(mix);
  const byId = new Map(show.fixtures.map((f) => [f.id, f]));
  const updatedFixtures = new Map<string, Fixture>();
  const { width: W, height: H, depth: D } = show.venue;

  const animatedSet = pieces.map((piece) => {
    const cueTarget = cue?.kinetic?.[piece.id];
    const prevTarget = previous?.kinetic?.[piece.id];
    if (!piece.kinetic && !cueTarget && !prevTarget) return piece;

    const sideSign = piece.x < W * 0.5 - 0.05 ? -1 : piece.x > W * 0.5 + 0.05 ? 1 : 1;
    const proc = piece.kinetic
      ? proceduralOffset(piece.kinetic, beat, sideSign)
      : { liftY: 0, slideX: 0, slideZ: 0, pitch: 0, roll: 0, yaw: 0 };

    const interp = (k: keyof KineticPose) => {
      const a = prevTarget?.[k] ?? 0;
      const b = cueTarget?.[k] ?? 0;
      return (previous ? a + (b - a) * t : b) + proc[k];
    };

    const delta: Required<KineticPose> = {
      liftY: interp('liftY'),
      slideX: interp('slideX'),
      slideZ: interp('slideZ'),
      pitch: interp('pitch'),
      roll: interp('roll'),
      yaw: interp('yaw'),
    };
    deltas.set(piece.id, delta);

    const moved: SetPiece = {
      ...piece,
      x: piece.x + delta.slideX,
      y: Math.max(0.05, piece.y + delta.liftY),
      z: piece.z + delta.slideZ,
      pitch: piece.pitch + delta.pitch,
      roll: piece.roll + delta.roll,
      yaw: piece.yaw + delta.yaw,
    };

    // Rigidly transform every fixture hung on this animated truss/pod
    if (piece.hung?.length) {
      const oldCenter = origin(piece, show.venue, byId);
      const newCenter: Point3 = [moved.x, moved.y, moved.z];
      if (oldCenter) {
        const toNewWorld = transform(moved, newCenter);
        for (const fid of piece.hung) {
          const f = byId.get(fid);
          if (!f) continue;
          const worldPt: Point3 = [f.x * W, (1 - f.y) * H, f.depth * D];
          const local = inverseTransform(piece, oldCenter, worldPt);
          const nextPt = toNewWorld(local[0], local[1], local[2]);
          updatedFixtures.set(fid, {
            ...f,
            x: clamp01(nextPt[0] / W),
            y: clamp01(1 - nextPt[1] / H),
            depth: clamp01(nextPt[2] / D),
            rotation: ((f.rotation + delta.roll + 180) % 360 + 360) % 360 - 180,
          });
        }
      }
    }
    return moved;
  });

  if (!updatedFixtures.size) return { set: animatedSet, fixtures: show.fixtures, deltas };
  return {
    set: animatedSet,
    fixtures: show.fixtures.map((f) => updatedFixtures.get(f.id) ?? f),
    deltas,
  };
}

export interface KineticSpeedWarning {
  pieceId: string;
  pieceName: string;
  cueIndex: number;
  requiredSpeedMs: number;
  limitMs: number;
}

/**
 * Audit every cue-to-cue kinetic hoist transition against each piece's maxHoistSpeed
 * (default 1.5 m/s, matching typical CyberHoist / Tait Navigator venue limits).
 */
export function auditKineticSpeeds(show: Show): KineticSpeedWarning[] {
  const warnings: KineticSpeedWarning[] = [];
  const pieces = new Map((show.set ?? []).map((p) => [p.id, p]));
  for (let i = 1; i < show.cues.length; i++) {
    const prev = show.cues[i - 1];
    const curr = show.cues[i];
    const ids = new Set([
      ...Object.keys(prev.kinetic ?? {}),
      ...Object.keys(curr.kinetic ?? {}),
    ]);
    const window = Math.max(0.1, curr.fade || (curr.time - prev.time));
    for (const id of ids) {
      const piece = pieces.get(id);
      if (!piece) continue;
      const a = prev.kinetic?.[id];
      const b = curr.kinetic?.[id];
      const dist = Math.hypot(
        (b?.slideX ?? 0) - (a?.slideX ?? 0),
        (b?.liftY ?? 0) - (a?.liftY ?? 0),
        (b?.slideZ ?? 0) - (a?.slideZ ?? 0),
      );
      const speed = dist / window;
      const limit = piece.kinetic?.maxHoistSpeed ?? 1.5;
      if (speed > limit + 1e-6) {
        warnings.push({
          pieceId: id,
          pieceName: piece.name,
          cueIndex: i,
          requiredSpeedMs: Number(speed.toFixed(2)),
          limitMs: limit,
        });
      }
    }
  }
  return warnings;
}

export interface PsnTrackerSnapshot {
  id: number;
  name: string;
  pos: [number, number, number];
  ori: [number, number, number];
  status: number;
}

/** Export animated kinetic pieces as PosiStageNet (PSN) tracker snapshots for media/console sync. */
export function kineticToPsnTrackers(
  evaluation: KineticEvaluation,
  venue: Venue,
): PsnTrackerSnapshot[] {
  const out: PsnTrackerSnapshot[] = [];
  evaluation.set.forEach((p, idx) => {
    if (!p.kinetic && !evaluation.deltas.has(p.id)) return;
    // PSN coordinate convention: center-stage origin X right, Y elevation up, Z toward audience
    out.push({
      id: idx + 1,
      name: p.name,
      pos: [
        Number((p.x - venue.width * 0.5).toFixed(4)),
        Number(p.y.toFixed(4)),
        Number((venue.depth * 0.5 - p.z).toFixed(4)),
      ],
      ori: [
        Number(((p.pitch * Math.PI) / 180).toFixed(4)),
        Number(((p.yaw * Math.PI) / 180).toFixed(4)),
        Number(((p.roll * Math.PI) / 180).toFixed(4)),
      ],
      status: 1,
    });
  });
  return out;
}
