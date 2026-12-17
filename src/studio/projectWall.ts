import { validateWallData, type Score } from '../walls/scoreData';
import type { Show } from './model';

/** Rehearsal data. Slots are logical numbers, never media URLs, live
 * connections or output routes. Wall times stay in original song seconds. */
export type ProjectWall = { music: string; duration: number; score: Score };

const fields = ['music', 'duration', 'score'];
const digest = (hash: unknown): hash is string => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash);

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
}

export function bindWall(show: Show, score: Score): ProjectWall {
  if (!digest(show.beatSha256)) throw Error('Attach a recording with a SHA-256 fingerprint to save this wall.');
  const wall = { music: show.beatSha256, duration: show.duration, score };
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
