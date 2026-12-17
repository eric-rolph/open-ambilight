import { wallLayout } from '../walls/panelPlot';
import { exitFade, transitionAt, type Scene } from '../walls/score';
import type { Fixture, Show } from './model';
import {
  projectWall,
  validCabinetId,
  validateProjectWall,
  type ProjectWall,
  type WallMapping,
  type WallUV,
} from './projectWall';

/** Only decisions travel in a CAD review file. Derive every transform again
 * from the authenticated original and the resolved drawing on each review. */
export type CadWallPlan = {
  mode: 'existing' | 'keep' | 'fit';
  overrides?: { id: string; mode: 'keep' | 'fit'; source?: string }[];
};

export type CadWallPanel = {
  id: string;
  name: string;
  prior?: WallUV;
  fit?: WallUV;
  after?: WallUV;
  source?: string;
  reason?: 'removed' | 'muted' | 'wiring' | 'replaced';
  moved: boolean;
  locked: boolean;
  changed: boolean;
  wouldChange: boolean;
  /** Largest corner displacement in normalized image coordinates. */
  shift: number;
};

export type CadWallReport = {
  active: boolean;
  attached: boolean;
  panels: CadWallPanel[];
  before: number;
  after: number;
  added: number;
  removed: number;
  moved: number;
  changed: number;
  wouldChange: number;
  locked: number;
  dormant: number;
  muted: number;
  newMuted: number;
  cuts: number;
  pinned: number;
};

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Check the video wall choices and cabinet IDs in the CAD review.');
}
export function validateWallPlan(value: unknown): CadWallPlan {
  const plan = value as CadWallPlan;
  check(plan && typeof plan === 'object' && Object.getPrototypeOf(plan) === Object.prototype);
  check(Object.keys(plan).every((k) => k === 'mode' || k === 'overrides'));
  check(plan.mode === 'existing' || plan.mode === 'keep' || plan.mode === 'fit');
  if (!Object.hasOwn(plan, 'overrides')) return { mode: plan.mode };
  const entries = plan.overrides;
  check(Array.isArray(entries) && entries.length <= 8192);
  const seen = new Set<string>();
  for (const p of entries) {
    check(p && typeof p === 'object' && Object.getPrototypeOf(p) === Object.prototype);
    check(Object.keys(p).every((k) => k === 'id' || k === 'mode' || k === 'source'));
    check(validCabinetId(p.id) && !seen.has(p.id) && (p.mode === 'keep' || p.mode === 'fit'));
    if (Object.hasOwn(p, 'source')) check(p.mode === 'keep' && validCabinetId(p.source));
    seen.add(p.id);
  }
  return { mode: plan.mode, overrides: entries.map((p) => ({ ...p })) };
}

const byId = (rows: WallMapping) => new Map(rows.map(({ id, uv }) => [id, uv]));
const copy = (uv?: WallUV): WallUV | undefined => uv && [...uv];

// A rotated or mirrored cabinet can have the same centre and span and still
// project different pixels at every edge. Compare all four matching corners.
function distance(a?: WallUV, b?: WallUV) {
  if (!a || !b) return 0;
  const [u, v, xu, xv, yu, yv] = a.map((n, i) => n - b[i]);
  let shift = 0;
  for (const x of [-0.5, 0.5])
    for (const y of [-0.5, 0.5])
      shift = Math.max(shift, Math.hypot(u + x * xu + y * yu, v + x * xv + y * yv));
  // Ignore round-off from MVR coordinates and the float32 instance buffer.
  return shift < 1e-6 ? 0 : shift;
}

function moved(a: Fixture, b: Fixture) {
  return (['x', 'y', 'depth', 'width', 'height', 'rotation'] as const).some(
    (k) => Math.abs(a[k] - b[k]) > 1e-9,
  );
}

function unavailable(f?: Fixture): CadWallPanel['reason'] {
  if (!f) return 'removed';
  if (f.kind !== 'matrix') return 'replaced';
  if ('projection' in f && f.projection) return 'wiring';
  return f.enabled ? undefined : 'muted';
}

// A lighting rescore may accompany a drawing. If a wall edit accompanied it
// too, protect the actual pinned frames, including the next shot's fade.
function preserveShots(original: ProjectWall, next: ProjectWall) {
  if (original === next) return;
  if (original.music !== next.music || original.duration !== next.duration)
    throw Error('Resolve the wall recording and duration before transferring cabinet choices.');
  const before = original.score.scenes,
    after = next.score.scenes;
  const index = new Map(after.map((s, i) => [s.time, i]));
  for (const [i, shot] of before.entries()) {
    if (!shot.pinned) continue;
    const j = index.get(shot.time),
      other = j === undefined ? undefined : after[j];
    const end = before[i + 1],
      revisedEnd = j === undefined ? undefined : after[j + 1];
    if (
      j === undefined ||
      !other ||
      [...Object.keys(shot), ...Object.keys(other)].some(
        (k) => shot[k as keyof Scene] !== other[k as keyof Scene],
      ) ||
      transitionAt(shot, i) !== transitionAt(other, j) ||
      end?.time !== revisedEnd?.time ||
      (end && revisedEnd && exitFade(shot, end) !== exitFade(other, revisedEnd))
    )
      throw Error(
        'The revision changes pinned wall shot ' + (i + 1) + ' or its fade. Restore it before transferring.',
      );
  }
}

/** Compare by stable Studio fixture ID, after CAD identity reconciliation.
 * Existing locks remain dormant when a device is absent or unavailable.
 * Only the project's visual rehearsal map can change. No fixture, output,
 * pixel program, media route or cue is created or modified here. */
export function transferWall(
  before: Show,
  revised: Show,
  choices?: CadWallPlan,
): { show: Show; report?: CadWallReport } {
  const plan: CadWallPlan = choices === undefined ? { mode: 'existing' } : validateWallPlan(choices);
  const overrides = new Map(plan.overrides?.map((p) => [p.id, p]));
  const original = before.wallScore;
  if (!original) {
    if (plan.mode !== 'existing' || overrides.size)
      throw Error('Save a video wall score before mapping cabinets.');
    return { show: revised };
  }
  const wall = revised.wallScore ?? original;
  preserveShots(original, wall);
  const prior = byId(wallLayout(before));
  const fit = byId(wallLayout({ ...revised, wallScore: undefined }));
  const left = new Map(before.fixtures.map((f) => [f.id, f]));
  const right = new Map(revised.fixtures.map((f) => [f.id, f]));
  const muted = new Set(
    revised.fixtures.filter((f) => !f.enabled && unavailable(f) === 'muted').map((f) => f.id),
  );
  const newMuted = [...muted].filter((id) => !prior.has(id) && unavailable(left.get(id)) !== 'muted').length;
  const locks = byId(original.mapping ?? []);
  const sources = new Map<string, string>();
  for (const [id, p] of overrides) {
    if (!fit.has(id) && !muted.has(id))
      throw Error('Choose a rectangular wall cabinet on the revised drawing.');
    if (p.mode === 'keep' && !prior.has(p.source ?? id))
      throw Error('Choose an enabled source cabinet from the original wall.');
  }
  // Every source comes from the original snapshot. Swapping two destinations
  // or copying a removed tile onto a replacement never reads another edit.
  // A new or readdressed unit starts muted. It can receive an explicit
  // assignment for later use, but never alters fit or joins a group command.
  for (const id of new Set([...fit.keys(), ...overrides.keys()])) {
    const edit = overrides.get(id);
    const mode = edit?.mode ?? plan.mode;
    const source = edit?.source ?? id;
    if (mode === 'fit') locks.delete(id);
    else if (mode === 'keep' && prior.has(source)) {
      locks.set(id, prior.get(source)!);
      sources.set(id, source);
    }
  }
  const next = structuredClone(wall);
  if (locks.size) next.mapping = Array.from(locks, ([id, uv]) => ({ id, uv: [...uv] }));
  else delete next.mapping;
  validateProjectWall(next);
  const show = { ...revised, wallScore: next };
  const panels: CadWallPanel[] = [];
  let added = 0,
    removed = 0,
    relocated = 0,
    locked = 0,
    changed = 0,
    wouldChange = 0;
  for (const id of new Set([...prior.keys(), ...fit.keys(), ...muted])) {
    const old = prior.get(id),
      auto = fit.get(id);
    const a = left.get(id),
      b = right.get(id);
    const pinned = (!!auto || muted.has(id)) && locks.has(id);
    const after = auto ? (locks.get(id) ?? auto) : undefined;
    const shift = distance(old, after);
    const row: CadWallPanel = {
      id,
      name: auto || muted.has(id) ? b!.name : a!.name,
      prior: copy(old),
      fit: copy(auto),
      after: copy(after),
      source: pinned ? (sources.get(id) ?? id) : undefined,
      reason: auto ? undefined : unavailable(b),
      moved: !!old && !!auto && moved(a!, b!),
      locked: pinned,
      shift,
      changed: !!shift,
      wouldChange: !!distance(old, auto),
    };
    if (!old && auto) added++;
    if (old && !auto) removed++;
    if (row.moved) relocated++;
    if (row.locked && auto) locked++;
    if (row.changed) changed++;
    if (row.wouldChange) wouldChange++;
    panels.push(row);
  }
  return {
    show,
    report: {
      active: !!(
        added ||
        removed ||
        relocated ||
        newMuted ||
        changed ||
        wouldChange ||
        locks.size ||
        original.mapping?.length
      ),
      attached: !!projectWall(show),
      panels,
      before: prior.size,
      after: fit.size,
      added,
      removed,
      moved: relocated,
      changed,
      wouldChange,
      locked,
      dormant: locks.size - locked,
      muted: muted.size,
      newMuted,
      cuts: next.score.scenes.length,
      pinned: next.score.scenes.filter((s) => s.pinned).length,
    },
  };
}
