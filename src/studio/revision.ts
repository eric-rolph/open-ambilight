import {
  clamp,
  type Cue,
  type Layer,
  type Colors,
  effects,
  moves,
  blends,
  signals,
  patterns,
  groups,
} from './model';
import { harmony, hue, schemes, type Rule } from './harmony';
import { editedColor } from './arcColor';

export type Revision = Partial<
  Pick<
    Layer,
    | 'colors'
    | 'movement'
    | 'effect'
    | 'signal'
    | 'blend'
    | 'level'
    | 'speed'
    | 'travel'
    | 'phase'
    | 'spread'
    | 'amount'
    | 'zoom'
    | 'iris'
    | 'frost'
    | 'gobo'
  >
> & {
  fade?: number;
  speedFactor?: number;
  levelFactor?: number;
};
const numbers = {
  level: [0, 1],
  speed: [0, 4],
  travel: [0, 1],
  phase: [0, 1],
  spread: [0, 1],
  amount: [0, 1],
  zoom: [2, 60],
  iris: [0, 1],
  frost: [0, 1],
  fade: [0, 120],
  speedFactor: [0, 4],
  levelFactor: [0, 4],
};
const lists = { movement: moves, effect: effects, signal: signals, blend: blends, gobo: patterns };
export function validateRevision(candidate: unknown): Revision {
  if (
    !candidate ||
    typeof candidate !== 'object' ||
    Array.isArray(candidate) ||
    !Object.keys(candidate).length
  )
    throw Error('No changes found. Try a palette, pattern or movement.');
  const edit: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(candidate)) {
    if (key === 'colors') {
      if (
        !Array.isArray(value) ||
        value.length !== 3 ||
        !value.every((v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v))
      )
        throw Error('Use three six-digit colors.');
      edit.colors = [...value];
      continue;
    }
    if (Object.hasOwn(lists, key)) {
      if (typeof value !== 'string' || !Object.hasOwn(lists[key as keyof typeof lists], value))
        throw Error('Unknown ' + key + '.');
    } else if (Object.hasOwn(numbers, key)) {
      const [low, high] = numbers[key as keyof typeof numbers];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high)
        throw Error('Set ' + key + ' between ' + low + ' and ' + high + '.');
    } else throw Error('Only creative controls are editable here.');
    edit[key] = value;
  }
  if (
    (edit.level !== undefined && edit.levelFactor !== undefined) ||
    (edit.speed !== undefined && edit.speedFactor !== undefined)
  )
    throw Error('Choose an absolute value or a relative adjustment for each control.');
  return edit as Revision;
}
export function changeLayer(layer: Layer, change: Revision): Layer {
  const { levelFactor, speedFactor, fade, ...overrides } = validateRevision(change);
  const result = { ...layer, ...overrides };
  const keys = layer.choreography?.keys;
  // An absolute beam edit replaces that single lane, including when the
  // requested value equals its existing base. Preserve the other keyframes.
  if (
    layer.choreography &&
    keys &&
    keys.some(
      (k) =>
        (overrides.iris !== undefined && k.iris !== undefined) ||
        (overrides.frost !== undefined && k.frost !== undefined),
    )
  ) {
    result.choreography = {
      ...layer.choreography,
      keys: keys.map((key) => {
        const next = { ...key };
        if (overrides.iris !== undefined) delete next.iris;
        if (overrides.frost !== undefined) delete next.frost;
        return next;
      }),
    };
  }
  if (levelFactor !== undefined) result.level = clamp(layer.level * levelFactor);
  if (speedFactor !== undefined) result.speed = clamp(layer.speed * speedFactor, 0, 4);
  return result;
}

export const inks: Record<string, string> = {
  red: '#ff2027',
  crimson: '#ee0535',
  scarlet: '#ff2812',
  orange: '#ff6314',
  amber: '#ff970f',
  gold: '#ffbc32',
  yellow: '#ffdf0e',
  lime: '#aeff17',
  green: '#13e35a',
  emerald: '#00d088',
  teal: '#02d2bc',
  turquoise: '#16f4d2',
  cyan: '#05edff',
  ice: '#a5eeff',
  blue: '#2660ff',
  navy: '#133098',
  indigo: '#5831ff',
  violet: '#9034ff',
  purple: '#9f38fa',
  pink: '#ff49a8',
  magenta: '#ff00b7',
  rose: '#ff5080',
  peach: '#ffab81',
  white: '#fff6eb',
  black: '#000000',
};
const clean = (input: string) =>
  input
    .toLowerCase()
    .replace(/[^a-z0-9#.%]+/g, ' ')
    .trim();
function choose<T extends Record<string, string>>(s: string, list: T) {
  let best = 0;
  let match: keyof T | undefined;
  for (const [id, v] of Object.entries(list)) {
    for (const word of [clean(v.replace('House · ', '')), clean(id)]) {
      if (word.length > best && (' ' + s + ' ').includes(' ' + word + ' ')) {
        match = id;
        best = word.length;
      }
    }
  }
  return match;
}
// The browser understands an explicit vocabulary. Unrecognized phrases never
// call a remote service and the resulting property list always goes to review.
export function parseRevision(text: string, layer: Layer): Revision {
  const raw = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\biris diameter\b/g, 'iris')
    .replace(/\b(?:fully )?open (?:the )?iris\b(?= (?:at |to |of )?[-+\d.])/g, 'iris')
    .replace(/\b(?:fully )?open (?:the )?iris\b/g, 'iris 100%')
    .replace(/\bclear (?:the )?(?:frost|diffusion)\b(?! (?:at |to |of )?[-+\d.])/g, 'frost 0%')
    .replace(/(\d)\s+%/g, '$1%');
  if (/\b(?:not|except|without|don't|avoid|never|unless|exclude)\b/.test(raw))
    throw Error('Choose the scope below, then describe the changes in positive terms.');
  if (
    /\b(?:intensity|level|travel|spread|amount|phase|speed|fade|zoom|iris|frost|diffusion)\s*(?:(?:to|at|of)\s*)?-\s*\d/.test(
      raw,
    )
  )
    throw Error('Enter positive values for lighting controls.');
  const s = clean(raw.replace(/\.(?=\s|$)/g, ' '));
  const edit: Revision = {};
  const colors = s
    .split(' ')
    .map((w) => (Object.hasOwn(inks, w) ? inks[w] : /^#[a-f0-9]{6}$/.test(w) ? w : ''))
    .filter(Boolean);
  if (colors.length > 3) throw Error('Use up to three colors for one palette.');
  const scheme = choose(s, schemes) as Rule | undefined;
  if (scheme) edit.colors = harmony(hue(colors[0] ?? layer.colors[0]), scheme);
  else if (colors.length) edit.colors = [colors[0], colors[1] ?? colors[0], colors[2] ?? colors[0]];
  const path = choose(s, moves);
  const effect = choose(s, effects);
  if (path && !(path === 'wave' && s.includes('impact wave'))) edit.movement = path;
  if (
    effect &&
    !(path === 'fan' && s.includes('opening fan')) &&
    !(effect === 'sweep' && path === 'rake') &&
    !(path === 'wavefront' && effect === 'wash')
  )
    edit.effect = effect;
  if (s.includes('opening fan')) {
    edit.movement = 'canopy';
    if (edit.effect === 'fan') delete edit.effect;
  }
  if (/\b(hold still|stationary|freeze|stop moving|no motion)\b/.test(s)) edit.movement = 'hold';
  if (/\b(rainbow|spectrum ribbon)\b/.test(s)) edit.effect = 'rainbow';
  if (/\bchase\b/.test(s) && !edit.effect) edit.effect = 'pixels';
  if (/\b(pulse|pulsing)\b/.test(s)) edit.effect = 'pulse';
  if (/\bsolid\b/.test(s)) edit.effect = 'solid';
  // "Iris" is also the legacy rings gobo. Keep direct aperture edits independent.
  const patternWords = s.replace(/\biris(?: to| of| at)? (?=[\d.])/g, '');
  const texture = choose(patternWords, patterns);
  if (texture && !(texture === 'bars' && !s.includes('gobo') && !s.includes('linear bars')))
    edit.gobo = texture;
  const blend = choose(s, blends);
  if (blend && (s.includes('blend') || blend === 'multiply' || blend === 'screen')) edit.blend = blend;
  if (/\b(kick|snare|treble|bass|mids|hi hat|volume|audio off)\b/.test(s)) {
    const sig = choose(s, signals);
    if (sig) edit.signal = sig;
  }
  for (const [word, key] of [
    ['level|intensity|brightness', 'level'],
    ['spread', 'spread'],
    ['amount|reactivity', 'amount'],
    ['phase', 'phase'],
    ['travel', 'travel'],
    ['zoom|lens|beam angle', 'zoom'],
    ['iris', 'iris'],
    ['frost|diffusion', 'frost'],
    ['fade|crossfade', 'fade'],
    ['speed', 'speed'],
  ] as const) {
    const re = new RegExp('(?:^| )(?:' + word + ')(?: to| of| at)? (\\d*\\.?\\d+)(%| percent)?');
    // Keep punctuation as a boundary between numerical controls.
    const m = re.exec(
      raw
        .replace(/[,;]|\.(?=\s|$)/g, ' | ')
        .replace(/\b(half|double) (speed|brightness)\b/g, '')
        .replace(/\s+/g, ' '),
    );
    if (m) {
      const value = Number(m[1]);
      const percentage = m[2] || ((key === 'iris' || key === 'frost') && value > 1);
      edit[key] = value / (percentage ? 100 : 1);
    }
  }
  const angle = raw.match(/(\d+(?:\.\d+)?)\s*(?:°|degrees?)/);
  if (angle) edit.zoom = Number(angle[1]);
  const duration = raw.match(/(\d+(?:\.\d+)?)\s*(?:s|seconds?)\s+fade/);
  if (duration) edit.fade = Number(duration[1]);
  for (const [a, b, k] of [
    ['faster', 'slower', 'speedFactor'],
    ['brighter', 'dimmer|darker', 'levelFactor'],
  ] as const) {
    const m = new RegExp('(?:(\\d+)%? )?(' + a + '|' + b + ')(?: by (\\d+)%?)?').exec(s);
    if (m) edit[k] = 1 + ((m[2] === a ? 1 : -1) * Number(m[1] ?? m[3] ?? 25)) / 100;
  }
  if (s.includes('half speed')) edit.speedFactor = 0.5;
  if (s.includes('double speed')) edit.speedFactor = 2;
  if (s.includes('half brightness')) edit.levelFactor = 0.5;
  if (s.includes('narrow beams')) edit.zoom = 4;
  if (s.includes('wide beams')) edit.zoom = 28;
  return validateRevision(edit);
}

export type Scope = {
  cues: 'current' | 'forward' | 'all' | 'repeat' | `section-${number}`;
  layers: 'current' | 'all' | 'lead' | 'name' | keyof typeof groups;
};
export function section(c: Cue) {
  // Imported notes are free text. Only use the director's leading section tag.
  const line = c.notes.split('\n')[0];
  return line.includes(' · ') ? line.split(' · ')[0].slice(0, 90) : c.name;
}
export function targets(cues: Cue[], idx: number, layer: number, scope: Scope) {
  const base = cues[idx],
    selected = base.layers[layer];
  const result: { cueIndex: number; layerIndex: number }[] = [];
  cues.forEach((cue, i) => {
    if (
      (scope.cues.startsWith('section-') && section(cue) !== section(cues[Number(scope.cues.slice(8))])) ||
      (scope.cues === 'current' && i !== idx) ||
      (scope.cues === 'repeat' && section(cue) !== section(base)) ||
      (scope.cues === 'forward' && i < idx)
    )
      return;
    const lead = Math.max(
      0,
      cue.layers.findIndex((l) => /^(Lead|Gather) ·/.test(l.name)),
    );
    cue.layers.forEach((l, j) => {
      if (
        scope.layers === 'current'
          ? i === idx && j === layer
          : scope.layers === 'all'
            ? true
            : scope.layers === 'lead'
              ? j === lead
              : scope.layers === 'name'
                ? l.name === selected.name
                : l.target === scope.layers && !l.mask
      )
        result.push({ cueIndex: i, layerIndex: j });
    });
  });
  return result;
}

export function reviseCues(cues: Cue[], selection: ReturnType<typeof targets>, edit: Revision): Cue[] {
  const patch = validateRevision(edit);
  if (!selection.length) throw Error('No layers match this selection.');
  const next = cues.slice();
  for (const { cueIndex: i, layerIndex: j } of selection) {
    const old = cues[i];
    if (next[i] === old) next[i] = { ...old, layers: [...old.layers], fade: patch.fade ?? old.fade };
    next[i].layers[j] = changeLayer(old.layers[j], patch);
    if (patch.colors || patch.effect === 'rainbow') editedColor(next[i], next[i].layers[j]);
  }
  return next;
}
