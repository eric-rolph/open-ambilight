import type { StudioAudio } from './audio';
import type { Show } from './model';
import { reference } from './audioIdentity';

type Song = Pick<Show, 'duration' | 'bpm' | 'beatOffset' | 'beatSha256'>;
type Source = Pick<
  StudioAudio,
  'source' | 'duration' | 'bpm' | 'gridOffset' | 'manualTempo' | 'silentClock' | 'pickedFile'
>;
export type BeatGrid = { offset: number; step: number };

/** Projects can run at a different length than the audio transport. Use show
 * seconds for both the ruler and the cue editor. An unlinked file keeps its
 * own saved grid even while Studio supplies the demo as a placeholder. */
export function songGrid(show: Song, audio?: Source): BeatGrid {
  if (
    audio?.manualTempo &&
    (audio.source !== 'demo' || audio.silentClock || show.beatOffset === undefined) &&
    audio.bpm >= 40 &&
    audio.bpm <= 240 &&
    audio.duration > 0 &&
    Number.isFinite(audio.duration)
  ) {
    const scale = show.duration / audio.duration;
    return { offset: audio.gridOffset * scale, step: (60 / audio.bpm) * scale };
  }
  const mismatch = audio?.source === 'file' && show.beatSha256 && !matchesRecording(show, audio);
  return { offset: mismatch ? 0 : (show.beatOffset ?? 0), step: 60 / show.bpm };
}

/** The project editor constrains the result between neighbouring cues. Keep
 * signed times here so a pickup or a negative pre-roll stays on phase. */
export function snapBeat(time: number, grid: BeatGrid, beats = 1) {
  const step = grid.step * beats;
  if (!Number.isFinite(time) || !Number.isFinite(grid.offset) || !Number.isFinite(step) || step <= 0)
    throw Error('Use a finite cue time and a positive beat interval.');
  return grid.offset + Math.round((time - grid.offset) / step) * step;
}

/** A tap or a manually adjusted grid wins over a background rescan. */
export function keepBeatOffset(
  audio: Pick<Source, 'source' | 'manualTempo' | 'gridOffset' | 'silentClock'>,
  scanned?: number,
) {
  return audio.manualTempo && (audio.source !== 'demo' || audio.silentClock) ? audio.gridOffset : scanned;
}

/** StudioAudio has already hashed the bytes before decoding. Use only that
 * digest to reattach a recording. Never persist paths, labels or local IDs. */
export function savedTiming(
  audio: Source & Partial<Pick<StudioAudio, 'playerTrack'>>,
  scanned?: number,
): Pick<Show, 'beatOffset' | 'beatSha256'> {
  const beatOffset = keepBeatOffset(audio, scanned);
  const beatSha256 =
    beatOffset !== undefined && audio.source === 'file' && audio.pickedFile
      ? reference(audio.pickedFile).sha256
      : beatOffset !== undefined && audio.playerTrack?.bins
        ? audio.playerTrack.beatSha256
        : undefined;
  return { beatOffset, beatSha256 };
}

export function matchesRecording(show: Song, audio: Pick<Source, 'source' | 'pickedFile'>): boolean {
  return !!(
    show.beatSha256 &&
    audio.source === 'file' &&
    audio.pickedFile &&
    reference(audio.pickedFile).sha256 === show.beatSha256
  );
}

/** Match the 1.5 s maximum pickup in a portable set list. When stretching a
 * long way, preserve beat phase by dropping whole beats before the pickup. */
export function scaledPickup(offset: number, scale: number, bpm: number) {
  const time = offset * scale;
  return time > 1.5 ? time % (60 / bpm) : time;
}

/** Convert project time back to file time on reopening a saved show. */
export function restoreSongGrid(
  show: Song,
  audio: Pick<StudioAudio, 'source' | 'duration' | 'restoreGrid' | 'pickedFile'>,
) {
  if (audio.source !== 'file' || show.beatOffset === undefined) return false;
  if (show.beatSha256 && !matchesRecording(show, audio)) return false;
  const scale = audio.duration / show.duration;
  const bpm = show.bpm / scale;
  if (!(bpm >= 40 && bpm <= 240)) return false;
  audio.restoreGrid(bpm, scaledPickup(show.beatOffset, scale, bpm));
  return true;
}

/** Draw individual beats when there is room. At song scale retain every
 * fourth beat, then thin in powers of two, preserving the same origin. */
export function beatTicks(grid: BeatGrid, duration: number, width: number) {
  const ticks: { x: number; major: boolean }[] = [];
  const spacing = (grid.step * width) / duration;
  if (!(spacing > 0) || !Number.isFinite(spacing) || !Number.isFinite(grid.offset)) return ticks;
  let stride = spacing >= 4 ? 1 : 4;
  while (spacing * stride < 4) stride *= 2;
  const start = Math.ceil(-grid.offset / grid.step / stride) * stride;
  for (let i = start; i * grid.step + grid.offset < duration; i += stride) {
    ticks.push({ x: ((grid.offset + i * grid.step) / duration) * width, major: i % (4 * stride) === 0 });
  }
  return ticks;
}
