import { clamp, type Layer, type Cue, type Show } from './model';
import type { Choreography } from './choreography';
import type { Scene } from './songScan';

export type Knot = Choreography['keys'][number];
export const parameters = {
  level: ['Intensity', 0, 1, '#7de5d3'],
  travel: ['Travel', 0, 1, '#9eafff'],
  zoom: ['Zoom', 2, 60, '#ffba89'],
  iris: ['Iris', 0, 1, '#f0d597'],
  frost: ['Frost', 0, 1, '#7ad5fc'],
  spread: ['Spread', 0, 1, '#ef97be'],
  phase: ['Phase', 0, 1, '#c2a0ff'],
  hue: ['Hue', -180, 180, '#ebd375'],
} as const;
export type Parameter = keyof typeof parameters;
export const axes = Object.keys(parameters) as Parameter[];
export const figures = {
  breath: 'Breathe',
  climb: 'Gather',
  release: 'Unfold',
  hit: 'Impact',
  answer: 'Answer',
  tide: 'Tide',
  spectrum: 'Prism',
  fall: 'Retreat',
  still: 'Hold',
};
export type Figure = keyof typeof figures;
export const leadOf = (c: Cue) =>
  Math.max(
    0,
    c.layers.findIndex((l) => /^(Lead|Gather) ·/.test(l.name)),
  );
export function cueBeats(s: Show, i: number) {
  return (((s.cues[i + 1]?.time ?? s.duration) - s.cues[i].time) * s.bpm) / 60;
}
const normalize = (n: number) => Math.round(n * 100000) / 100000;
export const boundedLength = (v: number) => normalize(clamp(v, 0.125, 1024));

/** A phrase modifies a layer's authored values. Keep explicit zero travel
 * and avoid injecting beam zoom on strip-only gestures. */
export function makeFigure(layer: Layer, shape: Figure, beats: number, depth = 1): Choreography {
  const keys: Knot[] = [];
  const level = (v: number) => normalize(1 - (1 - v) * depth);
  const scaled = (v: number, d: number) => normalize(clamp(v + (d - v) * depth));
  beats = boundedLength(beats);
  const travel = layer.travel ?? 0.65,
    spread = layer.spread,
    phase = layer.phase ?? 0.55;
  const add = (
    at: number,
    gain: number,
    movement: number,
    width: number,
    offset: number,
    color: number,
    ease: Knot['ease'] = 'smooth',
  ) => {
    const key: Knot = {
      at: normalize(at * beats),
      ease,
      level: level(gain),
      travel: scaled(travel, travel * movement),
      spread: scaled(spread, spread * width),
      phase: scaled(phase, phase * offset),
      hue: Math.round(color * depth),
    };
    if (layer.zoom !== undefined) key.zoom = normalize(clamp(layer.zoom * (1 + (width - 1) * depth), 2, 60));
    keys.push(key);
  };
  const repeat = ['breath', 'answer', 'tide', 'spectrum'].includes(shape);
  switch (shape) {
    case 'breath':
      add(0, 0.52, 0.38, 0.74, 0.7, -8);
      add(0.52, 1, 1, 1.36, 1, 12);
      add(1, 0.52, 0.38, 0.74, 0.7, -8);
      break;
    case 'climb':
      add(0, 0.65, 1, 1.6, 1.5, -26);
      add(0.48, 0.83, 0.82, 1.02, 0.96, -12, 'linear');
      add(0.84, 0.98, 0.45, 0.72, 0.44, 5);
      add(1, 1, 0.16, 0.4, 0.08, 13);
      break;
    case 'release':
      add(0, 1, 0.25, 0.4, 0.05, 0);
      add(Math.min(0.18, 1 / beats), 1, 1.04, 1.55, 1.2, 12);
      add(0.58, 0.82, 0.74, 0.88, 0.72, -22);
      add(0.85, 1, 1, 1.32, 0.96, 0);
      add(1, 0.95, 0.8, 0.95, 1, 0);
      break;
    case 'hit':
      add(0, 1, 1, 1.46, 1.1, 0, 'linear');
      add(0.125, 0.87, 0.8, 0.94, 0.78, 8);
      add(0.38, 0.55, 0.32, 0.55, 0.3, -6);
      add(0.5, 0.92, 1, 1.26, 1, 24);
      add(0.75, 0.68, 0.46, 0.68, 0.64, -10);
      add(1, 0.88, 0.76, 1, 0.8, 0);
      break;
    case 'answer':
      add(0, 0.28, 0.42, 0.6, 1, 0);
      add(0.26, 0.54, 0.86, 1, 0.64, 10);
      add(0.49, 0.99, 1, 1.34, 0.32, 28);
      add(0.72, 0.86, 0.72, 0.85, 0.68, -14);
      add(1, 0.28, 0.42, 0.6, 1, 0);
      break;
    case 'tide':
      add(0, 0.92, 0.8, 0.9, 0.5, 0);
      add(0.32, 0.56, 1, 1.32, 1.24, -32);
      add(0.66, 1, 0.72, 0.95, 0.87, 30);
      add(1, 0.92, 0.8, 0.9, 0.5, 0);
      break;
    case 'spectrum':
      add(0, 1, 0.84, 1, 1, 0, 'linear');
      add(0.25, 0.81, 1, 1.25, 0.9, 76, 'linear');
      add(0.5, 1, 0.92, 1.03, 0.74, 152, 'linear');
      add(0.75, 0.84, 0.72, 0.8, 0.86, 76, 'linear');
      add(1, 1, 0.84, 1, 1, 0);
      break;
    case 'fall':
      add(0, 0.92, 1, 1, 1, 8);
      add(0.56, 0.55, 0.43, 0.66, 0.52, -12);
      add(1, 0.08, 0, 0.52, 0.1, -18);
      break;
    case 'still':
      add(0, 1, 0, 1, 1, 0);
      add(1, 1, 0, 1, 1, 0);
      break;
    default:
      throw Error('Choose an available motion shape.');
  }
  return { beats, loop: repeat, keys };
}

export function roleFor(cue: Cue): Scene {
  const names: Record<string, Scene> = {
    opening: 'intro',
    intro: 'intro',
    groove: 'groove',
    rise: 'build',
    build: 'build',
    suspension: 'suspense',
    suspense: 'suspense',
    drop: 'drop',
    breakdown: 'breakdown',
    climax: 'finale',
    finale: 'finale',
    afterglow: 'outro',
    outro: 'outro',
  };
  for (const text of [cue.notes.split(' · ')[0], cue.name]) {
    const tag = text.trim().toLowerCase();
    if (Object.hasOwn(names, tag)) return names[tag];
  }
  return 'groove';
}

/** Keep each return legible. A motif gets the same rhythmic outline every
 * time, with the second bank entering on the answer instead of the downbeat. */
export function scoreFigure(
  layer: Layer,
  scene: Scene,
  length: number,
  lead: boolean,
  variation: number,
  depth: number,
) {
  const soft = scene === 'intro' || scene === 'breakdown';
  const drop = scene === 'drop' || scene === 'finale';
  const answer =
    !lead && (layer.target === 'wings' || layer.target === 'floor' || layer.signal === 'snareOnset');
  const shape: Figure =
    scene === 'suspense'
      ? 'fall'
      : scene === 'outro'
        ? 'fall'
        : scene === 'build'
          ? 'climb'
          : answer && !soft
            ? 'answer'
            : drop
              ? layer.effect === 'impact'
                ? 'hit'
                : scene === 'finale' && layer.effect === 'rainbow'
                  ? 'spectrum'
                  : 'release'
              : soft
                ? 'breath'
                : (['tide', 'breath', 'answer'] as Figure[])[variation % 3];
  const loopLength = soft ? 16 : answer ? 4 : variation % 2 ? 8 : 16;
  const beats =
    shape === 'climb' || shape === 'fall' || shape === 'release'
      ? length
      : Math.min(length, drop ? 8 : loopLength);
  const fig = makeFigure(layer, shape, beats, depth);
  if (length <= beats) fig.loop = false;
  return fig;
}

export function rescaleFigure(data: Choreography, beats: number): Choreography {
  if (!Number.isFinite(beats) || beats < 0.125 || beats > 1024)
    throw Error('Use a duration of ⅛ to 1024 beats.');
  return {
    ...data,
    beats,
    keys: data.keys.map((k, i) => ({
      ...k,
      at: i === data.keys.length - 1 ? beats : (k.at / data.beats) * beats,
    })),
  };
}
