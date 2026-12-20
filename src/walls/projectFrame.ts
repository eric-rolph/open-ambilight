/** Evaluate the same show clock for the stage, CAD and headless rehearsals. */
import type { Show } from '../studio/model';
import type { AudioAnalysisFrame } from '../types';
import { recordingHash, recordingLength } from '../studio/nightfallRecording';
import { projectWall } from '../studio/projectWall';
import { wallFrame, type Score } from './score';

export function nightfall(show: Show) {
  return show.beatSha256 === recordingHash && show.duration === recordingLength;
}

const band = (v: number) => Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;

/** The caller supplies only audio measured for this recording and time.
 * The editor can also audition a first draft before the show has a wall.
 * Match Wall Studio's band mapping without inventing a stem or flash list. */
export function projectWallFrame(show: Show, score: Score, t: number, music?: AudioAnalysisFrame) {
  const linked = !show.wallScore || !!projectWall(show);
  if (linked && nightfall(show)) return wallFrame(score.scenes, t, score.events);
  const levels = linked && show.beatSha256 && music?.active && t >= 0 && t < show.duration
    ? [band(music.kickOnset), band(music.bass), Math.max(band(music.mid), band(music.treble))]
    : [0, 0, 0];
  return wallFrame(score.scenes, t, score.events ?? [], show.duration, levels, undefined, show.bpm);
}
