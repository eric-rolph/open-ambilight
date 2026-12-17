import { scaleCueMotions, validateCueStack, type Show } from './model';
import { validateEffects } from './fx';
import { validateLyrics } from './lyrics';
import { validateClock } from './syncClock';
import { validateExecutors } from './executors';
import { maxCommand, maxSteps } from './planSteps';

export const laneNames = {
  fx: 'Visual FX',
  lyrics: 'Lyrics',
  markers: 'Clock markers',
  take: 'Playback take',
};
export type Lane = keyof typeof laneNames;
export type Move = { lane: Lane; name: string; from: number; to: number; end?: number; newEnd?: number };
export type Start = { number: number; time: number };

// Every cue, including a skipped cue, is a fixed correspondence. This also
// anchors zero and song end so repeated sections cannot stretch the recording.
export function conformCues(source: Show, starts: Start[], lanes: Lane[] = []) {
  const cues = source.cues.slice(),
    used = new Set<number>();
  let count = 0;
  for (const { number: n, time } of starts) {
    const prev = cues[n - 1];
    if (!Number.isInteger(n) || !prev || used.has(n)) throw Error('Use each existing cue number once.');
    if (!Number.isFinite(time) || time < 0 || time >= source.duration || (n === 1 && time !== 0))
      throw Error(`Cue ${n} must start inside the song. Cue 1 stays at zero.`);
    used.add(n);
    if (time !== prev.time) {
      cues[n - 1] = { ...prev, time };
      count++;
    }
  }
  for (let i = 1; i < cues.length; i++) {
    if (cues[i].time <= cues[i - 1].time)
      throw Error(`Cue ${i + 1} must start after cue ${i}. Adjust the time or restore both cues.`);
  }
  // Key times are relative to each cue, so a changed boundary affects
  // both neighboring motions, including any in the preceding fixed cue.
  if (count) for (const [i, c] of cues.entries()) {
    if (!c.tracking) continue;
    const prior = (source.cues[i + 1]?.time ?? source.duration) - source.cues[i].time;
    const span = (cues[i + 1]?.time ?? source.duration) - c.time;
    if (Math.abs(prior - span) > 1e-10) cues[i] = scaleCueMotions(c, span / prior);
  }
  const next = { ...source, cues };
  validateCueStack(next);
  const moves: Move[] = [];
  const remap = (t: number) => {
    if (t <= 0 || t >= source.duration) return Math.max(0, Math.min(t, source.duration));
    let lo = 0,
      hi = cues.length;
    while (hi - lo > 1) {
      const j = (lo + hi) >> 1;
      if (source.cues[j].time <= t) lo = j;
      else hi = j;
    }
    const left = source.cues[lo].time,
      right = source.cues[hi]?.time ?? source.duration,
      a = cues[lo].time,
      b = cues[hi]?.time ?? source.duration;
    if (a === left && b === right) return t;
    if (t === left) return a;
    return Math.min(b, a + ((t - left) / (right - left)) * (b - a));
  };
  const point = (lane: Lane, name: string, from: number) => {
    const to = remap(from);
    if (to !== from) moves.push({ lane, name, from, to });
    return to;
  };
  if (count && lanes.includes('fx') && source.effects) {
    next.effects = source.effects.map((c) => {
      const end = c.start + c.duration,
        start = remap(c.start),
        newEnd = remap(end);
      const peak = c.start + c.fadeIn,
        tail = end - c.fadeOut;
      const p = remap(peak),
        q = remap(tail);
      if (start === c.start && newEnd === end && p === peak && q === tail) return c;
      moves.push({ lane: 'fx', name: c.name, from: c.start, to: start, end, newEnd });
      return {
        ...c,
        start,
        duration: newEnd - start,
        fadeIn: Math.max(0, p - start),
        fadeOut: Math.max(0, newEnd - q),
      };
    });
    validateEffects(next.effects, next.duration);
  }
  if (count && lanes.includes('lyrics') && source.lyrics) {
    next.lyrics = source.lyrics.map((l) =>
      l.time === undefined ? l : { ...l, time: point('lyrics', l.text, l.time) },
    );
    validateLyrics(next.lyrics, next.duration);
  }
  if (count && lanes.includes('markers') && source.timecode) {
    next.timecode = {
      ...source.timecode,
      markers: source.timecode.markers.map((m) => ({ ...m, at: point('markers', m.name, m.at) })),
    };
    validateClock(next.timecode, next.duration);
  }
  if (count && lanes.includes('take') && source.take) {
    const slots = new Map(source.executors?.map((x) => [x.id, x.name]));
    next.take = source.take.map((e) => ({
      ...e,
      at: point('take', (slots.get(e.executor) ?? 'Playback') + ' · ' + e.action, e.at),
    }));
    validateExecutors(next);
  }
  const fades = cues.filter(
    (c, i) =>
      c.time + c.fade > (cues[i + 1]?.time ?? source.duration) &&
      (c.time !== source.cues[i].time || cues[i + 1]?.time !== source.cues[i + 1]?.time),
  ).length;
  return { show: next, count, moves, fades };
}

export function conformCommand(show: Show, line: string) {
  if (!/^conform\b/i.test(line)) return;
  const syntax = 'Use conform 2=12.5 3=21 with fx markers, or conform 2-5 shift -80ms. Times are in seconds.';
  const [body, options, ...extra] = line
    .trim()
    .toLowerCase()
    .split(/\s+with\s+/);
  const lanes = options?.split(/\s+/) ?? [];
  if (extra.length || lanes.some((k) => !Object.hasOwn(laneNames, k))) throw Error(syntax);
  const starts: Start[] = [];
  const shift = /^conform\s+(\d+)(?:-(\d+))?\s+shift\s+([-+]?\d+(?:\.\d+)?)ms$/.exec(body);
  if (shift) {
    const first = +shift[1],
      last = +(shift[2] ?? shift[1]);
    if (first < 2 || last < first || last > show.cues.length)
      throw Error('Select cues from 2 through ' + show.cues.length + '. Cue 1 is fixed.');
    for (let n = first; n <= last; n++)
      starts.push({ number: n, time: show.cues[n - 1].time + +shift[3] / 1000 });
  } else {
    for (const term of body.split(/\s+/).slice(1)) {
      const match = /^(\d+)=(\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/.exec(term);
      if (!match) throw Error(syntax);
      starts.push({ number: +match[1], time: +match[2] });
    }
  }
  if (!starts.length) throw Error(syntax);
  const { show: result, count, moves, fades } = conformCues(show, starts, lanes as Lane[]);
  Object.assign(show, result);
  return {
    title: 'Conform cue timing',
    detail:
      `${count} cue starts · ${moves.length} linked edits` + (fades ? ` · ${fades} overlapping fades` : ''),
  };
}

// Move earlier cues from left to right, later ones right to left. Even a
// long edit split across multiple Assistant steps stays ordered at each step.
export function conformSteps(source: Show, target: Show, lanes: Lane[]) {
  const suffix = lanes.length ? ' with ' + lanes.join(' ') : '';
  const earlier: string[] = [],
    later: string[] = [];
  target.cues.forEach((c, i) => {
    const old = source.cues[i].time;
    if (c.time !== old) (c.time < old ? earlier : later).push(`${i + 1}=${c.time}`);
  });
  const lines: string[] = [];
  let line = 'conform';
  for (const term of earlier.concat(later.reverse())) {
    if (line.length + 1 + term.length + suffix.length > maxCommand) {
      lines.push(line + suffix);
      line = 'conform';
    }
    line += ' ' + term;
  }
  if (line !== 'conform') lines.push(line + suffix);
  return lines.length > maxSteps ? undefined : lines.join('\n');
}
