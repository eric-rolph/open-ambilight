import { arcPalettes, type ArcPalette } from './arcLook';
import { alterArc, arcEnd, arcOf } from './arcPlan';
import type { Show } from './model';
import type { TraceMusicData, TraceSource } from './outputTrace';
import { pairedFrame, frameViews, type PairedFrame } from './pairedFrames';
import { PLAYER_RATE } from './playerPackage';
import { assess, order, paletteProtected, paletteStep, sampleTimes } from './colorProposal';
import type { RehearsalCamera, RehearsalRenderer, RehearsalWallMode } from './rehearsalRender';
import { replaySamples, type PlaybackPair, type Replay } from './replayFrames';
import { check, checkReplayInput } from './replayInput';
import type { ColorChange } from './screenColor';

export type ColorIntent = 'warmer' | 'cooler' | 'richer' | 'softer';
export type ColorGoal = {
  /** One-based cue number. Only this cue's palette may change. */
  cue: number;
  intent: ColorIntent;
  palettes: ArcPalette[];
  cameras: RehearsalCamera[];
  wall: RehearsalWallMode;
  /** Absolute screen luma drift in percentage points at any sampled instant. */
  maxLumaShift: number;
};

type Points = { warmthPoints: number; colorfulnessPoints: number; lumaPoints: number };
export type ColorSample = Points & {
  camera: RehearsalCamera; time: number; before: string; after: string;
  direction: ColorChange['direction'] | ColorChange['colorfulnessDirection'];
  confidence: ColorChange['confidence']; changedPct: number; source: string;
};
export type ColorView = Points & {
  camera: RehearsalCamera; peakLumaShift: number;
  /** Number of visible samples supporting the requested direction. */
  support: number;
};
export type ColorCandidate = Points & {
  palette: ArcPalette; status: 'met' | 'rejected'; reason: string;
  peakLumaShift: number; views: ColorView[]; samples: ColorSample[];
};
export type ColorAudition = ColorGoal & {
  status: 'met' | 'unreachable' | 'locked'; reason: string;
  previousPalette: ArcPalette; palette: ArcPalette; line?: string;
  start: number; times: number[]; audio: TraceSource; sensitivity: number;
  take: boolean; rate: number; candidates: ColorCandidate[];
};
type Progress = (done: number, total: number) => void;
export type ColorOptions = {
  signal?: AbortSignal;
  progress?: Progress;
  /** The browser delegates replay to a dedicated player worker. */
  sample?(left: Show, right: Show, times: number[], replay: Replay, progress: Progress): Promise<PlaybackPair[]>;
  onFrame?(palette: ArcPalette, camera: RehearsalCamera, time: number, pair: PairedFrame): void;
};

function validate(show: Show, goal: ColorGoal) {
  check(Number.isInteger(goal?.cue) && goal.cue >= 1 && goal.cue <= show.cues.length,
    'Choose an existing cue number.');
  check(['warmer', 'cooler', 'richer', 'softer'].includes(goal.intent), 'Choose a color direction.');
  const { cameras, palettes, maxLumaShift, wall } = goal;
  check(Array.isArray(palettes) && palettes.length >= 1 && palettes.length <= 6 &&
    new Set(palettes).size === palettes.length &&
    Array.from(palettes).every(key => typeof key === 'string' && Object.hasOwn(arcPalettes, key)),
    'Choose one to six distinct song arc palettes.');
  check(Array.isArray(cameras) && cameras.length >= 1 && cameras.length <= 3 &&
    new Set(cameras).size === cameras.length &&
    Array.from(cameras).every(key => typeof key === 'string' && Object.hasOwn(frameViews, key)),
    'Choose one to three distinct rehearsal cameras.');
  check(Number.isFinite(maxLumaShift) && maxLumaShift >= 0 && maxLumaShift <= 100,
    'Choose a maximum luma shift from 0 to 100 points.');
  check(wall === 'show' || wall === 'patch', 'Choose the show wall or patch pixels.');
}

const readPairs: NonNullable<ColorOptions['sample']> = async (left, right, times, replay, progress) => {
  const samples: PlaybackPair[] = [];
  // The player's motor and pixel buffers are reused on successive ticks.
  replaySamples(left, right, times, replay, pair => samples.push(structuredClone(pair)), progress);
  return samples;
};

/**
 * Audition palette-only drafts with a shared cue-relative replay. The caller
 * retains control over whether a suggested line enters the editable planner.
 */
export async function auditionColor(renderer: RehearsalRenderer, show: Show, request: ColorGoal, music: TraceMusicData,
  { sample = readPairs, progress, onFrame, signal }: ColorOptions = {}): Promise<ColorAudition> {
  signal?.throwIfAborted();
  validate(show, request);
  checkReplayInput(music, show);
  const { cue, intent, wall, maxLumaShift } = request;
  const cameras = [...request.cameras], palettes = [...request.palettes];
  const index = cue - 1, start = show.cues[index].time;
  const times = sampleTimes(start, arcEnd(show, index));
  const previousPalette = arcOf(show.cues[index]).palette;
  const goal = { cue, intent, maxLumaShift, palettes, cameras, wall };
  const candidates: ColorCandidate[] = [];
  const report = {
    ...goal, previousPalette, palette: previousPalette, start, times, rate: PLAYER_RATE, candidates,
    audio: music.audio, sensitivity: music.sensitivity, take: !!show.take?.length,
  };
  if (paletteProtected(show, cue))
    return { ...report, status: 'locked', reason: 'The cue or its song arc palette is protected.' };

  const warmth = intent === 'warmer' || intent === 'cooler';
  const ticks = Math.round((times.at(-1)! - start) * PLAYER_RATE) + 1;
  const steps = ticks + times.length * cameras.length;
  const total = steps * palettes.length;
  let done = 0;
  function advance(n: number) {
    signal?.throwIfAborted();
    progress?.(n, total);
    signal?.throwIfAborted();
  }
  advance(0);
  for (const palette of palettes) {
    const next = alterArc(show, [index], { palette });
    const pairs = await sample(show, next, [...times], { start, music }, count => advance(done + count));
    signal?.throwIfAborted();
    done += ticks;
    check(pairs.length === times.length && times.every((time, i) => {
      const pair = pairs[i], history = pair?.history;
      return pair?.time === time && pair.beforeCue === cue && pair.afterCue === cue &&
        history?.start === start && history.rate === PLAYER_RATE &&
        history.frames === Math.round((time - start) * PLAYER_RATE) + 1 &&
        history.audio === music.audio && history.sensitivity === music.sensitivity &&
        history.beforeTake === report.take && history.afterTake === report.take;
    }), 'Playback did not match this cue. Audition the current show again.');

    const samples: ColorSample[] = [];
    for (const camera of cameras) for (const playback of pairs) {
      // Yield between GPU draws so the operator can still cancel a long scan.
      await new Promise(resolve => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      const pair = pairedFrame(renderer, show, next, playback.time, camera, undefined, wall, playback);
      const { before, after, delta, source } = pair.metrics;
      const { color } = delta;
      const dark = before.nearBlack || after.nearBlack;
      samples.push({
        camera, time: playback.time, source, changedPct: delta.changedPct,
        before: before.color.hex, after: after.color.hex, lumaPoints: delta.lumaPoints,
        warmthPoints: color.warmthPoints, colorfulnessPoints: color.colorfulnessPoints,
        direction: dark ? 'uncertain' : warmth ? color.direction : color.colorfulnessDirection,
        confidence: dark ? 'none' : warmth ? color.confidence : color.colorfulnessConfidence,
      });
      onFrame?.(palette, camera, playback.time, pair);
      advance(++done);
    }
    candidates.push(assess(goal, palette, previousPalette, samples));
  }
  candidates.sort(order(intent));
  const best = candidates[0];
  if (best.status !== 'met')
    return { ...report, status: 'unreachable', reason: 'No tested palette met the direction and luma limit in every view.' };
  return {
    ...report, status: 'met', palette: best.palette, line: paletteStep(show, cue, best.palette),
    reason: arcPalettes[best.palette] + ' had the strongest supported change across the selected views.',
  };
}
