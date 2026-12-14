import { hexToRgb, lerpColor } from '../engine/math';
import { localRequest } from './directorRequest';
import { lyricLimit, lyricShapes, validateLyrics, type LyricAccent, type LyricLine } from './lyrics';
import { roles } from './model';
import { inks } from './revision';
import { maxSteps } from './planSteps';

class UnknownDirection extends Error {}
const targets = ['all', ...roles] as const;
const tint = (word: string) =>
  Object.hasOwn(inks, word) ? inks[word] : /^#[a-f0-9]{6}$/.test(word) ? word : undefined;
const milliseconds = (s: number) => Math.round(s * 1000) / 1000;

function mix(a: string, b: string, t: number) {
  return (
    '#' +
    lerpColor(hexToRgb(a), hexToRgb(b), t)
      .map((v) =>
        Math.round(255 * (v + Number.EPSILON))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

function selection(lines: LyricLine[], ids: number[], bpm: number) {
  if (!Number.isFinite(bpm) || bpm < 40 || bpm > 240) throw Error('Choose a tempo between 40 and 240 BPM.');
  if (
    !ids.length ||
    ids.length > lyricLimit ||
    new Set(ids).size !== ids.length ||
    ids.some((i) => !Number.isInteger(i) || i < 0 || !lines[i])
  )
    throw Error('Select one or more existing lyric lines.');
  return [...ids].sort((a, b) => a - b);
}

const images: [RegExp, string][] = [
  [/\b(fire|burn|hot|blood|danger|rage)\b/, 'scarlet'],
  [/\b(ice|glass|cold|winter|snow|moon)\b/, 'ice'],
  [/\b(water|ocean|sea|rain|river)\b/, 'cyan'],
  [/\b(sun|dawn|day|shine|light)\b/, 'gold'],
  [/\b(dream|night|dark|shadow|midnight)\b/, 'indigo'],
  [/\b(heart|kiss|love|touch)\b/, 'rose'],
  [/\b(we|us|together|everyone)\b/, 'amber'],
];

// Repeated lines retain their hue. A literal color word wins over the mood.
function score(lines: LyricLine[], ids: number[], beat: number) {
  const motifs = new Map<string, number>();
  const fallback = ['blue', 'violet', 'pink', 'amber', 'teal'];
  for (const [rank, i] of ids.entries()) {
    const { text } = lines[i];
    const key =
      text
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu)
        ?.join(' ') || text;
    const repeat = motifs.get(key) ?? 0;
    motifs.set(key, repeat + 1);
    const color =
      key.split(' ').find((w) => Object.hasOwn(inks, w)) ??
      images.find(([test]) => test.test(key))?.[1] ??
      fallback[Array.from(key).reduce((h, c) => (31 * h + c.codePointAt(0)!) % fallback.length, 0)];
    const urgent = /!|\b(no|stop|run|break|now|fight)\b/i.test(text);
    const shape =
      repeat > 1 || /\b(we|together|everyone)\b/.test(key)
        ? 'sweep'
        : repeat || text.includes('?')
          ? 'echo'
          : urgent
            ? 'hit'
            : 'bloom';
    const strength = (urgent ? 0.78 : 0.56) + 0.15 * repeat + (0.12 * rank) / Math.max(1, ids.length - 1);
    const duration = milliseconds(beat * (shape === 'hit' ? 1 : shape === 'sweep' ? 4 : 2));
    lines[i] = {
      ...lines[i],
      accent: {
        color: inks[color],
        shape,
        target: 'all',
        level: Math.min(1, Math.round(100 * strength) / 100),
        duration,
      },
    };
  }
}

function apply(lines: LyricLine[], scope: number[], line: string, beat: number) {
  let text = line
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!?]$/, '')
    .replace(/^(?:please )?(?:set|use|make|give) /, '');
  const selector = /^(?:the )?(?:(first|last)(?: line)?|line (\d+))\b */.exec(text);
  let ids = scope;
  if (selector) {
    const index =
      selector[1] === 'first' ? 0 : selector[1] === 'last' ? scope.length - 1 : Number(selector[2]) - 1;
    if (scope[index] === undefined) throw Error('Choose a line within the selection.');
    ids = [scope[index]];
    text = text.slice(selector[0].length);
  }
  if (text === 'clear') {
    for (const i of ids) {
      const { accent, ...line } = lines[i];
      lines[i] = line;
    }
    return;
  }
  if (text === 'score') return score(lines, ids, beat);
  const patch: Partial<LyricAccent> = {};
  let relative: number | undefined;
  let end: string | undefined;
  const words = text
    .replace(
      /\b(?:from|with|at|for|over|on|the|a|an|color|colour|level|shape|target|duration|accent|and)\b|,/g,
      ' ',
    )
    .trim()
    .split(/\s+/);
  const unique = (field: keyof LyricAccent) => {
    if (field in patch || (field === 'level' && relative !== undefined))
      throw Error('Specify ' + field + ' once per direction.');
  };
  for (let n = 0; n < words.length; n++) {
    const w = words[n],
      color = tint(w);
    if (color) {
      unique('color');
      patch.color = color;
      if (words[n + 1] === 'to') {
        end = tint(words[n + 2] ?? '');
        if (!end || ids.length < 2)
          throw Error('Choose two colors and select at least two lines for a gradient.');
        n += 2;
      }
    } else if (Object.hasOwn(lyricShapes, w)) {
      unique('shape');
      patch.shape = w as LyricAccent['shape'];
    } else if (targets.some((t) => t === w)) {
      unique('target');
      patch.target = w as LyricAccent['target'];
    } else if (w === 'weaker' || w === 'stronger') {
      unique('level');
      relative = w === 'stronger' ? 0.15 : -0.15;
    } else if (/^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(w)) {
      unique('level');
      patch.level = parseFloat(w) / 100;
      if (patch.level > 1) throw Error('Choose an accent level from 0% to 100%.');
    } else if (/^[\d.+-]/.test(w)) {
      unique('duration');
      const duration = /^(\d+(?:\.\d+)?|\.\d+)(beats?|b|seconds?|s)?$/.exec(w);
      const unit = duration?.[2] ?? words[++n];
      if (!duration || !/^(beats?|b|seconds?|s)$/.test(unit))
        throw Error('Use beats or seconds for duration and % for level.');
      const seconds = Number(duration[1]) * (unit.startsWith('b') ? beat : 1);
      if (seconds < 0.1 || seconds > 12) throw Error('Choose an accent lasting 0.1–12 seconds.');
      patch.duration = milliseconds(seconds);
    } else if (w.startsWith('#')) throw Error('Use a six-digit hex color.');
    else throw new UnknownDirection('Try “gold sweep over 2 beats at 80%”, “weaker”, “score” or “clear”.');
  }
  for (const [rank, i] of ids.entries()) {
    const current = lines[i].accent ?? {
      color: inks.gold,
      level: 0.8,
      shape: 'hit',
      target: 'all',
      duration: milliseconds(beat * 2),
    };
    const accent = { ...current, ...patch };
    if (relative !== undefined)
      accent.level = Math.max(0, Math.min(1, milliseconds(current.level + relative)));
    if (end) accent.color = mix(patch.color!, end, rank / (ids.length - 1));
    lines[i] = { ...lines[i], accent };
  }
}

export function directLyrics(lines: LyricLine[], ids: number[], brief: string, bpm: number): LyricLine[] {
  const scope = selection(lines, ids, bpm);
  const steps = brief
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    !steps.length ||
    steps.length > maxSteps ||
    brief.length > 1600 ||
    /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f\u2028\u2029]/.test(brief)
  )
    throw Error('Use 1–24 directions within 1,600 characters.');
  const draft = lines.slice();
  for (const line of steps) apply(draft, scope, line, 60 / bpm);
  return draft;
}

export async function askLyrics(
  lines: LyricLine[],
  ids: number[],
  brief: string,
  bpm: number,
  signal: AbortSignal,
): Promise<{ lines: LyricLine[]; commands: string }> {
  signal.throwIfAborted();
  const scope = selection(lines, ids, bpm);
  // Exact edits stay in the browser. Never ask a model to repair an invalid value.
  try {
    return { lines: directLyrics(lines, scope, brief, bpm), commands: brief.trim() };
  } catch (e) {
    if (!(e instanceof UnknownDirection)) throw e;
  }
  if (scope.length > 12)
    throw Error('For a model request, select up to 12 lines. Use “score” for a longer passage.');
  const snapshot = structuredClone(lines);
  validateLyrics(
    scope.map((i) => snapshot[i]),
    86400,
  );
  const selected = scope.map((i) => {
    const { text, time, accent } = snapshot[i];
    return { text, time: time ?? null, accent: accent ?? null };
  });
  const context = 'Lyrics v1\n' + JSON.stringify({ bpm, lines: selected });
  if (context.length > 6000) throw Error('Select a shorter passage for the model.');
  const response = await localRequest('direct', { task: 'plan', brief: brief.trim(), context }, signal);
  signal.throwIfAborted();
  const commands: unknown[] = response?.commands;
  const seen = new Set<number>();
  if (
    !Array.isArray(commands) ||
    Object.keys(response).length !== 1 ||
    !commands.length ||
    commands.length > scope.length ||
    commands.some((command) => {
      if (typeof command !== 'string' || command.length > 100 || /[\r\n;,]/.test(command)) return true;
      const match = /^line ([1-9]\d?) /.exec(command);
      if (!match || Number(match[1]) > scope.length || seen.has(+match[1])) return true;
      seen.add(+match[1]);
      return false;
    })
  )
    throw Error('The model must return one edit per affected line within the selection.');
  const text = commands.join('\n');
  return { lines: directLyrics(snapshot, scope, text, bpm), commands: text };
}
