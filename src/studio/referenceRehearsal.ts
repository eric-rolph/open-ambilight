import { cueAt, type Show } from './model';
import { compareVisual, type Visual } from './referenceMetrics';
import {
  frameTimes,
  referenceTransition,
  type Study,
  type StudyFrame,
  type Placement,
  type FadeShape,
} from './referenceScore';
import { reviewTrack, reviewSelection, type SpanSample } from './referenceTrack';

export type Checkpoint = SpanSample & { original: number; draft: number; after: number };
export type PassageReview = { rows: Checkpoint[]; revised: Study; updates: number[] };
type Render = (show: Show, at: number) => Promise<Visual>;
function options(f: StudyFrame, span: number, lead: number) {
  const longest = +Math.min(10, Math.max(0, span - lead)).toFixed(5);
  if (longest < 0.05) return [];
  const standard: FadeShape = f.shape ?? { curve: 'linear', wave: 'together', stagger: 0 };
  const list: StudyFrame[] = [];
  const variation = (fade: number, curve: FadeShape['curve']) =>
    list.push({ ...f, design: { ...f.design, fade }, shape: { ...standard, curve } });
  for (const curve of ['linear', 'smooth', 'in', 'out'] as const) variation(longest, curve);
  variation(+(longest * 0.52).toFixed(5), 'smooth');
  variation(0, 'linear');
  return list.filter((v) => v.design.fade !== f.design.fade || v.shape?.curve !== standard.curve);
}

/** Compare extra samples independently of the original fit. Timings are local
 * to each interval. Never interpolate across a camera change or a locked look.
 * Re-render the arrival in case advancing GO changes a moving fixture's phase. */
export async function rehearse(
  source: Show,
  draft: Show,
  study: Study,
  place: Placement,
  fit: boolean,
  render: Render,
  progress: (message: string) => void,
  signal: AbortSignal,
): Promise<PassageReview> {
  const selected = reviewSelection(reviewTrack(study, place));
  if (!selected.length) throw Error('No samples between looks. Scan more frames or remove a key frame.');
  const rows: Checkpoint[] = [],
    frames = study.frames.slice(),
    times = frameTimes(study, place),
    updates: number[] = [];
  async function distance(show: Show, at: number, target: Visual) {
    signal.throwIfAborted();
    const visual = await render(show, at);
    signal.throwIfAborted();
    return compareVisual(target, visual).loss;
  }
  for (const s of selected) {
    progress('Checking between cues · ' + (rows.length + 1) + ' / ' + selected.length);
    const original = await distance(source, s.at, s.point.visual);
    const value = await distance(draft, s.at, s.point.visual);
    rows.push({ ...s, original, draft: value, after: value });
  }
  if (fit)
    for (let j = 1; j < frames.length; j++) {
      const band = rows.filter((r) => r.incoming === j && r.safe);
      if (!band.length) continue;
      const f = study.frames[j],
        time = times[j],
        i = cueAt(draft.cues, time.at),
        base = draft.cues[i];
      // A dedicated position part and a native lane override must survive
      // rehearsal. A single-fade trial cannot represent their clocks.
      if (f.motor || base.transition?.parts?.length || base.transition?.individual) continue;
      const end = await distance(draft, time.at, f.visual);
      let best = band.reduce((n, r) => n + r.draft, 0);
      const trials = options(f, time.at - times[j - 1].at, base.trigger?.kind === 'time' ? 0.05 : 0.025);
      for (const [k, t] of trials.entries()) {
        progress('Rehearsing ' + f.label + ' · ' + (k + 1) + ' / ' + trials.length);
        const trial = { ...draft, cues: draft.cues.slice() };
        const fade = t.design.fade,
          start = +(time.at - fade).toFixed(5);
        // Avoid replacing timed concert triggers with manual GO on a very short span.
        if (
          study.genre === 'concert' &&
          ((base.trigger && start - draft.cues[i - 1].time < 0.05 - 1e-7) ||
            (draft.cues[i + 1]?.trigger && draft.cues[i + 1].time - start < 0.05 - 1e-7))
        )
          continue;
        trial.cues[i] = {
          ...base,
          time: start,
          fade,
          transition: fade ? referenceTransition(t.shape) : undefined,
        };
        let total = 0;
        const values: number[] = [];
        for (const r of band) {
          const loss = await distance(trial, r.at, r.point.visual);
          if (loss > r.draft + 0.01) break;
          values.push(loss);
          total += loss;
          if (total >= best) break;
        }
        if (values.length !== band.length || total + 0.002 * band.length >= best) continue;
        if ((await distance(trial, time.at, f.visual)) > end + 0.002) continue;
        frames[j] = t;
        best = total;
        band.forEach((r, n) => (r.after = values[n]));
      }
      if (frames[j] !== f) updates.push(j);
    }
  // Two adjacent edits can be individually valid but leave too little time between GOs.
  const revised = { ...study, frames };
  const timing = frameTimes(revised, place);
  for (let j = 1; j < timing.length; j++) {
    if (
      study.genre === 'concert' &&
      times[j].go - times[j - 1].go >= 0.05 - 1e-7 &&
      timing[j].go - timing[j - 1].go < 0.05 - 1e-7
    )
      throw Error('Two fades would collide. Shorten the fades or increase the passage length.');
  }
  signal.throwIfAborted();
  return { rows, revised, updates };
}
