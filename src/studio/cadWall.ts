import { wallLayout } from '../walls/panelPlot';
import { arrange, exitFade, transitionAt, type Scene, type Score } from '../walls/score';
import type { Fixture, Show } from './model';
import { recordingHash, recordingLength } from './nightfallRecording';
import {
  bindWall,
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
  /** Revised shot index of the first new cut or changed image, if present. */
  firstEdit?: number;
  /** One full-width scenic screen with no corresponding patch of RGB tiles. */
  scenic?: true;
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

// A splice writes out an automatic transition if the new index would
// otherwise play a different one. An explicit operator choice must survive.
function sameShot(a: Scene, i: number, b: Scene, j: number) {
  return transitionAt(a, i) === transitionAt(b, j) &&
    Object.keys({ ...a, ...b }).every(k =>
      (k === 'transition' && !a.transition) || a[k as keyof Scene] === b[k as keyof Scene],
    );
}

function sameSettings(a: Score, b: Score) {
  // Missing events run the automatic flash track. An empty array mutes it.
  return a.mask === b.mask && a.mesh === b.mesh && a.fit === b.fit && a.blend === b.blend &&
    a.mix === b.mix && a.events?.length === b.events?.length &&
    !a.events?.some(({ time, kind, strength }, i) => {
      const event = b.events![i];
      return time !== event.time || kind !== event.kind || strength !== event.strength;
    });
}

// Preserve the actual pinned frames, including the next shot's fade. Locate
// new images by time so the preview opens on the edit, not a shortened lead.
function reviewShots(original: ProjectWall, next: ProjectWall) {
  if (original === next) return;
  if (original.music !== next.music || original.duration !== next.duration)
    throw Error('Resolve the wall recording and duration before transferring cabinet choices.');
  const before = original.score.scenes,
    after = next.score.scenes;
  const global = !sameSettings(original.score, next.score);
  const index = new Map(before.map((s, i) => [s.time, i]));
  let first: number | undefined;
  for (const [j, other] of after.entries()) {
    const i = index.get(other.time);
    if (i === undefined) {
      first ??= j;
      continue;
    }
    index.delete(other.time);
    const shot = before[i], end = before[i + 1], revisedEnd = after[j + 1];
    const changed = !sameShot(shot, i, other, j);
    if (changed) first ??= j;
    if (shot.pinned && (global || changed || end?.time !== revisedEnd?.time ||
        (end && revisedEnd && exitFade(shot, end) !== exitFade(other, revisedEnd))))
      throw Error(
        'The revision changes pinned wall shot ' + (i + 1) + ' or its fade. Restore it before transferring.',
      );
  }
  for (const i of index.values())
    if (before[i].pinned) throw Error('The revision removes pinned wall shot ' + (i + 1) + '.');
  return first ?? (global || index.size ? 0 : undefined);
}

function arena(show: Show) {
  return show.fixtures.length === 48 && show.fixtures[0]?.id === 'night-arena-1' &&
    !show.fixtures.some(f => f.kind === 'matrix');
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
  const scenic = arena(before) && arena(revised);
  let original = before.wallScore;
  // On the small Nightfall stage, compare the original built-in screen
  // only when a section edit already attached a revised score.
  if (!original && scenic && before.name === 'Nightfall' && before.beatSha256 === recordingHash &&
      before.duration === recordingLength && projectWall(revised)) {
    original = bindWall(before, { format: 'open-ambilight/walls-1', scenes: arrange(), mix: 0, mask: 0, mesh: false });
  }
  if (!original) {
    if (plan.mode !== 'existing' || overrides.size)
      throw Error('Save a video wall score before mapping cabinets.');
    return { show: revised };
  }
  const wall = revised.wallScore ?? original;
  const firstEdit = reviewShots(original, wall);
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
        firstEdit !== undefined ||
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
      ...(firstEdit !== undefined ? { firstEdit } : {}),
      ...(scenic ? { scenic: true } : {}),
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
