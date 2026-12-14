import { hexToRgb } from '../engine/math';
import type { RGB, StageGroupRole } from '../types';
import { roles, type Fixture, type Layer } from './model';

export type LyricAccent = {
  color: string;
  level: number;
  duration: number;
  shape: 'hit' | 'bloom' | 'echo' | 'sweep';
  target: Layer['target'];
};
export type LyricLine = { text: string; time?: number; accent?: LyricAccent };

export const lyricShapes = { hit: 'Hit', bloom: 'Bloom', echo: 'Echo', sweep: 'Sweep' };
export const lyricLimit = 1024;

function record(x: unknown, keys: string[]) {
  return !!x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every((k) => keys.includes(k));
}
export function validateLyrics(lines: LyricLine[], duration: number) {
  if (!Array.isArray(lines) || lines.length > lyricLimit) throw Error('Use up to 1,024 lyric lines.');
  const times = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (
      !record(line, ['text', 'time', 'accent']) ||
      typeof line.text !== 'string' ||
      !line.text.trim() ||
      line.text.length > 240 ||
      /[\x00-\x1f\x7f\u2028\u2029]/.test(line.text)
    )
      throw Error(`Check lyric ${i + 1}. Use a single line of 1–240 characters.`);
    const { time, accent: a } = line;
    if (time !== undefined) {
      if (!Number.isFinite(time) || time < 0 || time >= duration)
        throw Error(`Lyric ${i + 1} needs a time inside the song.`);
      if (times.has(time)) throw Error(`Lyric ${i + 1} shares a start time. Move it or combine the lines.`);
      times.add(time);
    }
    if (
      a !== undefined &&
      (!record(a, ['color', 'level', 'duration', 'shape', 'target']) ||
        typeof a.color !== 'string' ||
        !/^#[a-f\d]{6}$/i.test(a.color) ||
        !Number.isFinite(a.level) ||
        a.level < 0 ||
        a.level > 1 ||
        !Number.isFinite(a.duration) ||
        a.duration < 0.1 ||
        a.duration > 12 ||
        typeof a.shape !== 'string' ||
        !Object.hasOwn(lyricShapes, a.shape) ||
        !(a.target === 'all' || roles.includes(a.target)))
    )
      throw Error(`Check the color, group, strength and duration of accent ${i + 1}.`);
  }
}

export function scaleLyrics(lines: LyricLine[] | undefined, scale: number) {
  return lines?.map((l) => ({
    ...l,
    ...(l.time === undefined ? {} : { time: l.time * scale }),
    ...(l.accent
      ? { accent: { ...l.accent, duration: Math.max(0.1, Math.min(12, l.accent.duration * scale)) } }
      : {}),
  }));
}

// The script stays in reading order while a designer taps lines, works out of
// sequence or leaves gaps. Playback and arrival times follow the song clock.
export function lyricAt(lines: LyricLine[], time: number) {
  let id = -1,
    last = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].time;
    if (t !== undefined && t <= time && t > last) {
      id = i;
      last = t;
    }
  }
  return id;
}

export function accentWeight(shape: LyricAccent['shape'], progress: number, x = 0.5) {
  if (progress < 0 || progress >= 1) return 0;
  if (shape === 'hit') return (1 - progress) ** 2;
  if (shape === 'bloom') return Math.sin(Math.PI * progress) ** 2;
  if (shape === 'echo') return progress < 0.5 ? (1 - progress * 2) ** 2 : 0.58 * (2 - progress * 2) ** 2;
  const d = Math.abs(x - (progress * 1.5 - 0.25));
  return d >= 0.25 ? 0 : 0.5 + 0.5 * Math.cos(4 * Math.PI * d);
}

type Ink = { start: number; progress: number; level: number; color: RGB; shape: LyricAccent['shape'] };
type Accents = Partial<Record<StageGroupRole, Ink>>;
// Compile once per frame. The most recently started active line wins on
// each group, independent of frame history, scrubbing and rendering speed.
export function activeLyrics(lines: LyricLine[], time: number) {
  let found: Accents | undefined;
  if (time < 0) return;
  for (const l of lines) {
    const a = l.accent,
      start = l.time;
    if (!a || !a.level || start === undefined || start > time || start + a.duration <= time) continue;
    found ??= {};
    const ink = {
      start,
      progress: (time - start) / a.duration,
      level: a.level,
      color: hexToRgb(a.color),
      shape: a.shape,
    };
    for (const role of roles)
      if ((a.target === 'all' || a.target === role) && (!found[role] || found[role]!.start < start))
        found[role] = ink;
  }
  return found;
}

// Color only. Peak output cannot exceed the level already granted by the
// cue, executor, master and group. Never open a dark head during a move.
export function tintLyric(ink: Ink, f: Fixture, rgb: Uint8Array, single: boolean) {
  const { shape, progress, color, level } = ink;
  const strip = shape === 'sweep' && f.kind === 'strip' && rgb.length > 3;
  let mix = level * accentWeight(shape, progress, f.x);
  if (!strip && !mix) return;
  for (let i = 0; i < rgb.length; i += 3) {
    if (strip) {
      const u = i / (rgb.length - 3);
      mix = level * accentWeight(shape, progress, single ? u : f.x + (u - 0.5) * f.width);
    }
    if (!mix) continue;
    const factor = Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) * mix;
    for (let k = 0; k < 3; k++) rgb[i + k] = Math.round(rgb[i + k] * (1 - mix) + color[k] * factor);
  }
}
