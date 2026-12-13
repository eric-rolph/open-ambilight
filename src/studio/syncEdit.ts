/** Transactional cue alignment. The caller owns the selection and history. */
import { type Cue, type Show } from './model';
import { songGrid, snapBeat, type BeatGrid } from './songTiming';
import { fps, framesPerDay, parseCode, rates, type Rate } from './timecode';

export type SyncOptions = {
  rate: Rate;
  /** Timecode frame corresponding to show second zero. */
  origin: number;
  ripple: boolean;
  linkFx: boolean;
  linkTake: boolean;
  grid?: BeatGrid;
  findAttack?: (time: number) => number;
};

const tags = {
  intro: ['opening', 'intro'],
  groove: ['groove', 'verse'],
  build: ['build', 'rise'],
  suspense: ['suspense', 'suspension'],
  drop: ['drop'],
  breakdown: ['breakdown'],
  finale: ['finale', 'climax'],
  outro: ['outro', 'afterglow'],
};
const scenes = Object.keys(tags) as (keyof typeof tags)[];
const section = (name: string) => scenes.find((s) => tags[s].includes(name));
export function scene(c: Cue) {
  return section(c.notes.split(' · ', 1)[0].trim().toLowerCase()) ?? section(c.name.trim().toLowerCase());
}

function check(options: SyncOptions) {
  const { rate, origin, grid } = options;
  if (!rates.includes(rate) || !Number.isSafeInteger(origin) || origin < 0 || origin >= framesPerDay(rate))
    throw Error('Choose a frame rate and an origin within one timecode day.');
  if ([options.ripple, options.linkFx, options.linkTake].some((v) => typeof v !== 'boolean'))
    throw Error('Check ripple and the FX and take link settings.');
  if (grid && (!Number.isFinite(grid.offset) || !Number.isFinite(grid.step) || grid.step <= 0))
    throw Error('Check the beat grid.');
}

function selection(s: Show, ids: number[]) {
  if (ids.some((i) => !Number.isInteger(i) || i < 0 || i >= s.cues.length))
    throw Error('Choose cues from this show.');
  return [...new Set(ids)].filter((i) => i !== 0).sort((a, b) => a - b);
}

export function syncTargets(s: Show, selected: number[], selector: string): number[] {
  const word = selector.trim().toLowerCase();
  const range = /^([1-9]\d{0,2})(?:-([1-9]\d{0,2}))?$/.exec(word);
  let ids: number[];
  if (range) {
    const first = +range[1],
      last = +(range[2] ?? range[1]);
    if (first === 1) throw Error('Cue 1 stays at zero. Start the range at cue 2.');
    if (first > last || last > s.cues.length) throw Error('Use an ascending cue range within the show.');
    ids = Array.from({ length: last - first + 1 }, (_, i) => first + i - 1);
  } else if (word === 'selected') ids = selection(s, selected);
  else if (word === 'all') ids = s.cues.slice(1).map((_, i) => i + 1);
  else {
    const role = section(word);
    if (!role && word !== 'peaks')
      throw Error('Choose selected, all, a cue number, a range or a musical section.');
    ids = s.cues.flatMap((c, i) => {
      const tag = scene(c);
      return i && (word === 'peaks' ? tag === 'drop' || tag === 'finale' : tag === role) ? [i] : [];
    });
  }
  if (!ids.length) throw Error('No movable cues match this selection. Cue 1 stays at zero.');
  return ids;
}

export function snapTime(seconds: number, unit: 'beat' | 'frame', options: SyncOptions, s: Show) {
  check(options);
  if (!Number.isFinite(seconds)) throw Error('Use a finite timeline position.');
  if (unit === 'frame') return Math.round(seconds * fps(options.rate)) / fps(options.rate);
  if (unit === 'beat') return snapBeat(seconds, options.grid ?? songGrid(s));
  throw Error('Snap to a frame or a beat.');
}

/** Linked edits preserve the call order on each executor. Its nth event
 * remains the nth event even when independent playbacks cross in time. */
export function syncTakeIndices(source: Show, moved: Show): number[] {
  const queues = new Map<string, { indices: number[]; next: number }>();
  source.take?.forEach((e, i) => {
    let lane = queues.get(e.executor);
    if (!lane) queues.set(e.executor, (lane = { indices: [], next: 0 }));
    lane.indices.push(i);
  });
  return (moved.take ?? []).map((e) => {
    const lane = queues.get(e.executor);
    return lane ? (lane.indices[lane.next++] ?? -1) : -1;
  });
}

// Ownership belongs to one immutable edit history, not the saved show.
// A manually moved clip has a new object identity and will reattach from
// its new start. Leaving a track unlinked resets its associations too.
type Anchor = { cue: number; cueTime: number; start: number };
const owners = new WeakMap<Cue[], WeakMap<object, Anchor>>();

/** Resolve every linked start against the original show, even in multi-line
 * edits. A clip may straddle a boundary. Only its start determines ownership. */
function apply(s: Show, targets: Map<number, number>, options: SyncOptions): Show {
  if (!targets.size) throw Error('Select a cue after the first cue.');
  if (options.ripple) {
    const last = Math.max(...targets.keys());
    const delta = targets.get(last)! - s.cues[last].time;
    for (let i = last + 1; i < s.cues.length; i++) targets.set(i, s.cues[i].time + delta);
  }
  const cues = s.cues.slice();
  let changed = false;
  for (let i = 1; i < cues.length; i++) {
    const time = targets.get(i) ?? cues[i].time;
    if (!Number.isFinite(time) || time <= cues[i - 1].time || time >= s.duration)
      throw Error('Cue ' + (i + 1) + ' must start after the previous cue and before the end of the show.');
    if (time !== cues[i].time) {
      cues[i] = { ...cues[i], time };
      changed = true;
    }
  }
  if (!changed) return s;
  const next = { ...s, cues };
  const before = owners.get(s.cues);
  const after = new WeakMap<object, Anchor>();
  function anchor(event: object, time: number): Anchor {
    const retained = before?.get(event);
    if (retained) return retained;
    let lo = 0,
      hi = cues.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (s.cues[mid].time <= time) lo = mid;
      else hi = mid;
    }
    return { cue: lo, cueTime: s.cues[lo].time, start: time };
  }
  function linked(a: Anchor) {
    return a.start + (cues[a.cue].time - a.cueTime);
  }
  if (options.linkFx && s.effects?.length) {
    let moved = false;
    const clips = s.effects.map((fx, i) => {
      const a = anchor(fx, fx.start);
      const start = linked(a);
      if (start < 0 || start >= s.duration || start + fx.duration > s.duration + 1e-7)
        throw Error('Linked FX ' + (i + 1) + ' would extend beyond the show. Shorten the move or unlink FX.');
      const result = start === fx.start ? fx : { ...fx, start };
      if (result !== fx) moved = true;
      after.set(result, a);
      return result;
    });
    if (moved) next.effects = clips;
  }
  if (options.linkTake && s.take?.length) {
    let moved = false;
    // Exclusive groups share one call sequence. Independent sequences can
    // trade places, while equal-time level/GO pairs retain their order.
    const group = new Map(s.executors?.map((x) => [x.id, x.exclusive]));
    const last = new Map<string | number, number>();
    const take = s.take.map((event, i) => {
      const a = anchor(event, event.at);
      const at = linked(a);
      const lane = group.get(event.executor) || event.executor;
      if (at < (last.get(lane) ?? 0) || at > s.duration)
        throw Error(
          'Linked take event ' +
            (i + 1) +
            ' would cross a related action or the end. Shorten the move or unlink the take.',
        );
      last.set(lane, at);
      const result = at === event.at ? event : { ...event, at };
      if (result !== event) moved = true;
      after.set(result, a);
      return result;
    });
    if (moved) next.take = take.sort((a, b) => a.at - b.at);
  }
  owners.set(cues, after);
  return next;
}

export function shiftCues(s: Show, ids: number[], delta: number, options: SyncOptions): Show {
  check(options);
  if (!Number.isFinite(delta)) throw Error('Use a finite time shift.');
  return apply(s, new Map(syncTargets(s, ids, 'selected').map((i) => [i, s.cues[i].time + delta])), options);
}

const magnitude = String.raw`(?:\d{1,7}(?:\.\d{1,9})?|\.\d{1,9})`;
const shift = new RegExp('^shift (\\S+) ([+-]?' + magnitude + ') (frames|seconds|beats|ms)$');
const code = /^move (\S+) (\d\d:\d\d:\d\d[:;]\d\d)$/;
const snap = /^snap (\S+) (beat|frame|marker|attack)$/;
export function nearestMark(s: Show, time: number) {
  const markers = s.timecode?.markers;
  if (!markers?.length) throw Error('Add a marker or choose Mark sections under Clock.');
  return markers.reduce((a, b) => (Math.abs(a.at - time) <= Math.abs(b.at - time) ? a : b));
}
function alignCue(s: Show, i: number, mode: string, options: SyncOptions) {
  const t = s.cues[i].time;
  if (mode === 'marker') return nearestMark(s, t).at;
  if (mode === 'attack') {
    if (!options.findAttack) throw Error('Link a music file to find audio attacks.');
    try {
      return options.findAttack(t);
    } catch (e) {
      throw Error('Cue ' + (i + 1) + ' · ' + (e instanceof Error ? e.message : 'No attack found.'));
    }
  }
  return snapTime(t, mode as 'beat' | 'frame', options, s);
}
export function editSync(s: Show, selected: number[], text: string, options: SyncOptions): Show {
  check(options);
  const lines = text
    .trim()
    .toLowerCase()
    .split(/\r?\n/)
    .map((v) => v.trim().replace(/[ \t]+/g, ' '))
    .filter(Boolean);
  if (text.length > 3000 || !lines.length || lines.length > 24)
    throw Error('Use 1–24 retiming commands, one per line.');
  const targets = new Map<number, number>();
  const { rate, origin } = options;
  for (const [k, line] of lines.entries()) {
    try {
      const delta = shift.exec(line),
        grid = snap.exec(line),
        to = code.exec(line);
      const match = delta ?? grid ?? to;
      if (!match) throw Error('Try shift selected -2 frames, snap drop beat or move 3 01:00:07:12.');
      const ids = syncTargets(s, selected, match[1]);
      let seconds = 0;
      if (delta) {
        const amount = +delta[2],
          unit = delta[3];
        if (unit === 'frames' && !Number.isInteger(amount)) throw Error('Shift by a whole number of frames.');
        seconds =
          unit === 'frames'
            ? amount / fps(rate)
            : unit === 'ms'
              ? amount / 1000
              : unit === 'beats'
                ? amount * (options.grid ?? songGrid(s)).step
                : amount;
      } else if (to) {
        if (ids.length !== 1) throw Error('Move one cue to an absolute timecode.');
        const day = framesPerDay(rate);
        const frame = (parseCode(to[2], rate) - origin + day) % day;
        if ((frame + day) / fps(rate) < s.duration)
          throw Error('Timecode occurs twice in this show. Use a relative shift.');
        seconds = frame / fps(rate);
      }
      for (const i of ids) {
        if (targets.has(i)) throw Error('Target cue ' + (i + 1) + ' only once per draft.');
        targets.set(i, to ? seconds : grid ? alignCue(s, i, grid[2], options) : s.cues[i].time + seconds);
      }
    } catch (e) {
      throw Error('Line ' + (k + 1) + ' · ' + (e instanceof Error ? e.message : 'Check this edit.'));
    }
  }
  return apply(s, targets, options);
}

/** A compact cue-role index keeps even 512 cues within the director's input
 * limit. Do not include show names, operator notes or paths. */
export function syncBrief(s: Show, selected: number[], options: SyncOptions) {
  check(options);
  const { rate, origin, ripple, linkFx, linkTake } = options;
  const roles = s.cues
    .map((c) => {
      const tag = scene(c);
      return tag ? 'igbsdrfo'[scenes.indexOf(tag)] : '-';
    })
    .join('');
  return (
    'Sync v1\n' +
    JSON.stringify({
      bpm: s.bpm,
      duration: s.duration,
      rate,
      origin,
      ripple,
      linkFx,
      linkTake,
      selected: selection(s, selected).map((i) => i + 1),
      roles,
    })
  );
}

const words = new Map(
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen'
    .split(' ')
    .map((word, i) => [word, String(i)]),
);
words.set('half', '0.5');
words.set('quarter', '0.25');

function target(input: string) {
  const value = input
    .replace(/^the /, '')
    .replace(/^cues? /, '')
    .replace(/ cues?$/, '')
    .replace(/ (?:to|through) /, '-');
  if (['selected', 'selection', 'current', 'it'].includes(value)) return 'selected';
  if (value === 'all' || value === 'peaks') return value;
  const range = /^([1-9]\d{0,2})(?:-([1-9]\d{0,2}))?$/.exec(value);
  if (range) {
    const last = +(range[2] ?? range[1]);
    if (+range[1] < 2 || last < +range[1] || last > 512)
      throw Error('Choose cue 2 or higher in ascending order.');
    return value;
  }
  const role =
    section(value) ?? section(value.replace(/s$/, '')) ?? (value === 'climaxes' ? 'finale' : undefined);
  if (role) return role;
  throw Error('Name a musical section, a cue range, all or the selected cues.');
}

const deltaPhrase = new RegExp(
  '^(shift|move|nudge|delay|advance) (.+?) (?:((?:earlier|later)) )?(?:by )?([+-]?' +
    magnitude +
    ') ?(frames?|beats?|seconds?|secs?|s|milliseconds?|ms)(?: (earlier|later))?$',
);
function draftLine(raw: string) {
  const text = raw
    .trim()
    .toLowerCase()
    .replace(/[ \t]+/g, ' ')
    .replace(/[.!?]$/, '')
    .replace(/^please /, '')
    .replace(/\b(?:a|one) (?=(?:half|quarter) )/g, '')
    .replace(/\b(half|quarter) (?:of )?a (beat|second)\b/g, '$1 $2')
    .replace(
      /\b([a-z]+)(?=[ -](?:frames?|beats?|seconds?|milliseconds?|ms)\b)/g,
      (full, name) => words.get(name) ?? full,
    )
    .replace(/(\d)-(?=frames?|beats?|seconds?|milliseconds?)\b/g, '$1 ');
  const dest = /^(?:move|set|place) (.+?) (?:to |at )?(\d\d:\d\d:\d\d[:;]\d\d)$/.exec(text);
  if (dest) {
    const key = target(dest[1]);
    if (['all', 'peaks'].includes(key) || key.includes('-'))
      throw Error('Choose one cue for a timecode move.');
    return 'move ' + key + ' ' + dest[2];
  }
  const grid =
    /^(?:snap|align) (.+?) (?:to )?(?:the )?(?:nearest )?(beats?|frames?|markers?|attacks?|transients?)$/.exec(
      text,
    );
  if (grid) return 'snap ' + target(grid[1]) + ' ' + grid[2].replace(/s$/, '').replace('transient', 'attack');
  const m = deltaPhrase.exec(text);
  if (!m) throw Error('Try “Move cue 2 two frames earlier” or “Snap the drops to beats”.');
  const [, verb, name, before, amount, rawUnit, after] = m;
  const key = target(name);
  const direction = before || after;
  const fixed = verb === 'delay' || verb === 'advance';
  const signed = /^[+-]/.test(amount);
  if ((before && after) || (direction && fixed) || (signed && (direction || fixed)))
    throw Error('Specify a single direction for the shift.');
  if (!fixed && !direction && !signed && !shift.test(text))
    throw Error('Specify earlier or later, or enter a signed shift.');
  const unit = /^(ms|millisecond)/.test(rawUnit)
    ? 'ms'
    : rawUnit.startsWith('s')
      ? 'seconds'
      : rawUnit.startsWith('f')
        ? 'frames'
        : 'beats';
  if (unit === 'frames' && !Number.isInteger(+amount)) throw Error('Frame shifts must use whole numbers.');
  const sign = direction === 'earlier' || verb === 'advance' ? '-' : '';
  return 'shift ' + key + ' ' + sign + amount.replace(/^\+/, '') + ' ' + unit;
}

/** Offline phrases are deterministic. Do not infer direction or amount. */
export function draftSync(text: string): string {
  if (text.length > 1600 || !text.trim()) throw Error('Describe a timing adjustment in 1–1,600 characters.');
  const lines = text.trim().split(/(?:,\s*(?:and )?|\r?\n| and )/i);
  if (lines.length > 24) throw Error('Use at most 24 adjustments.');
  const seen = new Set<string>();
  return lines
    .map((line) => {
      const command = draftLine(line),
        scope = command.split(' ')[1];
      if (seen.has(scope)) throw Error('Target ' + scope + ' only once per draft.');
      seen.add(scope);
      return command;
    })
    .join('\n');
}
