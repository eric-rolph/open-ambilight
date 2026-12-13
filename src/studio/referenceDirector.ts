import { musicLabels, type MusicEvent } from './referenceTiming';
import { localRequest } from './directorRequest';
import { validVisual, type Visual } from './referenceMetrics';

export type Shot = { time: number; visual: Visual; cut: boolean };
const styles = [
  'hold',
  'fan',
  'cross',
  'canopy',
  'sweep',
  'wave',
  'special',
  'pulse',
  'silhouette',
  'blackout',
] as const;
export type Design = {
  style: (typeof styles)[number];
  gain: number;
  zoom: number;
  fade: number;
  travel: number;
  reason: string;
};
type Genre = 'concert' | 'theatre';
const pct = (x: number) => Math.round(x * 100);
const clamp = (x: number, min = 0, max = 1) => Math.min(max, Math.max(min, x));
const rounded = (n: number) => +n.toFixed(3);
const bounded = (v: unknown, min: number, max: number) => typeof v === 'number' && v >= min && v <= max;

function checkShots(shots: Shot[], genre: Genre) {
  if (!['concert', 'theatre'].includes(genre)) throw Error('Select Concert or Theatre.');
  let last = -1;
  for (const shot of shots) {
    if (
      !shot ||
      !bounded(shot.time, 0, 86400) ||
      shot.time <= last ||
      typeof shot.cut !== 'boolean' ||
      !validVisual(shot.visual)
    )
      throw Error('Check the reference measurements and place the frames in time order.');
    last = shot.time;
  }
}

// Central third relative to the side thirds. A dark opening in a wider
// background is evidence for keeping the foreground in silhouette.
function middle(v: Visual) {
  let center = 0,
    wings = 0;
  v.grid.forEach((value, i) => {
    if (i % 6 === 2 || i % 6 === 3) center += value;
    else wings += value;
  });
  return center / 8 - wings / 16;
}

function gesture(shots: Shot[], i: number, genre: Genre): [Design['style'], string] {
  const { visual: v, cut } = shots[i];
  const previous = shots[i - 1]?.visual;
  const next = shots[i + 1];
  const area = pct(v.coverage);
  if (v.coverage < 0.001 && v.level < 0.008 && v.peak < 0.08)
    return ['blackout', 'Near-black frame. Check for a camera fade.'];
  if (v.width < 0.34 || (v.peak > 0.35 && v.coverage < 0.045 && v.width < 0.72))
    return ['special', `Isolate the bright area at ${pct(v.x)}% across the frame.`];
  if (middle(v) < -Math.max(0.03, v.level * 0.5) && v.width > 0.62)
    return ['silhouette', 'Keep the center dark between brighter sides.'];
  // An edit in the film does not establish a lighting hit or a pan.
  if (cut) return ['hold', 'Possible camera cut. Hold the new composition for review.'];
  if (genre === 'theatre') {
    if (middle(v) > 0.08 || (v.coverage < 0.15 && v.peak > 0.45))
      return ['special', `Protect the key against ${100 - area}% dark space.`];
    if (v.y < 0.4 && v.width > 0.68)
      return ['silhouette', 'Keep the upper background separate from the lower stage.'];
    return ['hold', 'Preserve the stage picture without adding movement.'];
  }
  const drift = previous ? v.x - previous.x : 0;
  if (
    previous &&
    next &&
    !next.cut &&
    v.level > Math.max(previous.level, next.visual.level) + 0.105 &&
    v.coverage > Math.max(previous.coverage, next.visual.coverage) + 0.1
  )
    return ['pulse', 'A brief rise in light and coverage interrupts the darker frames.'];
  if (previous && previous.coverage > 0.04 && v.coverage > 0.04 && Math.abs(drift) > 0.13)
    return [
      'sweep',
      `The center of light shifted ${pct(Math.abs(drift))}% to the ${drift > 0 ? 'right' : 'left'}.`,
    ];
  if (v.coherence >= 0.26 && Math.abs(v.angle) > 18 && Math.abs(v.angle) < 74)
    return ['cross', `Follow the diagonal structure at ${Math.round(v.angle)}° from vertical.`];
  if (v.y < 0.4 && v.width > 0.58) return ['canopy', 'Carry the upper spread over the stage in the preview.'];
  if (v.coherence >= 0.26 && Math.abs(v.angle) >= 74)
    return ['wave', 'Carry the horizontal bands across the rig.'];
  if (v.width > 0.64 && (v.coverage > 0.18 || v.coherence > 0.23))
    return ['fan', `Open across ${pct(v.width)}% of the picture width.`];
  return ['hold', `Keep the measured color and leave ${100 - area}% in shadow.`];
}

const staticLook = (style: Design['style']) => ['blackout', 'hold', 'special', 'silhouette'].includes(style);

/** Infer an editable approximation. Visual direction is image-plane structure,
 * never a measured fixture angle. Do not infer motion across a film cut. */
export function interpret(shots: Shot[], genre: Genre): Design[] {
  checkShots(shots, genre);
  return shots.map(({ time, visual: v, cut }, i) => {
    const [style, reason] = gesture(shots, i, genre);
    const prior = shots[i - 1]?.visual;
    // The reference instant is the destination. Fade in the interval before it.
    const dt = i ? time - shots[i - 1].time : 0;
    const swing = prior && !cut ? Math.abs(v.x - prior.x) + Math.abs(v.width - prior.width) : 0;
    const travel =
      staticLook(style) || style === 'pulse' ? 0 : rounded(clamp(0.12 + 0.28 * v.width + 0.72 * swing));
    const zoom =
      style === 'special'
        ? clamp(6 + v.coverage * 35, 6, 16)
        : clamp(9 + 30 * v.coverage + 8 * v.width - 13 * v.coherence, 4, 55);
    const baseFade = genre === 'theatre' ? 1.6 : style === 'pulse' ? 0.08 : cut ? 0.48 : 0.72;
    return {
      style,
      reason,
      gain: style === 'blackout' ? 0 : 1,
      zoom: Math.round(zoom),
      travel,
      fade: i ? rounded(Math.min(baseFade, dt * 0.45)) : 0,
    };
  });
}

function validControls(d: Design) {
  return (
    d &&
    styles.includes(d.style) &&
    bounded(d.gain, 0, 2) &&
    bounded(d.zoom, 2, 60) &&
    bounded(d.fade, 0, 10) &&
    bounded(d.travel, 0, 1)
  );
}

function readResult(result: unknown, count: number): Design[] {
  const rows = (result as { designs?: unknown })?.designs;
  const invalid = 'The model returned an incomplete or invalid reference design. No edits were applied.';
  if (!Array.isArray(rows) || rows.length !== count || Object.keys(result as object).length !== 1)
    throw Error(invalid);
  const keys = ['n', 'style', 'gain', 'zoom', 'fade', 'travel', 'reason'];
  return rows.map((item, i) => {
    if (
      !item ||
      typeof item !== 'object' ||
      item.n !== i + 1 ||
      Object.keys(item).length !== keys.length ||
      !keys.every((k) => Object.hasOwn(item, k)) ||
      !validControls(item) ||
      typeof item.reason !== 'string' ||
      !item.reason.trim() ||
      item.reason.length > 160 ||
      /[\x00-\x1f\x7f-\x9f<>]/.test(item.reason)
    )
      throw Error(invalid);
    const { style, gain, zoom, fade, travel, reason } = item;
    return { style, gain, zoom, fade, travel, reason };
  });
}

/** Only normalized observations and current numeric controls leave this tab.
 * Do not forward the source path, frame content, fixture names or cue notes. */
export function referenceEvidence(
  brief: string,
  shots: Shot[],
  current: Design[],
  genre: Genre,
  signal: AbortSignal,
  numbers?: number[],
  events?: (MusicEvent | undefined)[],
) {
  signal.throwIfAborted();
  if (typeof brief !== 'string' || brief.length > 1600)
    throw Error('Use at most 1,600 characters in the brief.');
  if (!shots.length || shots.length > 16 || current.length !== shots.length)
    throw Error('Choose 1–16 frames with one current look per frame.');
  checkShots(shots, genre);
  if (
    numbers &&
    (numbers.length !== shots.length ||
      numbers.some((n, i) => !Number.isInteger(n) || n < 1 || n > 16 || (i && n <= numbers[i - 1])))
  )
    throw Error('Keep the original look numbers in order.');
  if (events && events.length !== shots.length) throw Error('Choose a matching music cue for each look.');
  return shots.map(({ time, visual: v, cut }, i) => {
    const event = events?.[i];
    if (
      event !== undefined &&
      (!event ||
        !bounded(event.at, 0, 86400) ||
        !bounded(event.confidence, 0, 1) ||
        typeof event.kind !== 'string' ||
        !Object.hasOwn(musicLabels, event.kind))
    )
      throw Error('Check the music marker before asking AI.');
    const d = current[i];
    if (!validControls(d)) throw Error('Review the current lighting controls before asking AI.');
    return {
      ...(numbers ? { number: numbers[i] } : {}),
      ...(event ? { music: { kind: event.kind, at: event.at, confidence: event.confidence } } : {}),
      time,
      cut,
      level: pct(v.level),
      peak: pct(v.peak),
      area: pct(v.coverage),
      x: pct(v.x),
      y: pct(v.y),
      spread: pct(v.width),
      center: pct(middle(v)),
      angle: Math.round(v.angle),
      confidence: pct(v.coherence),
      color: v.colors[0],
      current: { style: d.style, gain: d.gain, zoom: d.zoom, fade: d.fade, travel: d.travel },
    };
  });
}

export async function directReference(
  brief: string,
  shots: Shot[],
  current: Design[],
  genre: Genre,
  signal: AbortSignal,
  numbers?: number[],
  events?: (MusicEvent | undefined)[],
): Promise<Design[]> {
  const frames = referenceEvidence(brief, shots, current, genre, signal, numbers, events);
  const result = await localRequest(
    'direct',
    { task: 'reference', genre, brief: brief.trim(), frames },
    signal,
  );
  signal.throwIfAborted();
  return readResult(result, shots.length).map((d, i) => {
    const c = current[i];
    return d.style === c.style &&
      d.gain === c.gain &&
      d.zoom === c.zoom &&
      d.travel === c.travel &&
      d.fade === c.fade
      ? c
      : d;
  });
}
