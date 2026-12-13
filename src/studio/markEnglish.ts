import { roles } from './model';
import { markLanes } from './marks';

const numbers = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
const aliases = new Map([
  ['overhead', 'truss'],
  ['backline', 'rim'],
  ['side towers', 'wings'],
  ['footlights', 'floor'],
]);
const group = [...roles, ...aliases.keys(), 'all', 'selected'].join('|');
const patch = String.raw`\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*`;
const fixture = String.raw`(?:moving )?(?:heads?|lights?|fixtures?|spots?)`;
const subject = new RegExp(
  String.raw`^(?:(?:the )?(${group})(?: ${fixture})?|(?:${fixture} #?)?(${patch})|${fixture})(?: |$)`,
);
const suffix = /^(?:auto|clear|early|late|from|mode|time|duration|delay|settle|lanes|stretch)(?: |$)/;
const request = new RegExp(
  String.raw`^(?:please )?(?:(?:make|set|clear|remove|reset|start|begin|end|finish|have) )?(?:the )?(?:(?:${group}) )?(?:marks?|mib|prepare|pre-?position|move)\b`,
  'i',
);
const error =
  'Describe one move in black. Try “Prepare while dark”, “Move over 2 seconds” or “Make the mark slower”.';

function parse(text: string, fallback: string, fixed: boolean) {
  if (/[\r\n;]/.test(text)) throw Error(error);
  let words = text
    .trim()
    .toLowerCase()
    .replace(/[.!?]$/, '')
    .replace(/\s+/g, ' ')
    .replace(/(\d)\s*,\s*(?=\d)/g, '$1,')
    .replace(/,? please$/, '')
    .replace(/^(?:please )?(?:(?:make|set|have|start|begin|end|finish) )?(?:the )?/, '')
    .replace(/\bmib\b/g, 'mark')
    .replace('move-in-black', 'move')
    .replace(/(?:^| )(?:in black|while dark|in the dark|in darkness)(?= |$)/, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  const clear = /^(?:remove|clear|reset)\b/.test(words);
  if (clear) words = words.replace(/^(?:remove|clear|reset) (?:the )?/, '');
  const verb =
    /^(?:automatically )?(prepare|preposition|pre-position|marks?|move|preset|position|retime)(?: (?:on|for))?(?: |$)/.exec(
      words,
    );
  if (verb) words = words.slice(verb[0].length);
  const target = subject.exec(words);
  let scope = fallback;
  if (target) {
    const name = target[1] ?? target[2];
    if (name && name !== 'selected') scope = aliases.get(name) ?? name;
    if (fixed && scope !== fallback) throw Error('The requested fixtures differ from the selected heads.');
    words = words.slice(target[0].length).replace(/^(?:marks?|move)(?: |$)/, '');
  }
  const command = (s: string) => scope + ' ' + s;
  if (clear) {
    if (words === '' || words === 'clear') return command('clear');
    throw Error(error);
  }
  const changes: Record<string, string> = {
    slower: 'stretch 125',
    gentler: 'stretch 125',
    'more slowly': 'stretch 125',
    faster: 'stretch 75',
    quicker: 'stretch 75',
    snappier: 'stretch 75',
    'twice as fast': 'stretch 50',
    'twice as slow': 'stretch 200',
    earlier: 'earlier',
    sooner: 'earlier',
    'as soon as possible': 'earlier',
    'as early as possible': 'earlier',
    'as late as possible': 'mode late',
    later: 'mode late',
  };
  words = words.replace(
    /^(?:(?:it|them|these) )?(?:(?:start|begin|end|finish|arrive) )?(?:(?:a little|slightly|a bit) )?/,
    '',
  );
  if (Object.hasOwn(changes, words)) return command(changes[words]);
  if (!words && verb) return command('auto');
  words = words
    .replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g, (n) =>
      String(numbers.indexOf(n)),
    )
    .replace(/(\d)\s*(?:seconds?|secs?|s)\b/g, '$1')
    .replace('from cue ', 'from ');
  if (suffix.test(words) && !/\b(?:after|over|with)\b/.test(words)) return command(words);
  const move =
    /^(?:(early|late|from (?:cue )?\d+) )?(?:after ([\d.]+) )?over ([\d.]+)(?: with ([\d.]+) (?:to settle|settle))?(?: (?:for |on |using )?([a-z, ]+))?$/.exec(
      words,
    );
  if (!move) throw Error(error);
  const lanes = move[5]?.replace(/, *| and /g, ',') ?? 'all';
  if (lanes !== 'all' && lanes.split(',').some((a) => !markLanes.some((k) => k === a))) throw Error(error);
  if (
    (verb?.[1] === 'retime' || verb?.[1]?.startsWith('mark')) &&
    !move[1] &&
    !move[2] &&
    !move[4] &&
    !move[5]
  )
    return command('duration ' + move[3]);
  return command(
    [move[1]?.replace('cue ', '') ?? 'early', move[2] ?? '0', move[3], move[4] ?? '0.25', lanes].join(' '),
  );
}

// The mark editor fixes the destination and fixture selection. Its user may
// replace an editable command, but English must never widen that selection.
export function draftMark(text: string, scope = 'all') {
  return parse(text, scope, true);
}

// Translate plain-language instructions for both offline editors. Leave every
// unrelated command, including cue notes with quoted examples, untouched.
export function markLine(line: string, selected?: number) {
  const start = /^(?:please )?(?:(?:on|for) )?cues? #?("[^"]+"|[^"\s,]+),? (.+)$/i.exec(line);
  let body = start?.[2] ?? line;
  if (start && /^mark\s/i.test(body)) return line;
  if (!request.test(body) || !/\b(?:marks?|mib|in[- ]black|while dark|in the dark|in darkness)\b/i.test(body))
    return line;
  const addressed = /\s+(?:for|on) cues? #?("[^"]+"|[a-z0-9-]+)(?=[ .!?]|$)/i.exec(body);
  if (addressed && start) throw Error('Choose one destination for the move in black.');
  if (addressed) body = body.replace(addressed[0], '');
  const target = start?.[1] ?? addressed?.[1] ?? 'current';
  const focus = /\bselected\b/i.test(body);
  if (focus && !selected) throw Error('Specify patch numbers or select a head for the move in black.');
  return 'cue ' + target + ' mark ' + parse(body, focus ? String(selected) : 'all', false);
}
