/** Offline timing phrases. Match every clause and emit only canonical desk commands. */
import { presets } from './timingPlan';
import { eases, lanes, type Lane, type Wave } from './transition';
import type { StageGroupRole } from '../types';

type Target = Lane | StageGroupRole;
const names: Record<Target, string[]> = {
  up: [
    'up',
    'brighten',
    'intensity up',
    'fade up',
    'bring up intensity',
    'bring up the intensity',
    'bring intensity up',
  ],
  down: ['down', 'dim', 'intensity down', 'fade down', 'bring down intensity', 'bring down the intensity'],
  position: ['position', 'move', 'motion', 'pan tilt'],
  beam: ['beam', 'zoom gobo'],
  color: ['color', 'colour'],
  wings: ['wings', 'side towers'],
  truss: ['truss', 'overhead'],
  center: ['center', 'center stage'],
  floor: ['floor', 'footlights'],
  rim: ['rim', 'backline'],
  ambient: ['ambient'],
};
const directions: Record<Wave, string[]> = {
  together: ['together'],
  left: ['left', 'left to right'],
  right: ['right', 'right to left'],
  center: ['center', 'center out', 'center outward', 'center to edges'],
  edges: ['edges', 'edges in', 'edges inward', 'edges to center'],
  forward: ['forward', 'patch order', 'fixture order'],
  reverse: ['reverse', 'reverse patch order', 'reverse order'],
};
const numbers = new Map(
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen'
    .split(' ')
    .map((word, i) => [word, i]),
);
numbers.set('half', 0.5);
numbers.set('quarter', 0.25);

function lookup<K extends string>(table: Record<K, string[]>, word: string) {
  const value = word.replace(/^the /, '');
  return (Object.keys(table) as K[]).find((k) => table[k].includes(value));
}

function amount(text: string, max: number, what: string) {
  const n = numbers.get(text) ?? (/^(?:\d+|\d*\.\d{1,4})$/.test(text) ? Number(text) : NaN);
  if (!(n >= 0 && n <= max))
    throw Error('Use ' + what + ' from 0 to ' + max + ' with up to four decimal places.');
  return n;
}

export function draftTiming(text: string): string {
  if (text.length > 1600 || !text.trim()) throw Error('Describe a timing change in 1–1,600 characters.');
  const input = text
    .trim()
    .toLowerCase()
    .replace(/[.!?]$/, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\bcentre\b/g, 'center')
    .replace(/\bpan and tilt\b/g, 'pan tilt')
    .replace(/\bzoom and gobo\b/g, 'zoom gobo')
    .replace(/\bfirst,? (?:and )?then\b/g, 'first then')
    .replace(/, (?=(?:smooth|linear|hold|(?:ease )?in|(?:ease )?out)(?:$|[,;\n]))/g, ' ')
    .replace(/\b(\w+)-(?=beats?\b|seconds?\b)/g, '$1 ')
    .replace(/(\d) *(?:%|percent\b)/g, '$1%');
  const commands = new Map<string, string>();
  function add(key: string, value: string) {
    if (commands.has(key)) throw Error('Set ' + key + ' only once per draft.');
    commands.set(key, key + ' ' + value);
  }
  function fade(value: string, unit: string) {
    const beats = unit.startsWith('beat');
    // At the editor's maximum tempo, 480 beats lasts two minutes.
    // editTiming checks the actual show tempo before preview.
    add('fade', amount(value, beats ? 480 : 120, 'a fade length') + (beats ? ' beats' : ' seconds'));
  }
  function window(words: string, start: number, end: number, ease?: string) {
    const target = lookup(names, words);
    if (!target)
      throw Error(
        'Name an attribute or fixture group. Try position, color, beam, intensity up, intensity down or side towers.',
      );
    if (start > end) throw Error('Set the start at or before the end of the timing window.');
    const span = start + ' ' + end;
    if (lanes.some((l) => l === target)) {
      if (ease && !eases.some((e) => e === ease)) throw Error('Choose linear, smooth, in, out or hold.');
      add('lane ' + target, span + ' ' + (ease ?? 'smooth'));
    } else {
      if (ease)
        throw Error('Set easing on an attribute. Fixture groups take start and end percentages only.');
      add('group ' + target, span);
    }
  }
  const pct = (value: string) => amount(value.replace(/%$/, ''), 100, 'a percentage');
  function parse(clause: string) {
    let part = clause.trim().replace(/^(?:please )?(?:(?:set|use|apply) )?/, '');
    const time =
      /^(?:the )?(?:fade|crossfade|transition)(?: to| for| over| of)? (\S+?) *(beats?|seconds?|secs?|s)$/.exec(
        part,
      );
    if (time) return fade(time[1], time[2]);
    const design =
      /^(?:(design|compose|create|make) )?(?:an? |the )?(?:(gentle|soft|slow|dramatic|punchy|cinematic|fast) )?(?:(\S+) (beats?|seconds?|secs?|s) )?(transition|fade|crossfade)(?: for (?:the )?(intro|groove|build|suspense|drop|breakdown|finale|outro))?$/.exec(
        part,
      );
    if (design) {
      const [, verb, style, value, unit, kind, scene] = design;
      // A plain fade duration must leave the existing lane and group timings intact.
      if ((verb && kind === 'transition') || style || scene) {
        const soft = /^(?:gentle|soft|slow)$/.test(style);
        const strong = /^(?:dramatic|punchy|fast)$/.test(style);
        const byScene: Record<string, string> = {
          intro: 'bloom',
          groove: 'sweep',
          build: 'split',
          suspense: 'settle',
          drop: 'snap',
          breakdown: 'drift',
          finale: 'chase',
          outro: 'settle',
        };
        add('preset', soft ? 'drift' : strong ? 'snap' : (byScene[scene] ?? (style ? 'bloom' : 'score')));
        if (!value) fade(soft ? '8' : strong ? '1' : '4', 'beats');
      } else if (!value) throw Error('Specify a fade length, for example "Fade over four beats".');
      if (value) fade(value, unit);
      return;
    }
    const duration = / (?:over|in|for) (\S+) (beats?|seconds?|secs?|s)$/.exec(part);
    if (duration) {
      fade(duration[1], duration[2]);
      part = part.slice(0, duration.index);
    }
    const preset = /^(?:the )?(?:preset )?([a-z]+)(?: preset)?$/.exec(part);
    if (preset && (preset[1] === 'score' || Object.hasOwn(presets, preset[1])))
      return add('preset', preset[1]);

    const sweep =
      /^(?:sweep|wave|stagger)(?: from| in)? (.+?)(?: (?:with |by |at )?(\S+)(?: stagger)?)?$/.exec(part);
    if (sweep) {
      // Prefer a whole direction ("center out") over an amount at the end.
      const whole = lookup(directions, part.replace(/^\w+ (?:(?:from|in) )?/, ''));
      const order = whole ?? lookup(directions, sweep[1]);
      if (order) {
        const stagger =
          !whole && sweep[2]
            ? amount(sweep[2].replace(/%$/, ''), 90, 'stagger')
            : order === 'together'
              ? 0
              : 40;
        if (order === 'together' && stagger) throw Error('Choose a wave direction to stagger fixtures.');
        return add('wave', order + ' ' + stagger);
      }
    }
    const sequence = /^(.+?) first then (.+)$/.exec(part);
    if (sequence) {
      window(sequence[1], 0, 50);
      return window(sequence[2], 50, 100);
    }
    const easing = / (?:ease )?(smooth|linear|in|out|hold)$/.exec(part);
    const ease = easing?.[1];
    if (easing) part = part.slice(0, easing.index);
    const range = /^(.+?) from (\S+) to (\S+)$/.exec(part);
    if (range) return window(range[1], pct(range[2]), pct(range[3]), ease);
    const segment = /^(?:bring )?(.+?)(?: in)? (?:over|during|in) (?:the )?(first|last) (half|quarter)$/.exec(
      part,
    );
    if (segment) {
      const length = segment[3] === 'half' ? 50 : 25;
      const start = segment[2] === 'first' ? 0 : 100 - length;
      return window(segment[1], start, start + length, ease);
    }
    const point = /^(?:(delay) (.+?) until|(start|snap) (.+?) at|(finish) (.+?) by) (\S+)$/.exec(part);
    if (point) {
      const target = point[2] || point[4] || point[6],
        at = pct(point[7]);
      if (point[3] === 'snap') {
        if (ease && ease !== 'hold') throw Error('Snap is an instant change. Omit the easing.');
        return window(target, at, at, lanes.some((l) => l === lookup(names, target)) ? 'hold' : undefined);
      }
      return point[5] ? window(target, 0, at, ease) : window(target, at, 100, ease);
    }
    throw Error(
      'Unrecognized timing phrase “' +
        clause.trim().slice(0, 50) +
        '”. Try “Delay color until 60%” or “Fade over two beats”.',
    );
  }
  for (const clause of input.split(/[,;]+ *(?:and |then )?|\r?\n| and |(?<!\bfirst) then /)) parse(clause);
  // A preset resets existing timing. Apply it before any requested overrides.
  const preset = commands.get('preset');
  commands.delete('preset');
  return [preset, ...commands.values()].filter(Boolean).join('\n');
}
