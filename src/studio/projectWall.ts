import { validateWallData, type Score } from '../walls/scoreData';
import type { Show } from './model';

/** Cabinet centre and the two signed edge vectors in image space.
 * UV(x,y) = centre + (x - 0.5) * X + (y - 0.5) * Y. */
export type WallUV = [u: number, v: number, xu: number, xv: number, yu: number, yv: number];
export type WallMapping = { id: string; uv: WallUV }[];

/** Rehearsal data. Slots are logical numbers, never media URLs, live
 * connections or output routes. Wall times stay in original song seconds. */
export type ProjectWall = { music: string; duration: number; score: Score; mapping?: WallMapping };

const fields = ['music', 'duration', 'score', 'mapping'];
const digest = (hash: unknown): hash is string => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash);

export function validCabinetId(id: unknown): id is string {
  return typeof id === 'string' && !!id.trim() && id.length <= 128 &&
    !/[\x00-\x1f]/.test(id) && !Object.hasOwn(Object.prototype, id);
}

function validUV(uv: WallUV) {
  if (!Array.isArray(uv) || uv.length !== 6) return false;
  for (const n of uv) if (!Number.isFinite(n) || Math.abs(n) > 10000) return false;
  // Test the axes at GPU precision, preserving rotated and mirrored images.
  // Reject collapsed or near-parallel vectors even if doubles look distinct.
  const [, , a, b, c, d] = uv.map(Math.fround);
  return Math.abs(a * d - b * c) > Math.max(1e-12, 1e-7 * Math.hypot(a, b) * Math.hypot(c, d));
}

/** A touring show can temporarily lose cabinets. Match by stable ID only,
 * keeping absent units dormant until they return or a designer releases them. */
export function validateWallMapping(mapping: WallMapping) {
  if (!Array.isArray(mapping) || mapping.length > 8192)
    throw Error('Use up to 8,192 cabinet locks on a video wall.');
  const ids = new Set<string>();
  for (const [i, entry] of mapping.entries()) {
    if (
      !entry || typeof entry !== 'object' || Object.getPrototypeOf(entry) !== Object.prototype ||
      Object.keys(entry).some(k => k !== 'id' && k !== 'uv') ||
      !validCabinetId(entry.id) || ids.has(entry.id) || !validUV(entry.uv)
    )
      throw Error('Check the fixture ID and image coordinates for wall cabinet lock ' + (i + 1) + '.');
    ids.add(entry.id);
  }
}

export function validateProjectWall(wall: ProjectWall) {
  if (
    !wall || typeof wall !== 'object' || Object.getPrototypeOf(wall) !== Object.prototype ||
    Object.keys(wall).some(k => !fields.includes(k)) ||
    !digest(wall.music) || !Number.isFinite(wall.duration) || wall.duration < 1 || wall.duration > 86400 ||
    wall.score?.format !== 'open-ambilight/walls-1'
  )
    throw Error('Check the saved wall score, recording fingerprint and duration.');
  // An offline score still has to validate against its own original timeline.
  validateWallData(wall.score, wall.duration);
  if (wall.mapping !== undefined) validateWallMapping(wall.mapping);
}

export function bindWall(show: Show, score: Score): ProjectWall {
  if (!digest(show.beatSha256)) throw Error('Attach a recording with a SHA-256 fingerprint to save this wall.');
  // Shot edits, imports and assistant redrafts share the approved cabinet map.
  const mapping = show.wallScore?.mapping;
  const wall = {
    music: show.beatSha256, duration: show.duration, score,
    ...(mapping === undefined ? {} : { mapping }),
  };
  validateProjectWall(wall);
  return structuredClone(wall);
}

// Used during playback after validation at the project boundary. Avoid
// parsing or copying the cuts on every render. Switching audio or fitting
// the timeline preserves a detached edit until its own clock returns.
export function projectWall(show: Pick<Show, 'wallScore' | 'beatSha256' | 'duration'>): Score | undefined {
  const wall = show.wallScore;
  if (wall && wall.music === show.beatSha256 && wall.duration === show.duration && digest(wall.music) &&
      wall.duration >= 1 && wall.duration <= 86400)
    return wall.score;
}
