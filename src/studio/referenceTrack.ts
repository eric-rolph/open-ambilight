import { sampleTime, showTime } from './referenceTiming';
import { validVisual, type Sample } from './referenceMetrics';
import type { Study, StudyFrame, Placement } from './referenceScore';

export const views = { stage: 'Stage', detail: 'Close-up', crowd: 'Audience', aerial: 'Aerial' };
export type View = keyof typeof views;
export type Observation = Sample & {
  label: string;
  view: View;
  cut: boolean;
  reason?: string;
  confidence?: number;
};
export const maxScoreSize = 2_000_000;
export const sameMoment = (a: number, b: number) => Math.abs(a - b) < 0.00001;

export function readObservations(raw: Observation[], length: number): Observation[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 916)
    throw Error('Keep up to 900 samples and 16 pinned frames.');
  let last = -1;
  return raw.map((p, i) => {
    if (
      !p ||
      typeof p.view !== 'string' ||
      !Object.hasOwn(views, p.view) ||
      typeof p.label !== 'string' ||
      !p.label.trim() ||
      p.label.length > 100 ||
      typeof p.cut !== 'boolean' ||
      !validVisual(p.visual) ||
      !Number.isFinite(p.time) ||
      p.time >= length ||
      p.time < 0 ||
      (i === 0 ? p.time !== 0 || p.cut : p.time - last < 0.00001) ||
      (p.reason !== undefined && (typeof p.reason !== 'string' || p.reason.length > 240)) ||
      (p.confidence !== undefined && (!Number.isFinite(p.confidence) || p.confidence < 0 || p.confidence > 1))
    )
      throw Error('Invalid observation at sample ' + (i + 1) + '. Check times, views and measurements.');
    last = p.time;
    const { time, label, visual, view, cut, confidence, reason } = p;
    return {
      time,
      label,
      visual,
      view,
      cut,
      ...(confidence !== undefined ? { confidence } : {}),
      ...(reason !== undefined ? { reason } : {}),
    };
  });
}

export function observations(study: Study): Observation[] {
  return (
    study.points ??
    study.frames.map(({ time, label, visual, cut }) => ({ time, label, visual, cut, view: 'stage' }))
  );
}

/** A retained look may skip an entire camera angle. Keep incoming cuts across
 * that gap so the director never derives a physical pan from an edit. */
export function trackStudy(study: Study, points: Observation[]): Study {
  const frames = study.frames.map((f, j) => {
    const cut =
      !!j &&
      points.some((p) => p.cut && p.time > study.frames[j - 1].time + 0.00001 && p.time <= f.time + 0.00001);
    return f.cut === cut ? f : { ...f, cut };
  });
  return { ...study, points, frames };
}

export function replaceFrames(study: Study, frames: StudyFrame[]): Study {
  const next = { ...study, frames };
  return study.points ? trackStudy(next, study.points) : next;
}
export function editPoint(study: Study, index: number, patch: Partial<Pick<Observation, 'view' | 'cut'>>) {
  const points = observations(study).slice();
  if (!points[index] || (!index && patch.cut)) throw Error('Select a later sample to mark a camera change.');
  points[index] = { ...points[index], ...patch };
  return trackStudy(study, points);
}

export type SpanSample = {
  index: number;
  point: Observation;
  at: number;
  key: number;
  incoming: number;
  safe: boolean;
  reason: string;
};
export function reviewTrack(study: Study, place: Placement): SpanSample[] {
  const points = observations(study),
    frames = study.frames;
  const spans = frames.map((f, i) => {
    if (!i) return '';
    const prev = frames[i - 1];
    const window = points.filter((p) => p.time >= prev.time - 0.00001 && p.time <= f.time + 0.00001);
    if (window.some((p) => p.time > prev.time + 0.00001 && p.cut) || f.cut) return 'Camera change';
    if (window.some((p) => p.view !== 'stage')) return 'Mixed views';
    if (f.locked || prev.locked) return 'Locked endpoint';
    return '';
  });
  return points.map((p, index) => {
    const key = frames.findIndex((f) => sameMoment(f.time, p.time));
    const incoming = frames.findIndex((f) => f.time > p.time + 0.00001);
    const reason =
      key !== -1
        ? 'Key frame'
        : p.view !== 'stage'
          ? views[p.view]
          : incoming < 1
            ? 'Outside fade'
            : spans[incoming];
    return {
      index,
      point: p,
      at: showTime(study, place, sampleTime(study, p.time)),
      key,
      incoming,
      safe: !reason,
      reason,
    };
  });
}

/** Sample uniformly over the clip without favoring whichever error is largest.
 * Keep at least one point per eligible interval, including short transitions. */
export function reviewSelection(list: SpanSample[], max = 60) {
  const extras = list.filter((s) => s.key === -1);
  if (extras.length <= max) return extras;
  const ids = new Set<number>();
  for (const k of new Set(extras.filter((s) => s.safe).map((s) => s.incoming))) {
    const group = extras.filter((s) => s.safe && s.incoming === k);
    if (ids.size < max) ids.add(group[Math.floor(group.length / 2)].index);
  }
  const count = max - ids.size;
  for (let i = 0; i < count; i++) ids.add(extras[Math.floor(((i + 0.5) * extras.length) / count)].index);
  for (let i = 0; i < extras.length && ids.size < max; i++) ids.add(extras[i].index);
  return extras.filter((s) => ids.has(s.index));
}
