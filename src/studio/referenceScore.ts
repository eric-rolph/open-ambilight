import {
  clamp,
  cueAt,
  uid,
  validateShow,
  type Cue,
  type Fixture,
  type Colors,
  type Layer,
  type Show,
  groups,
  roles,
} from './model';
import { hasMotor } from './fixtureRates';
import { frameTimes, type MusicMark } from './referenceTiming';
import { mergePassage, type LinkedPassage } from './referenceMerge';
import { makeLayer } from './presets';
import { interpret, type Shot, type Design } from './referenceDirector';
import { compareVisual, type Visual } from './referenceMetrics';
import { aimAtPoint } from './heads';
import type { Observation } from './referenceTrack';
export { curves, directions, styles, readStudy, saveStudy } from './referenceFormat';
import type { Wave, Transition, Window } from './transition';

export type FadeShape = { curve: Window['ease']; wave: Wave; stagger: number };
export function referenceTransition(shape?: FadeShape): Transition | undefined {
  if (!shape || (shape.curve === 'linear' && (shape.wave === 'together' || !shape.stagger))) return;
  const lane = () => ({ start: 0, end: 1, ease: shape.curve });
  return {
    order: shape.wave,
    stagger: shape.wave === 'together' ? 0 : shape.stagger,
    up: lane(),
    down: lane(),
    position: lane(),
    beam: lane(),
    color: lane(),
  };
}

export type Genre = 'concert' | 'theatre';
export type StudyFrame = Shot & {
  /** Destination in score seconds. Source sample time remains immutable. */
  arrival?: number;
  music?: MusicMark;
  /** Native position cue part, measured backwards from the light arrival. */
  motor?: { duration: number; settle: number };
  label: string;
  source: number;
  design: Design;
  contrast?: number;
  shape?: FadeShape;
  colors: Colors;
  locked: boolean;
};
export type Study = {
  points?: Observation[];
  title: string;
  url?: string;
  genre: Genre;
  frames: StudyFrame[];
  length: number;
};
export type Placement = { start: number; length: number };
const round = (n: number) => +n.toFixed(5);
const tint = (color: string) => {
  const v = color
    .slice(1)
    .match(/../g)!
    .map((b) => parseInt(b, 16));
  const peak = Math.max(...v, 28);
  return (
    '#' +
    v
      .map((n) =>
        Math.round((n * 255) / peak)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
};
export const sourceColors = (v: Visual) => v.colors.map(tint) as Colors;
export function makeStudy(shots: Shot[], genre: Genre, title: string, length: number, origin = 0): Study {
  const drafts = interpret(shots, genre);
  return {
    genre,
    title,
    length,
    frames: shots.map((shot, j) => ({
      ...shot,
      source: origin + shot.time,
      label: 'Look ' + String(j + 1).padStart(2, '0'),
      locked: false,
      design: drafts[j],
      colors: sourceColors(shot.visual),
    })),
  };
}

const head = (f: Fixture) => f.kind === 'moving_head' || f.kind === 'spot';
const third = (x: number) => (x < 0.36 ? 0 : x > 0.64 ? 2 : 1);
function zones(v: Visual) {
  const light = [0, 0, 0];
  v.grid.forEach((y, n) => (light[Math.floor((n % 6) / 2)] += y));
  const high = Math.max(...light, 0.005);
  return light.map((x) => clamp(Math.sqrt(x / high)));
}
function distance(f: Fixture, v: Visual) {
  return Math.abs(f.x - v.x) + 0.4 * Math.abs(f.y - v.y);
}
const motion: Record<Design['style'], Layer['movement']> = {
  hold: 'hold',
  canopy: 'canopy',
  special: 'hold',
  fan: 'fan',
  cross: 'cross',
  pulse: 'hold',
  wave: 'wave',
  sweep: 'sweep',
  silhouette: 'hold',
  blackout: 'hold',
};

/** Partition the physical patch, then score the banks independently. One layer
 * owns a fixture at a time. No projections or reference media enter output. */
export function paintReference(show: Show, frame: StudyFrame, genre: Genre): Pick<Cue, 'layers' | 'focus'> {
  const { visual: v, design: d } = frame;
  const darkness = d.style === 'blackout' || d.gain === 0;
  const theatre = genre === 'theatre';
  const special = d.style === 'special',
    silhouette = d.style === 'silhouette';
  const banks = zones(v),
    intensity = darkness
      ? 0
      : clamp((0.035 + Math.sqrt(v.level) * 1.14 + 0.21 * v.coverage + 0.16 * v.peak) * d.gain);
  const layers: Layer[] = [],
    focus: Cue['focus'] = {};
  const [base, body, high] = frame.colors;
  const original = sourceColors(v);
  const measured = frame.colors.every((c, i) => c.toLowerCase() === original[i]);
  const focusColor = theatre && !silhouette ? '#ffe0b9' : high;
  const present = show.fixtures.filter((f) => f.enabled);
  const onlyStrip = present.length === 1 && !head(present[0]);
  const keyBank = present.filter((f) => head(f) && (theatre ? f.group === 'truss' : f.group === 'wings'));
  const keyIds = new Set(
    (keyBank.length ? keyBank : present.filter(head))
      .sort((a, b) => distance(a, v) - distance(b, v))
      .slice(0, special ? 2 : theatre ? 4 : 0)
      .map((f) => f.id),
  );
  const aimed = special || theatre;
  // Weight elevated, mid-stage and floor banks separately. Each bank samples the
  // two columns of the map above its patch position. At zero the fill is even.
  const shaped = frame.contrast ?? 1;
  const peak = Math.max(...v.grid, 0.005);
  const angle = clamp(v.angle / 90, -1, 1);
  const moving = !['hold', 'special', 'silhouette', 'blackout'].includes(d.style);
  function emit(role: Fixture['group'], fixtures: Fixture[], zone: number, key = false) {
    if (!fixtures.length) return;
    const motor = fixtures.some((f) => head(f) || f.optic === 'batten');
    const low = role === 'floor' || role === 'rim';
    const screen = role === 'center' || !motor;
    const tintZone = tint(v.zones[zone]);
    const local = measured && tintZone !== '#000000' ? tintZone : [base, body, high][zone];
    const row = Math.min(3, Math.floor(clamp(fixtures.reduce((n, f) => n + f.y, 0) / fixtures.length) * 4));
    const x = zone * 2;
    const band = (k: number) => (v.grid[6 * k + x] + v.grid[6 * k + x + 1]) / (2 * peak);
    const field = 0.64 * band(row) + 0.18 * band(Math.max(0, row - 1)) + 0.18 * band(Math.min(3, row + 1));
    const weight = onlyStrip ? 1 : (0.45 * banks[zone] + 0.55 * Math.sqrt(field)) ** shaped;
    const level = key
      ? intensity * (special ? 1 : 0.83)
      : intensity *
        weight *
        (special
          ? 0.065 + 0.65 * v.coverage
          : silhouette && zone === 1
            ? 0.095
            : screen
              ? 0.65
              : low
                ? 0.77
                : 0.92);
    const palette: Colors = key
      ? [focusColor, focusColor, focusColor]
      : onlyStrip
        ? [base, body, high]
        : measured
          ? [local, local, low ? base : local]
          : low
            ? [local, base, body]
            : screen
              ? [local, body, local]
              : [local, base, high];
    const movement = key || !motor || (theatre && !moving) ? 'hold' : motion[d.style];
    const aim = key
      ? { x: clamp(v.x, 0.1, 0.9), y: 0.82, depth: clamp(0.2 + 0.36 * v.y, 0.18, 0.7) }
      : undefined;
    if (aim) for (const f of fixtures) focus[f.id] = aimAtPoint(f, show.venue, aim);
    const animated = moving && !key && !darkness;
    const effect: Layer['effect'] = key
      ? 'solid'
      : d.style === 'pulse'
        ? 'pulse'
        : !animated
          ? 'wash'
          : screen
            ? d.style === 'wave'
              ? 'sweep'
              : d.style === 'cross'
                ? 'mirror'
                : 'wash'
            : 'wash';
    layers.push(
      makeLayer({
        target: role,
        mask: fixtures.map((f) => f.id),
        name:
          (key ? 'Key · ' : groups[role] + ' · ') +
          (onlyStrip ? 'Ribbon' : ['Left', 'Center', 'Right'][zone]),
        colors: palette,
        level: round(clamp(level)),
        speed: animated ? round(0.3 + d.travel * 1.25) : 0,
        signal: 'off',
        amount: 0,
        phase: round(clamp(0.5 + angle * 0.32 + (zone - 1) * 0.11)),
        spread: round(clamp(v.width, 0.08, 1)),
        effect,
        ...(motor
          ? {
              movement,
              zoom: key ? Math.min(18, d.zoom) : d.zoom,
              travel: animated ? d.travel : 0,
              iris: key ? 0.78 : 1,
              frost: key ? 0.08 : !animated ? 0.22 : 0.02,
              gobo: 'open' as const,
            }
          : {}),
        blend: 'normal',
        keepColor: true,
      }),
    );
  }
  for (const role of roles) {
    const bank = present.filter((f) => f.group === role);
    if (!bank.length) continue;
    if (aimed && !silhouette)
      emit(
        role,
        bank.filter((f) => keyIds.has(f.id)),
        third(v.x),
        true,
      );
    for (const k of [0, 1, 2]) {
      const members = bank.filter((f) => third(f.x) === k && (!aimed || silhouette || !keyIds.has(f.id)));
      emit(role, members, k);
    }
  }
  if (!layers.length) throw Error('Patch and enable fixtures before building a reference score.');
  return { layers, focus };
}

export { frameTimes } from './referenceTiming';

/** Keep a separate identity table per draft. Source time identifies the look,
 * and the patch mask identifies its layer, even when its fade moves the GO. */
export function referenceCompiler(source: Show) {
  const ids = new Map<string, string>();
  function identify(key: string, seed: string) {
    const value = ids.get(key) ?? seed;
    ids.set(key, value);
    return value;
  }
  return (study: Study, place: Placement, link?: LinkedPassage) =>
    buildStudy(source, study, place, link, identify);
}
type Identify = (key: string, seed: string) => string;
function motorTransition(show: Show, frame: StudyFrame, total: number, lightFade: number): Transition {
  const { duration, settle } = frame.motor!;
  const delay = round(total - duration - settle);
  if (delay < 0)
    throw Error(
      'Motor timing for “' + frame.label + '” no longer fits. Shorten the move or lengthen the passage.',
    );
  // The group clock keeps the whole existing optical fade, including its
  // easing and spatial stagger. The position part uses its own GO clock.
  const transition = referenceTransition(frame.shape) ?? {};
  if (total > lightFade) {
    const start = 1 - lightFade / total;
    transition.groups = Object.fromEntries(roles.map((role) => [role, { start, end: 1 }]));
  }
  const fixtures = show.fixtures.filter(hasMotor).map((f) => f.id);
  if (fixtures.length) {
    transition.landPosition = true;
    transition.parts = [
      { number: 1, name: 'Motor lead', fixtures, lanes: ['position'], delay, duration, ease: 'linear' },
    ];
  }
  return transition;
}
function renderCues(
  show: Show,
  study: Study,
  times: ReturnType<typeof frameTimes>,
  removed: Cue[],
  identify?: Identify,
) {
  return study.frames.map((frame, j): Cue => {
    const { go, fade } = times[j];
    const transition = frame.motor
      ? motorTransition(show, frame, fade, times[j].lightFade ?? fade)
      : fade
        ? referenceTransition(frame.shape)
        : undefined;
    const shared = removed.find((c) => Math.abs(c.time - go) < 0.000001);
    const delta = j ? round(go - times[j - 1].go) : 0;
    const auto = study.genre === 'concert' && delta >= 0.05 && delta <= 7200;
    const paint = paintReference(show, frame, study.genre);
    if (identify)
      for (const layer of paint.layers)
        layer.id = identify(JSON.stringify([frame.time, layer.target, layer.mask]), layer.id);
    return {
      ...paint,
      ...(transition ? { transition } : {}),
      time: go,
      fade,
      id: shared?.id ?? identify?.('look-' + frame.time, uid()) ?? uid(),
      name: frame.label,
      notes:
        'Reference ' +
        frame.source.toFixed(3) +
        ' s · ' +
        frame.design.reason +
        (frame.cut ? ' · Check camera edit.' : ''),
      ...(auto ? { trigger: { kind: 'time' as const, value: delta } } : {}),
    };
  });
}

export function compileStudy(show: Show, study: Study, place: Placement, link?: LinkedPassage): Show {
  return buildStudy(show, study, place, link);
}
function buildStudy(
  show: Show,
  study: Study,
  place: Placement,
  link?: LinkedPassage,
  identify?: Identify,
): Show {
  const end = round(place.start + place.length);
  if (!(place.start >= 0 && place.length >= 0.05 && end <= show.duration + 1e-6))
    throw Error('Choose a passage inside the show.');
  const times = frameTimes(study, place);
  if (times.some(({ go }, k) => go >= end || (k && go - times[k - 1].go < 0.01 - 1e-8)))
    throw Error('Allow more time between looks.');
  if (
    study.genre === 'concert' &&
    study.frames.some((f) => f.arrival !== undefined) &&
    times.some(({ go }, i) => i && go - times[i - 1].go < 0.05 - 1e-7)
  )
    throw Error('Allow 50 ms between timed concert cues after alignment.');
  const keep = show.cues.filter((c) => c.time < place.start || c.time >= end);
  const removed = show.cues.filter((c) => c.time >= place.start && c.time < end);
  if (removed.some((c) => c.arc?.locked))
    throw Error('A locked Song arc cue is inside the passage. Move the passage or unlock it in Song arc.');
  // New frames in a linked score must never borrow an existing cue's ID.
  let generated = renderCues(show, study, times, link ? [] : removed, identify);
  if (link) {
    const before = renderCues(show, link.study, frameTimes(link.study, link.passage), removed);
    generated = mergePassage(link, study, place, removed, before, generated);
  }
  const used = new Set(generated.map((c) => c.id));
  const stale = new Set(removed.filter((c) => !used.has(c.id)).map((c) => c.id));
  if (
    [...keep, ...generated].some((c) => Object.values(c.marks ?? {}).some((m) => m.from && stale.has(m.from)))
  )
    throw Error(
      'A mark outside the passage references a cue inside it. Move the passage or revise the mark first.',
    );
  if (!link && end < show.duration && !keep.some((c) => c.time === end)) {
    const previous = show.cues[cueAt(show.cues, end)];
    const restore: Cue = {
      ...structuredClone(previous),
      id: identify?.('resume', uid()) ?? uid(),
      name: 'Resume · ' + previous.name.slice(0, 62),
      time: end,
      fade: 0,
    };
    delete restore.trigger;
    delete restore.transition;
    delete restore.marks;
    keep.push(restore);
  }
  const result = { ...show, cues: [...keep, ...generated].sort((a, b) => a.time - b.time) };
  if (result.cues.length > 512) throw Error('This edit exceeds 512 cues. Shorten the passage.');
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 16 * 1024 * 1024)
    throw Error('This edit exceeds 16 MiB. Use fewer frames.');
  return validateShow(result);
}

/** A bounded search around a cue, scored against real preview pixels. */
export function alternatives(f: StudyFrame, actual: Visual): Design[] {
  const d = f.design;
  if (f.locked || d.style === 'blackout') return [];
  const gap = compareVisual(f.visual, actual);
  if (gap.loss < 0.006) return [];
  const bias = clamp((f.visual.level + 0.028) / (actual.level + 0.028), 0.24, 2);
  const zoom = clamp((f.visual.coverage + 0.035) / (actual.coverage + 0.035), 0.38, 1.9);
  const axes = [
    { ...d, gain: round(clamp(d.gain * bias, 0, 2)) },
    { ...d, zoom: Math.round(clamp(d.zoom * Math.sqrt(zoom), 2, 60)) },
    {
      ...d,
      gain: round(clamp(d.gain * Math.sqrt(bias), 0, 2)),
      zoom: Math.round(clamp(d.zoom * zoom, 2, 60)),
    },
    { ...d, gain: round(clamp(d.gain * (f.visual.coverage < 0.14 ? 0.25 : 0.6), 0, 2)) },
    { ...d, gain: round(clamp(d.gain * 1.45, 0, 2)) },
  ];
  return Array.from(
    new Map(
      axes.filter((a) => a.gain !== d.gain || a.zoom !== d.zoom).map((a) => [a.gain + '-' + a.zoom, a]),
    ).values(),
  );
}
