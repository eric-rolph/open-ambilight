import type { AudioAnalysisFrame } from '../types';
import { arcPalettes, type ArcPalette } from './arcLook';
import { alterArc, arcEnd, arcOf } from './arcPlan';
import type { Show } from './model';
import type { TraceSource } from './outputTrace';
import { frameViews, pairedLuma } from './pairedFrames';
import { fieldKept } from './programFields';
import type { RehearsalCamera, RehearsalRenderer, RehearsalWallMode } from './rehearsalRender';

export type LookGoal = {
  /** One-based position in the timeline. */
  cue: number;
  /** Signed percentage points of mean display luma, never a dimmer percentage. */
  delta: number;
  palette?: ArcPalette;
  cameras: RehearsalCamera[];
  wall: RehearsalWallMode;
};

type LookOptions = {
  signal?: AbortSignal;
  audio?: (time: number) => AudioAnalysisFrame;
  audioSource?: TraceSource;
  progress?: (completed: number, total: number) => void;
  /** Reference before any earlier cues in this batch were revised. */
  baseline?: Show;
};

type Sample = {
  camera: RehearsalCamera;
  time: number;
  before: number;
  after: number;
  source: string;
};

export type LookSolution = {
  cue: number;
  status: 'met' | 'partial' | 'unreachable' | 'locked' | 'unchanged';
  reason: string;
  line?: string;
  previousLevel: number;
  level: number;
  previousPalette: ArcPalette;
  palette: ArcPalette;
  samples: Sample[];
  /** Error is observed minus requested change, in percentage points. */
  views: { camera: RehearsalCamera; delta: number; error: number }[];
  delta: number;
  target: number;
  tolerance: number;
  trials: number;
};

const limit = 6;
const round = (value: number) => Math.round(value * 1e6) / 1e6 || 0;
const mean = (values: number[]) => round(values.reduce((a, b) => a + b, 0) / values.length);

type Trial = Pick<LookSolution, 'level' | 'palette' | 'samples' | 'views' | 'delta'> & {
  worst: number;
  center: number;
  dark: boolean;
  visible: boolean;
};

function validate(show: Show, goal: LookGoal, baseline: Show) {
  const { cue, delta, cameras, palette, wall } = goal;
  if (!Number.isInteger(cue) || cue < 1 || cue > show.cues.length)
    throw Error('Choose an existing cue number.');
  if (!Number.isFinite(delta) || Math.abs(delta) > 30)
    throw Error('Choose a screen luma change from −30 to +30 points.');
  if (palette !== undefined && (typeof palette !== 'string' || !Object.hasOwn(arcPalettes, palette)))
    throw Error('Choose a known song arc palette.');
  if (!Array.isArray(cameras) || !cameras.length || cameras.length > 3 ||
      new Set(cameras).size !== cameras.length ||
      Array.from(cameras).some(c => typeof c !== 'string' || !Object.hasOwn(frameViews, c)))
    throw Error('Choose one to three distinct rehearsal cameras.');
  if (wall !== 'show' && wall !== 'patch') throw Error('Choose the show wall or patch pixels.');
  if (baseline !== show && (baseline.duration !== show.duration || baseline.bpm !== show.bpm ||
      baseline.beatSha256 !== show.beatSha256 || baseline.cues.length !== show.cues.length ||
      baseline.cues.some((c, i) => c.id !== show.cues[i].id || c.time !== show.cues[i].time)))
    throw Error('The reference timeline changed. Start a new comparison.');
}

// Equal weight per camera. For monotone responses the minimax solution
// balances the most negative and most positive view errors about zero.
// Interpolate only inside a measured bracket. A response plateau or a
// reversal gets a midpoint probe. Never extrapolate an untested result.
function nextLevel(trials: Trial[]) {
  const ordered = [...trials].sort((a, b) => a.level - b.level);
  const low = ordered[0], high = ordered.at(-1)!;
  // A video wall can keep the screen bright even if the fixtures are
  // completely dark. Never propose a zero level as a byproduct of fitting.
  if (low.center > 0 && low.level > 1) return 1;
  if (high.center < 0 && high.level < 100) return 100;
  for (let i = 1; i < ordered.length; i++) {
    const a = ordered[i - 1], b = ordered[i];
    if (b.level - a.level < 2 || a.center * b.center > 0) continue;
    const fraction = a.center / (a.center - b.center);
    const t = Number.isFinite(fraction) ? fraction : .5;
    return Math.max(a.level + 1, Math.min(b.level - 1, Math.round(a.level + t * (b.level - a.level))));
  }
  const origin = trials[0].level;
  const nearest = ordered.reduce((a, b) =>
    b.worst < a.worst || (b.worst === a.worst && Math.abs(b.level - origin) < Math.abs(a.level - origin)) ? b : a);
  const i = ordered.indexOf(nearest);
  const a = ordered[i - 1]?.level ?? 1, b = ordered[i + 1]?.level ?? 100;
  const edge = nearest.level - a > b - nearest.level ? a : b;
  if (Math.abs(edge - nearest.level) > 1) return Math.round((nearest.level + edge) / 2);
}

/** Midpoints of three equal slices include the incoming fade when long
 * enough and stay clear of both GO boundaries, even on sub-beat hits. */
export function lookTimes(show: Show, cue: number): number[] {
  if (!Number.isInteger(cue) || cue < 1 || cue > show.cues.length)
    throw Error('Choose an existing cue number.');
  const start = show.cues[cue - 1].time, end = arcEnd(show, cue - 1);
  const times = [1, 3, 5].map(k => start + (end - start) * (k / 6));
  if (new Set(times).size !== 3 || !times.every(t => t > start && t < end))
    throw Error('This cue has no measurable duration.');
  return times;
}

/** Search an isolated immutable draft. Only the caller can turn the
 * measured command into a validated, editable proposal. No desk output. */
export async function solveLook(renderer: RehearsalRenderer, show: Show, goal: LookGoal,
  { signal, audio, audioSource, progress, baseline = show }: LookOptions = {}): Promise<LookSolution> {
  signal?.throwIfAborted();
  validate(show, goal, baseline);
  const i = goal.cue - 1, cue = show.cues[i], original = arcOf(cue);
  const { cue: cueNumber, delta: target, wall } = goal;
  const cameras = [...goal.cameras];
  const palette = goal.palette ?? original.palette;
  const recolor = palette !== original.palette;
  const tolerance = target === 0 ? .5 : Math.min(.5, Math.abs(target) / 2);
  const total = limit * cameras.length * 3;
  let completed = 0;
  const trials: Trial[] = [];
  function report(status: LookSolution['status'], reason: string, chosen?: Trial): LookSolution {
    if (completed < total) progress?.(total, total);
    signal?.throwIfAborted();
    const level = chosen?.level ?? original.level;
    const edit = status === 'met' || status === 'partial';
    return {
      cue: cueNumber, status, reason, previousLevel: original.level, level,
      previousPalette: original.palette, palette: edit ? palette : original.palette,
      target, tolerance, trials: trials.length,
      samples: chosen?.samples ?? [], views: chosen?.views ?? [], delta: chosen?.delta ?? 0,
      ...(edit ? { line: 'cue ' + cueNumber + ' arc' + (recolor ? ' ' + palette : '') + ' level ' + level } : {}),
    };
  }
  if (cue.arc?.locked || fieldKept(cue, 'arc.level') || (recolor && fieldKept(cue, 'arc.palette')))
    return report('locked', 'The cue or a requested song arc control is protected.');
  if (!recolor && !target && baseline === show)
    return report('unchanged', 'The requested settings already match this cue.');

  const times = lookTimes(show, cueNumber);
  const inputs = times.map(time => ({ time, audio: audio && structuredClone(audio(time)) }));
  progress?.(0, total);
  let lastYield = performance.now();

  async function measure(level: number, color: ArcPalette, reference?: Trial): Promise<Trial> {
    const next = alterArc(show, [i], { level, palette: color });
    const samples: Sample[] = [];
    const views: LookSolution['views'] = [];
    let dark = false, visible = true;
    for (const camera of cameras) {
      const points: number[] = [];
      let lit = false, changed = false;
      for (const input of inputs) {
        // Yield between GPU readbacks. A long search can be cancelled by
        // the UI even if drawing and analysis are both synchronous.
        if (!completed || performance.now() - lastYield >= 16) {
          await new Promise(resolve => setTimeout(resolve, 0));
          lastYield = performance.now();
        }
        signal?.throwIfAborted();
        // First measure the incoming fade against the batch's original.
        // Later pairs isolate the new change from that fade, while each
        // luma delta still uses the original camera and instant as zero.
        const { metrics: m } = pairedLuma(renderer, reference ? show : baseline, next, input.time, camera, input.audio, wall, undefined, audioSource);
        if (m.beforeCue !== cueNumber || m.afterCue !== cueNumber) throw Error('Cue changed during the comparison.');
        const before = reference?.samples[samples.length].before ?? m.before.lumaPct;
        samples.push({ camera, time: input.time, before, after: m.after.lumaPct, source: m.source });
        points.push(m.after.lumaPct - before);
        lit ||= !m.after.nearBlack;
        changed ||= m.delta.changedPixels > 0 || m.delta.meanAbsRGB > .01;
        completed++;
        progress?.(completed, total);
        signal?.throwIfAborted();
      }
      const delta = mean(points);
      views.push({ camera, delta, error: round(delta - target) });
      dark ||= !lit;
      visible &&= changed;
    }
    const errors = views.map(v => v.error);
    return { level, palette: color, samples, views, delta: mean(views.map(v => v.delta)), dark, visible,
      center: (Math.min(...errors) + Math.max(...errors)) / 2, worst: Math.max(...errors.map(Math.abs)) };
  }

  const initial = await measure(original.level, original.palette);
  trials.push(initial);
  if (initial.dark) return report('unreachable', 'A sampled view is near black. Check the cue or choose another camera.', initial);
  if (!recolor && initial.worst <= tolerance)
    return report('unchanged', 'The existing look already meets the target in every view.', initial);
  const tested = recolor ? [] : [initial];
  let best: Trial | undefined;
  while (trials.length < limit) {
    const level = tested.length ? nextLevel(tested) : original.level;
    if (level === undefined || tested.some(t => t.level === level)) break;
    const trial = await measure(level, palette, initial);
    tested.push(trial);
    trials.push(trial);
    if (recolor && tested.length === 1 && !trial.visible)
      return report('unreachable', 'The requested palette is not visible in every sampled view at the current level.', initial);
    // Never let a bright front view hide a reversal in another camera,
    // nor treat a visually unchanged palette override as a successful fit.
    if (!trial.level || trial.dark || !trial.visible) continue;
    const met = trial.worst <= tolerance;
    // Reject negligible movement on a near-flat response even if display
    // rounding makes the candidate numerically closer to the target.
    const improvement = Math.min(.05, tolerance);
    const improved = target !== 0 && trial.worst < initial.worst && trial.views.every((v, j) =>
      Math.abs(v.error) <= tolerance ||
      Math.abs(v.error) + improvement <= Math.min(Math.abs(target), Math.abs(initial.views[j].error)));
    if (!met && !improved) continue;
    if (!best || trial.worst < best.worst ||
        (trial.worst === best.worst && Math.abs(level - original.level) < Math.abs(best.level - original.level)))
      best = trial;
    // A boundary probe can accidentally pass on a low-contrast view.
    // Use remaining feedback to find a closer, less aggressive level.
    if (met && level === original.level) break;
    if (met && level > 1 && level < 100 && trial.worst <= tolerance / 4) break;
  }
  if (!best) return report('unreachable',
    'No tested level improved every view without losing visibility. Review the palette, wall or camera choice.', initial);
  if (best.worst <= tolerance)
    return report('met', 'Each sampled camera mean is within ' + tolerance + ' luma points of the target.', best);
  return report('partial', 'The closest tested level improved each view. Largest remaining error is ' +
    Math.round(best.worst * 100) / 100 + ' luma points.', best);
}
