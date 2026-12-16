import { fitPace } from './pathPace';
import { localRequest } from './directorRequest';
import { validateFocusPath, type FocusPath, type FocusKey } from './focusPath';
import type { Venue } from './model';

export const pathPresets = {
  cross: 'Cross stage',
  entrance: 'Downstage entrance',
  center: 'Hold center',
  return: 'Round trip',
  arc: 'Sweeping arc',
  refrain: 'Chorus lift',
} as const;
export type PathPreset = keyof typeof pathPresets;
export type PathContext = { venue: Venue; duration: number; bpm: number; selected?: number };

// Phrase fractions let a shape land on the same musical divisions when
// another cue has a different tempo or length. Repeat marks create rests.
type Stop = [fraction: number, across: number, depth: number, height?: number];
const shapes: Record<PathPreset, Stop[]> = {
  cross: [
    [0, 0.16, 0.34],
    [0.5, 0.5, 0.34],
    [1, 0.84, 0.34],
  ],
  entrance: [
    [0, 0.52, 0.86],
    [0.25, 0.52, 0.86],
    [0.75, 0.48, 0.18],
    [1, 0.48, 0.18],
  ],
  center: [
    [0, 0.5, 0.5],
    [1, 0.5, 0.5],
  ],
  return: [
    [0, 0.2, 0.35],
    [0.375, 0.8, 0.35],
    [0.625, 0.8, 0.35],
    [1, 0.2, 0.35],
  ],
  arc: [
    [0, 0.15, 0.27],
    [0.25, 0.3, 0.55],
    [0.5, 0.5, 0.68],
    [0.75, 0.7, 0.55],
    [1, 0.85, 0.27],
  ],
  refrain: [
    [0, 0.5, 0.8, 0.25],
    [0.25, 0.5, 0.8, 0.25],
    [0.5, 0.5, 0.48, 1.3],
    [0.75, 0.5, 0.24, 1.6],
    [1, 0.5, 0.24, 1.6],
  ],
};
function check({ venue: v, bpm, duration }: PathContext) {
  if (
    ![v.width, v.height, v.depth, bpm, duration].every(Number.isFinite) ||
    ![v.width, v.height, v.depth].every((n) => n >= 1 && n <= 1000) ||
    !(duration > 0 && duration <= 86400) ||
    !(bpm >= 40 && bpm <= 240)
  )
    throw Error('Check the stage dimensions, cue length and tempo.');
}
function span(t: number) {
  if (!(t >= 0.01 && t <= 3600)) throw Error('Use a path between 0.01 and 3,600 seconds.');
  return t;
}
function cueSpan(ctx: PathContext) {
  return Math.min(3600, ctx.duration);
}
// Avoid 0.01 s intervals becoming 0.009999 s during a time conversion.
const tidy = (n: number) => +n.toFixed(9);
function done(keys: FocusKey[], active = true) {
  const result = { active, keys };
  validateFocusPath(result);
  return result;
}
export function makePath(preset: PathPreset, ctx: PathContext): FocusPath {
  check(ctx);
  if (!Object.hasOwn(shapes, preset)) throw Error('Choose a path preset.');
  // Every adjacent mark must retain 10 ms, even for a near-zero cue.
  const length = span(Math.max(0.04, cueSpan(ctx)));
  return done(
    shapes[preset].map(([beat, x, depth, h = 1.3]) => ({
      time: tidy(length * beat),
      x,
      depth,
      y: 1 - Math.min(h, ctx.venue.height * 0.9) / ctx.venue.height,
      curve: 'smooth',
    })),
  );
}

class UnknownDirection extends Error {}
const number = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const unit = '(beats?|b|s|sec(?:ond)?s?)';
const timePattern = new RegExp('^(?:at|to|over|in|duration|retime(?: to)?) (' + number + ') ?' + unit + '$');
const positionPattern = new RegExp('^(?:at|to) (' + number + ') (' + number + ') (' + number + ')(?: m)?$');
const directions = '(left|right|raise|lower|up|down|upstage|downstage)';
const distance = '(' + number + ')(?: ?(?:m|metres?|meters?))?';
const offsetPattern = new RegExp('^' + directions + ' (?:by )?' + distance + '$');
const swappedOffset = new RegExp('^' + distance + ' ' + directions + '$');
const shiftPattern = new RegExp('^(earlier|later) (?:by )?(' + number + ') ?' + unit + '$');
function seconds(raw: string, unit: string, ctx: PathContext) {
  return tidy(Number(raw) * (unit.startsWith('b') ? 60 / ctx.bpm : 1));
}
function axis(n: number) {
  if (n < -1e-9 || n > 1 + 1e-9)
    throw Error('That move leaves the stage. Use a smaller distance or choose another mark.');
  return Math.min(1, Math.max(0, n));
}

function applyLine(path: FocusPath, raw: string, ctx: PathContext): FocusPath {
  let command = raw
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:please |make |move |shift |set |the |it |path |whole path )+/, '')
    .replace(/\bcentre\b/g, 'center');
  const key = /^(?:(?:key(?:frame)?|mark) #?(\d+)|(?:the )?(selected|first|last)(?: key| mark)?) (.+)$/.exec(
    command,
  );
  const { keys, active } = path;
  const i = key
    ? key[1]
      ? Number(key[1]) - 1
      : key[2] === 'first'
        ? 0
        : key[2] === 'last'
          ? keys.length - 1
          : ctx.selected
    : undefined;
  if (key) {
    if (i === undefined || !Number.isInteger(i) || !keys[i])
      throw Error('Choose a key between 1 and ' + keys.length + '.');
    command = key[3];
  }
  const update = (edit: (k: FocusKey) => FocusKey) =>
    done(
      keys.map((k, n) => (i === undefined || i === n ? edit(k) : k)),
      active,
    );
  const { venue: v } = ctx;
  const end = keys.at(-1)!.time;
  const curve = /^(?:curve )?(smooth|linear|hold)$/.exec(command);
  if (curve) return update((k) => ({ ...k, curve: curve[1] as FocusKey['curve'] }));
  const offset = offsetPattern.exec(command);
  const swapped = offset ? null : swappedOffset.exec(command);
  if (offset || swapped) {
    const dir = offset ? offset[1] : swapped![2];
    const amount = Number(offset ? offset[2] : swapped![1]);
    const delta = ['left', 'downstage', 'raise', 'up'].includes(dir) ? -amount : amount;
    if (dir === 'left' || dir === 'right') return update((k) => ({ ...k, x: axis(k.x + delta / v.width) }));
    if (dir === 'upstage' || dir === 'downstage')
      return update((k) => ({ ...k, depth: axis(k.depth + delta / v.depth) }));
    return update((k) => ({ ...k, y: axis(k.y + delta / v.height) }));
  }
  const time = timePattern.exec(command);
  if (i !== undefined) {
    const position = positionPattern.exec(command);
    if (position)
      return update((k) => ({
        ...k,
        x: axis(+position[1] / v.width),
        y: axis(1 - +position[2] / v.height),
        depth: axis(+position[3] / v.depth),
      }));
    const shift = shiftPattern.exec(command);
    if (time || shift) {
      const t = time
        ? seconds(time[1], time[2], ctx)
        : tidy(keys[i].time + seconds(shift![2], shift![3], ctx) * (shift![1] === 'earlier' ? -1 : 1));
      return update((k) => ({ ...k, time: t }));
    }
    throw new UnknownDirection('Try “Key 2 upstage 1 m” or “Key 2 at 4 beats”.');
  }
  const pace =
    /^(walk|pace|stretch|limit speed)(?: (?:at|to))? (\d*\.?\d+) ?(?:m\/s|mps|met(?:res|ers) per second)$/.exec(
      command,
    );
  if (pace) return fitPace(path, v, Number(pace[2]), pace[1] === 'stretch' ? 'time' : 'route');
  const preset = Object.keys(pathPresets).find(
    (k) => command === k || pathPresets[k as PathPreset].toLowerCase() === command,
  );
  if (preset) return { ...makePath(preset as PathPreset, ctx), active };
  if (/^trace [\d.+-]/.test(command)) {
    const points = command.slice(6).split(' ');
    if (
      points.length < 2 ||
      points.length > 128 ||
      points.some((p) => !/^(?:\d{1,2}|100)\/(?:\d{1,2}|100)$/.test(p))
    )
      throw Error('Trace needs 2–128 across/depth percentages, for example “Trace 10/20 50/80 90/20”.');
    return done(
      points.map((p, index) => {
        const [x, depth] = p.split('/').map(Number);
        return {
          x: x / 100,
          depth: depth / 100,
          y: keys[0].y,
          curve: 'smooth',
          time: tidy((end * index) / (points.length - 1)),
        };
      }),
      active,
    );
  }
  if (command === 'mirror' || command === 'flip' || command === 'mirror left to right')
    return update((k) => ({ ...k, x: 1 - k.x }));
  if (command === 'mirror depth') return update((k) => ({ ...k, depth: 1 - k.depth }));
  if (command === 'reverse') {
    // Curves live on outgoing segments, not the destination keys.
    return done(
      keys.map((_, index) => {
        const n = keys.length - 1 - index;
        return {
          ...keys[n],
          time: tidy(end - keys[n].time),
          curve: keys[n > 0 ? n - 1 : keys.length - 1].curve,
        };
      }),
      active,
    );
  }
  const scale = /^(widen|narrow|deepen|shallow|expand|shrink) (?:by )?(\d+(?:\.\d+)?) ?(?:%|percent)$/.exec(
    command,
  );
  if (scale) {
    const ratio = 1 + ((['widen', 'deepen', 'expand'].includes(scale[1]) ? 1 : -1) * Number(scale[2])) / 100;
    if (!(ratio > 0 && ratio <= 5)) throw Error('Use a positive scale up to 500%.');
    const origin = (a: 'x' | 'depth') => {
      const values = keys.map((k) => k[a]);
      return (Math.min(...values) + Math.max(...values)) / 2;
    };
    const x = origin('x'),
      z = origin('depth');
    return update((k) => ({
      ...k,
      x: ['deepen', 'shallow'].includes(scale[1]) ? k.x : axis(x + (k.x - x) * ratio),
      depth: ['widen', 'narrow'].includes(scale[1]) ? k.depth : axis(z + (k.depth - z) * ratio),
    }));
  }
  if (time || command === 'fit cue' || command === 'half speed' || command === 'double speed') {
    const duration = span(
      time
        ? seconds(time[1], time[2], ctx)
        : command === 'fit cue'
          ? cueSpan(ctx)
          : end * (command === 'half speed' ? 2 : 0.5),
    );
    return update((k) => ({ ...k, time: tidy((k.time * duration) / end) }));
  }
  throw new UnknownDirection('Try “Cross stage”, “Mirror”, “Widen 20%” or “Over 8 beats”.');
}

export function directPath(path: FocusPath, text: string, ctx: PathContext): FocusPath {
  check(ctx);
  validateFocusPath(path);
  if (text.length > 1600) throw Error('Keep the path request within 1,600 characters.');
  const lines = text
    .trim()
    .replace(/ (over \d+(?:\.\d+)? ?(?:beats?|b|seconds?|s))$/i, ', $1')
    .split(/\s*(?:[\r\n;,]+|\band then\b|\bthen\b|\band\b)\s*/i)
    .filter(Boolean);
  if (!lines.length || lines.length > 24) throw Error('Use 1–24 path directions within 1,600 characters.');
  return lines.reduce((draft, line) => applyLine(draft, line, ctx), structuredClone(path));
}

// Send only the geometry needed to interpret the request. Include the endpoints,
// selected mark and named marks even for a densely recorded path.
function pathContext(path: FocusPath, text: string, ctx: PathContext) {
  const { venue: v, selected } = ctx;
  const count = path.keys.length;
  const sample = new Set([0, count - 1]);
  if (selected !== undefined) {
    if (!Number.isInteger(selected) || !path.keys[selected]) throw Error('Choose an existing mark.');
    sample.add(selected);
  }
  for (const match of text.matchAll(
    /\b(?:key(?:frame)?|mark) #?(\d+)\b(?![.]\d|\s*(?:m|metres?|meters?|s|beats?)\b)/gi,
  )) {
    const n = Number(match[1]) - 1;
    if (!path.keys[n]) throw Error('Choose a key between 1 and ' + count + '.');
    sample.add(n);
  }
  if (sample.size > 16) throw Error('Describe fewer keys in this request.');
  for (let k = 0; k < 9; k++) sample.add(Math.round((k * (count - 1)) / 8));
  const marks = Array.from(sample)
    .sort((a, b) => a - b)
    .map((n) => {
      const key = path.keys[n];
      return [
        n + 1,
        key.time,
        tidy(key.x * v.width),
        tidy((1 - key.y) * v.height),
        tidy(key.depth * v.depth),
        key.curve,
      ];
    });
  return (
    'Focus path v1\n' +
    JSON.stringify({
      bpm: ctx.bpm,
      duration: cueSpan(ctx),
      size: [v.width, v.height, v.depth],
      count,
      selected: selected === undefined ? null : selected + 1,
      marks,
    })
  );
}

export async function askPath(
  path: FocusPath,
  text: string,
  ctx: PathContext,
  signal: AbortSignal = new AbortController().signal,
  beforeGeneration?: () => void,
): Promise<{ path: FocusPath; commands: string; author: 'operator' | 'assistant' }> {
  signal.throwIfAborted();
  const brief = text.trim();
  // Keep explicit commands exact and report invalid measurements locally.
  try {
    return { path: directPath(path, brief, ctx), commands: brief, author: 'operator' };
  } catch (e) {
    if (!(e instanceof UnknownDirection)) throw e;
  }
  beforeGeneration?.();
  const baseline = structuredClone(path),
    settings = structuredClone(ctx);
  const answer = await localRequest(
    'direct',
    { task: 'plan', brief, context: pathContext(baseline, brief, settings) },
    signal,
  );
  signal.throwIfAborted();
  if (
    !Array.isArray(answer?.commands) ||
    !answer.commands.length ||
    answer.commands.length > 8 ||
    answer.commands.some(
      (line: unknown) =>
        typeof line !== 'string' || !line.trim() || line.length > 120 || /[\r\n,;]/.test(line),
    )
  )
    throw Error('The model did not return valid path directions. Try a shorter request.');
  const commands = answer.commands.join('\n');
  return { path: directPath(baseline, commands, settings), commands, author: 'assistant' };
}
