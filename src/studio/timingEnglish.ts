/** Offline timing phrases. Match every clause and emit only canonical desk commands. */
import { presets } from './timingPlan';
import { roles } from './model';
import { detailLanes, eases, lanes, type Lane, type Wave } from './transition';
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

/** Fixture-specific phrases must include a patch selector. A malformed one
 * must not fall through to a change for the whole cue. */
function fixturePhrase(
  part: string,
  selection: string | undefined,
  add: (key: string, value: string) => void,
) {
  const scoped =
    /(?:^| )(?:(?:on|for|across) )?(?:fixtures? #?(\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)|(?:the )?selected fixtures?)(?: |$)/.exec(
      part,
    );
  if (!scoped) return false;
  const target = scoped[1] ?? selection?.replace(/\s/g, '');
  if (!target || !/^(?:[1-9]\d*(?:-[1-9]\d*)?)(?:,[1-9]\d*(?:-[1-9]\d*)?)*$/.test(target))
    throw Error('Select fixtures first or name the patch numbers.');
  const words = part
    .replace(scoped[0], ' ')
    .trim()
    .replace(/^set /, '')
    .replace(/(\d) *(?:seconds?|secs?|s)\b/g, '$1s')
    .replace(/(\d) *(?:beats?|b)\b/g, '$1b')
    .replace(/^score (.+?)(?: timing)?$/, '$1 score')
    .replace(/^(?:clear|reset) (.+?)(?: timing)?$/, '$1 clear');
  const easing = / (?:ease )?(smooth|linear|in|out|hold)$/.exec(words);
  const body = easing ? words.slice(0, easing.index) : words;
  const fan = /^(?:fan (.+?) |(.+?) fan )(?:from )?(.+?) (?:by |with )?(\S+)$/.exec(
    body.replace(/\bleft-to-right\b/g, 'left to right').replace(/\bright-to-left\b/g, 'right to left'),
  );
  if (fan) {
    const attribute = fan[1] || fan[2];
    const lane = lookup(names, attribute) ?? attribute;
    const order = lookup(directions, fan[3]);
    const spread = amount(fan[4].replace(/%$/, ''), 100, 'a fan spread');
    if (!detailLanes.some((k) => k === lane) || !order || (order === 'together' && spread))
      throw Error('Try “Fan pan left to right across selected fixtures by 45%”.');
    add('fixture ' + target + ' ' + lane, 'fan ' + order + ' ' + spread + (easing ? ' ' + easing[1] : ''));
    return true;
  }
  const span = /^(.+?) (?:from )?(\S+) (?:to )?(\S+)$/.exec(body);
  const point = /^(snap|delay|start|finish) (.+?) (?:at|until|by) (\S+)$/.exec(body);
  const clear = /^(.+?) (clear|score)$/.exec(body);
  const name = (clear?.[1] ?? point?.[2] ?? span?.[1] ?? '').replace(/^the /, '');
  const lane = lookup(names, name) ?? name;
  if (!detailLanes.some((k) => k === lane) && !(clear?.[2] === 'clear' && lane === 'all'))
    throw Error('Name a fixture attribute. Try “On fixtures 1-4, pan from 0 to 50%”.');
  const key = 'fixture ' + target + ' ' + lane;
  if (clear) {
    if (easing) throw Error('Omit easing when clearing or scoring timing.');
    add(key, clear[2]);
    return true;
  }
  let a = span?.[2] ?? '',
    b = span?.[3] ?? '';
  const snap = point?.[1] === 'snap';
  if (point) {
    a = point[1] === 'finish' ? '0' : point[3];
    b = point[1] === 'finish' || snap ? point[3] : '100%';
    if (snap && easing && easing[1] !== 'hold') throw Error('Snap is an instant change. Omit the easing.');
  }
  const unit = (token: string) => token.match(/[sb%]$/)?.[0];
  const u = unit(a) ?? unit(b) ?? '%';
  if ((unit(b) ?? u) !== u || (unit(a) && !unit(b) && u !== '%'))
    throw Error('Use matching units for each fixture timing window.');
  const endpoint = (token: string) =>
    amount(token.replace(/[sb%]$/, ''), u === 's' ? 120 : u === 'b' ? 480 : 100, 'a timing endpoint');
  const start = endpoint(a),
    end = endpoint(b);
  if (start > end) throw Error('Set the start at or before the end of the timing window.');
  const suffix = u === '%' ? '' : u;
  add(key, [start + suffix, end + suffix, snap ? 'hold' : (easing?.[1] ?? 'smooth')].join(' '));
  return true;
}

/** Parse whole part requests before comma/and splitting. Both a patch
 * selection and a lane list can contain commas. Labels retain their case. */
function partPhrase(line: string, selection?: string): [string, string] | undefined {
  const raw = line
    .trim()
    .replace(/[.!?]$/, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/^please /i, '');
  let words = raw.toLowerCase().replace(/^(?:set|use|create|add) /, '');
  if (/^(?:part score|(?:score|design|compose) (?:the )?(?:cue )?parts)$/.test(words))
    return ['part', 'score'];
  if (/^(?:(?:clear|remove) (?:all )?(?:cue )?parts|part all clear)$/.test(words))
    return ['part all', 'clear'];
  const clear = /^(?:clear|remove) (?:cue )?part ([1-9]\d?)$/.exec(words);
  if (clear) return ['part ' + clear[1], 'clear'];
  const rename = /^(?:rename (?:cue )?part ([1-9]\d?)(?: to)?|part ([1-9]\d?) rename) (.+)$/i.exec(raw);
  if (rename) return ['part ' + (rename[1] ?? rename[2]), 'rename ' + rename[3]];
  const mood = /^make (?:cue )?part ([1-9]\d?) (.+)$/.exec(words);
  if (mood) {
    const directions = new Map([
      ['slower', '150'],
      ['faster', '75'],
      ['twice as fast', '50'],
      ['half as long', '50'],
      ['twice as long', '200'],
      ['gentler', '150 smooth'],
      ['softer', '125 smooth'],
      ['snappier', '50 out'],
      ['punchier', '60 out'],
      ['more dramatic', '125 in'],
    ]);
    const change = directions.get(mood[2]);
    if (!change) throw Error('Try “Make part 1 slower” or “Make part 1 twice as fast”.');
    return ['part ' + mood[1], 'stretch ' + change];
  }
  const stretch = /^part ([1-9]\d?) stretch (\S+?)(?:%| percent)?( (?:smooth|linear|in|out|hold))?$/.exec(
    words,
  );
  if (stretch) {
    const value = amount(stretch[2], 1000, 'a duration percentage');
    if (!value) throw Error('Stretch by a positive percentage.');
    return ['part ' + stretch[1], 'stretch ' + value + (stretch[3] ?? '')];
  }
  const prefix = /^(retime )?(?:cue )?part ([1-9]\d?)[,:]? (.+)$/.exec(words);
  if (!prefix) return;
  const key = 'part ' + prefix[2];
  words = prefix[3];
  if (words === 'clear' && !prefix[1]) return [key, 'clear'];
  const label = / (?:named?|called) (.+)$/i.exec(raw);
  if (label) words = words.slice(0, -label[0].length);
  words = words
    .replace(/(\w)(?: |-)?(?:seconds?|secs?)\b/g, '$1s')
    .replace(/(\w)(?: |-)?beats?\b/g, '$1b')
    .replace(/(\d), +(?=\d)/g, '$1,');
  const curve = / (?:ease )?(smooth|linear|in|out|hold)$/.exec(words);
  if (curve) words = words.slice(0, curve.index);
  const invalid = () => Error('Try “Part 1 pan on selected fixtures after 1 second over 4 seconds”.');
  const time = (token: string) => {
    const u = /[sb]$/.exec(token)?.[0] ?? '';
    return amount(token.replace(/[sb]$/, ''), u === 'b' ? 480 : 120, 'a part time') + u;
  };
  const retime = prefix[1] || words.startsWith('time ');
  if (retime && label) throw invalid();
  let scope = 'time';
  if (!retime) {
    const prose = /^(.+?) (?:on|for) (.+?) ((?:after|delay|over|for) .+)$/.exec(words);
    const literal = /^(\S+) (\S+) (.+)$/.exec(words);
    if (!prose && !literal) throw invalid();
    const target = (prose?.[2] ?? literal![1]).replace(/^the /, '');
    const field = (prose?.[1] ?? literal![2]).replace(/\bpan and tilt\b/g, 'position');
    const patch = /^selected fixtures?$/.test(target)
      ? selection?.replace(/\s/g, '')
      : /^all(?: fixtures)?$/.test(target)
        ? 'all'
        : (lookup(names, target) ?? target.replace(/^fixtures? #?/, ''));
    if (
      !patch ||
      !(
        patch === 'all' ||
        roles.some((r) => r === patch) ||
        /^[1-9]\d*(?:-[1-9]\d*)?(?:,[1-9]\d*(?:-[1-9]\d*)?)*$/.test(patch)
      )
    )
      throw Error('Select fixtures, name a group or give a list of patch numbers.');
    const fields = field.split(/, *| and /).map((k) => lookup(names, k) ?? k);
    if (fields.some((k) => !detailLanes.some((d) => d === k))) throw invalid();
    scope = patch + ' ' + fields.join(',');
    words = (prose ?? literal)![3];
  } else words = words.replace(/^time /, '');
  const times = /^(?:after |delay )?(\S+) (?:(?:over|for|fade|duration) )?(\S+)$/.exec(
    words.replace(/^(over|for) /, '0s $1 '),
  );
  if (!times?.[1]) throw invalid();
  return [
    key,
    scope +
      ' ' +
      time(times[1]) +
      ' ' +
      time(times[2]) +
      (curve ? ' ' + curve[1] : retime ? '' : ' smooth') +
      (label ? ' name ' + label[1] : ''),
  ];
}

export function draftTiming(text: string, selection?: string): string {
  if (text.length > 1600 || !text.trim()) throw Error('Describe a timing change in 1–1,600 characters.');
  const ordinary = (line: string) =>
    line
      .trim()
      .toLowerCase()
      .replace(/[.!?]$/, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\bcentre\b/g, 'center')
      .replace(/\bpan and tilt\b/g, 'pan tilt')
      .replace(/\bzoom and gobo\b/g, 'zoom gobo')
      .replace(/\bfirst,? (?:and )?then\b/g, 'first then')
      .replace(/(\d), +(?=\d)/g, '$1,')
      .replace(/\b((?:on|for) (?:fixtures? #?[\d,-]+|(?:the )?selected fixtures?)), /g, '$1 ')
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
    if (fixturePhrase(part, selection, add)) return;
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
  const lines = text
    .trim()
    .split(
      /[\n;]+ *(?:and |then )?|(?:, | and )(?=(?:please )?(?:(?:set|add|create|retime|clear) )?(?:cue )?part \d)/i,
    );
  for (const line of lines) {
    if (/\bparts?\b/i.test(line)) {
      const part = partPhrase(line, selection);
      if (!part) throw Error('Name a part number from 1 to 99 or try “Score cue parts”.');
      add(...part);
      continue;
    }
    for (const clause of ordinary(line).split(/(?:,(?!\d))+ *(?:and |then )?| and |(?<!\bfirst) then /))
      parse(clause);
  }
  // A preset resets existing timing. Apply it before any requested overrides.
  const preset = commands.get('preset');
  commands.delete('preset');
  return [preset, ...commands.values()].filter(Boolean).join('\n');
}
