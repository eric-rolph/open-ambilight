import { arrival, musicLabels } from './referenceTiming';
import { validVisual } from './referenceMetrics';
import { maxScoreSize, readObservations, trackStudy } from './referenceTrack';
import type { Design } from './referenceDirector';
import type { Wave } from './transition';
import type { FadeShape, Study } from './referenceScore';

export const curves: Record<FadeShape['curve'], string> = {
  linear: 'Linear',
  smooth: 'Smooth',
  in: 'Ease in',
  out: 'Ease out',
  hold: 'Hold to end',
};
export const directions: Record<Wave, string> = {
  together: 'Together',
  left: 'Left to right',
  right: 'Right to left',
  center: 'Center out',
  edges: 'Edges in',
  forward: 'Patch order',
  reverse: 'Reverse patch',
};
export const styles: Record<Design['style'], string> = {
  hold: 'Still wash',
  fan: 'Open fan',
  cross: 'Cross stage',
  canopy: 'House fan · preview',
  sweep: 'Side sweep',
  wave: 'Rolling wave',
  special: 'Isolated special',
  pulse: 'Pulse',
  silhouette: 'Silhouette',
  blackout: 'Dark cue',
};
export function readStudy(text: string): Study {
  if (text.length > maxScoreSize) throw Error('Use a Reference score under 2 MB.');
  const json = JSON.parse(text);
  const bounded = (x: unknown, max: number, min = 0) =>
    typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
  const str = (s: unknown, n: number) => typeof s === 'string' && s.trim().length > 0 && s.length <= n;
  const invalid = () => {
    throw Error('Invalid Reference score. Check timing, colors and measured frames.');
  };
  const s = json?.study as Study;
  if (!s?.points && text.length > 150000) throw Error('Use a Reference score under 150 KB without samples.');
  if (
    json?.format !== 'open-ambilight/reference/1' ||
    !s ||
    !str(s.title, 100) ||
    !['theatre', 'concert'].includes(s.genre) ||
    !Array.isArray(s.frames) ||
    s.frames.length < 1 ||
    s.frames.length > 16 ||
    !bounded(s.length, 86400, 0.05)
  )
    invalid();
  let last = -1,
    destination = -1;
  const frames = s.frames.map((f, j) => {
    const d = f?.design;
    if (
      !f ||
      !d ||
      !str(f.label, 80) ||
      !validVisual(f.visual) ||
      typeof f.locked !== 'boolean' ||
      typeof f.cut !== 'boolean' ||
      !Array.isArray(f.colors) ||
      f.colors.length !== 3 ||
      !f.colors.every((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) ||
      !bounded(f.time, s.length) ||
      f.time >= s.length ||
      (j === 0 ? f.time !== 0 : f.time - last < 0.01 - 1e-8) ||
      !bounded(f.source, 86400) ||
      (f.arrival !== undefined && !bounded(f.arrival, s.length)) ||
      arrival(f) >= s.length ||
      (j === 0 ? arrival(f) !== 0 : arrival(f) <= destination) ||
      (f.music !== undefined &&
        (!f.music ||
          f.arrival === undefined ||
          typeof f.music.kind !== 'string' ||
          !Object.hasOwn(musicLabels, f.music.kind) ||
          !bounded(f.music.confidence, 1))) ||
      typeof d.style !== 'string' ||
      !Object.hasOwn(styles, d.style) ||
      !str(d.reason, 500) ||
      !bounded(d.gain, 2) ||
      !bounded(d.fade, 10) ||
      (f.motor !== undefined &&
        (!j ||
          !f.motor ||
          !bounded(f.motor.duration, 120, 0.01) ||
          !bounded(f.motor.settle, 60) ||
          f.motor.duration + f.motor.settle > 120)) ||
      (f.contrast !== undefined && !bounded(f.contrast, 3)) ||
      (f.shape !== undefined &&
        (!f.shape ||
          typeof f.shape.curve !== 'string' ||
          !Object.hasOwn(curves, f.shape.curve) ||
          typeof f.shape.wave !== 'string' ||
          !Object.hasOwn(directions, f.shape.wave) ||
          !bounded(f.shape.stagger, 0.9))) ||
      !bounded(d.travel, 1) ||
      !bounded(d.zoom, 60, 2)
    )
      invalid();
    last = f.time;
    destination = arrival(f);
    const { label, source, time, locked, cut, visual, colors } = f;
    const { style, reason, gain, fade, travel, zoom } = d;
    return {
      label,
      source,
      time,
      locked,
      cut,
      visual,
      colors,
      ...(f.arrival !== undefined ? { arrival: f.arrival } : {}),
      ...(f.music ? { music: { kind: f.music.kind, confidence: f.music.confidence } } : {}),
      ...(f.contrast !== undefined ? { contrast: f.contrast } : {}),
      ...(f.motor ? { motor: { duration: f.motor.duration, settle: f.motor.settle } } : {}),
      ...(f.shape ? { shape: { curve: f.shape.curve, wave: f.shape.wave, stagger: f.shape.stagger } } : {}),
      design: { style, reason, gain, fade, travel, zoom },
    };
  });
  // Never restore a local object URL, player state or arbitrary remote link.
  const study = { title: s.title, length: s.length, genre: s.genre, frames };
  if (s.points === undefined) return study;
  return trackStudy(study, readObservations(s.points, s.length));
}
export const saveStudy = (study: Study) =>
  JSON.stringify({ format: 'open-ambilight/reference/1', study }, null, study.points ? 0 : 2);
