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
import { makeLayer } from './presets';
import { interpret, type Shot, type Design } from './referenceDirector';
import { compareVisual, validVisual, type Visual } from './referenceMetrics';
import { aimAtPoint } from './heads';
import { maxScoreSize, readObservations, trackStudy, type Observation } from './referenceTrack';
import type { Wave, Transition, Window } from './transition';

export type FadeShape = { curve: Window['ease']; wave: Wave; stagger: number };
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
export type Genre = 'concert' | 'theatre';
export type StudyFrame = Shot & {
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
      colors: shot.visual.colors.map(tint) as Colors,
    })),
  };
}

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
  let last = -1;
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
      typeof d.style !== 'string' ||
      !Object.hasOwn(styles, d.style) ||
      !str(d.reason, 500) ||
      !bounded(d.gain, 2) ||
      !bounded(d.fade, 10) ||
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
      ...(f.contrast !== undefined ? { contrast: f.contrast } : {}),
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
    const measured = frame.colors.every((c, i) => c === tint(v.colors[i]));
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

/** The reference time is the end of the fade. The first look cuts at the
 * insertion point. The next cue cannot start before the previous sample. */
export function frameTimes(study: Study, place: Placement) {
  const scale = place.length / study.length;
  return study.frames.map((f, j) => {
    const at = round(place.start + f.time * scale);
    const gap = j ? (f.time - study.frames[j - 1].time) * scale : 0;
    const fade = round(Math.min(f.design.fade, Math.max(0, gap - 0.025)));
    return { at, go: round(at - fade), fade };
  });
}

export function compileStudy(show: Show, study: Study, place: Placement): Show {
  const end = round(place.start + place.length);
  if (!(place.start >= 0 && place.length >= 0.05 && end <= show.duration + 1e-6))
    throw Error('Choose a passage inside the show.');
  const times = frameTimes(study, place);
  if (times.some(({ go }, k) => go >= end || (k && go - times[k - 1].go < 0.01 - 1e-8)))
    throw Error('Allow more time between looks.');
  const keep = show.cues.filter((c) => c.time < place.start || c.time >= end);
  const removed = show.cues.filter((c) => c.time >= place.start && c.time < end);
  if (removed.some((c) => c.arc?.locked))
    throw Error('A locked Song arc cue is inside the passage. Move the passage or unlock it in Song arc.');
  const generated = study.frames.map((frame, j): Cue => {
    const { go, fade } = times[j];
    const transition = fade ? referenceTransition(frame.shape) : undefined;
    const shared = removed.find((c) => Math.abs(c.time - go) < 0.000001);
    const delta = j ? round(go - times[j - 1].go) : 0;
    const auto = study.genre === 'concert' && delta >= 0.05 && delta <= 7200;
    return {
      ...paintReference(show, frame, study.genre),
      ...(transition ? { transition } : {}),
      time: go,
      fade,
      id: shared?.id ?? uid(),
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
  const used = new Set(generated.map((c) => c.id));
  const stale = new Set(removed.filter((c) => !used.has(c.id)).map((c) => c.id));
  if (keep.some((c) => Object.values(c.marks ?? {}).some((m) => m.from && stale.has(m.from))))
    throw Error(
      'A mark outside the passage references a cue inside it. Move the passage or revise the mark first.',
    );
  if (end < show.duration && !keep.some((c) => c.time === end)) {
    const previous = show.cues[cueAt(show.cues, end)];
    const restore: Cue = {
      ...structuredClone(previous),
      id: uid(),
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
