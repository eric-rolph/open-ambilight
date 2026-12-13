import { arcPalettes, arcShapes, type ArcLook, type ArcPalette, type ArcShape } from './arcLook';
import { alterArc, sectionOf } from './arcPlan';
import type { Show, Cue } from './model';
const colors: Record<string, ArcPalette> = {
  blue: 'glacier',
  ice: 'glacier',
  violet: 'ultraviolet',
  purple: 'ultraviolet',
  red: 'ember',
  orange: 'ember',
  green: 'jade',
  white: 'moon',
  amber: 'gold',
  teal: 'lagoon',
  pink: 'rose',
  original: 'source',
};
export function arcScope(cues: Cue[], ids: number[], input: string) {
  const x = input.replace(/^(?:the )?/, '').trim();
  if (x === 'selected' || x === 'selection' || x === 'current' || !x) return ids;
  const span = /^(?:cues? )?(\d+)(?:[ -](?:(?:to|through) )?(\d+))?$/.exec(x);
  if (span) {
    const from = +span[1],
      to = +(span[2] ?? span[1]);
    if (from < 1 || from > to || to > cues.length) throw Error('Check the cue range.');
    return ids.filter((i) => i + 1 >= from && i + 1 <= to);
  }
  const section =
    /^(?:(first|last|second|final|all) )?(?:the )?(opening|intro|groove|drop|build|peak|break|breakdown|suspense|finale|outro|cue)s?$/.exec(
      x,
    );
  if (!section && x !== 'all') throw Error('Choose a musical section, cue number, all or selected.');
  const role = section?.[2],
    word = section?.[1];
  const matches = cues.flatMap((c, i) => {
    const tag = sectionOf(c);
    const yes =
      !role ||
      role === 'cue' ||
      role === tag ||
      (role === 'opening' && tag === 'intro') ||
      (role === 'break' && tag === 'breakdown') ||
      ((role === 'peak' || role === 'drop') && (tag === 'drop' || tag === 'finale'));
    return yes ? [i] : [];
  });
  const runs: number[][] = [];
  for (const i of matches) {
    if (role === 'cue' || i !== (runs.at(-1)?.at(-1) ?? -2) + 1) runs.push([]);
    runs.at(-1)!.push(i);
  }
  const ordinal =
    word === 'first'
      ? 0
      : word === 'second'
        ? 1
        : word === 'last' || word === 'final'
          ? runs.length - 1
          : undefined;
  const resolved = ordinal === undefined ? matches : (runs[ordinal] ?? []);
  return ids.filter((i) => resolved.includes(i));
}
function instruction(s: Show, ids: number[], line: string) {
  const text = line
    .toLowerCase()
    .trim()
    .replace(/[.!?]$/, '')
    .replace(/^(?:please )?(?:make|give|set|use|keep) /, '')
    .replace(/\s+/g, ' ');
  // Resolve a known selector first so "first drop" cannot become an implicit whole-song edit.
  const address =
    /^(?:(?:the )?(?:(?:first|second|last|final|all) )?(?:the )?(?:opening|intro|groove|drop|build|peak|break|breakdown|suspense|finale|outro)s?|(?:the )?(?:first|second|last|final) cue|(?:cues? )?\d+(?:(?:-| (?:to|through) )\d+)?|(?:the )?(?:all|selected|current|selection)(?: cues?)?)\b/.exec(
      text,
    )?.[0] ?? '';
  const target = arcScope(
    s.cues,
    ids,
    address.replace(/^(?:the )?(all|selected|current|selection) cues?$/, '$1'),
  );
  if (!target.length) throw Error('That request has no matching cues in the chosen scope.');
  const words = text
    .slice(address.length)
    .trim()
    .replace(/\b(and|with|at|to|in|a|an|the|light|colour|color|palette|shape|of|on|for)\b/g, (x) =>
      x === 'light' ? 'level' : ' ',
    )
    .replace(/,/g, ' ')
    .trim()
    .split(/\s+/);
  const patch: Partial<ArcLook> = {};
  if (!words[0]) throw Error('Add a palette, shape or percentage.');
  function put(k: keyof ArcLook, v: unknown) {
    if (k in patch) throw Error('Specify ' + k + ' only once per line.');
    Object.assign(patch, { [k]: v });
  }
  const number = (w: string) => {
    if (!/^\d{1,3}%?$/.test(w) || parseInt(w) > 100) throw Error('Choose a percentage from 0 to 100.');
    return parseInt(w);
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (['level', 'motion', 'width'].includes(w)) put(w as keyof ArcLook, number(words[++i]));
    else if (/^\d/.test(w))
      put(
        ['level', 'motion', 'width'].includes(words[i + 1]) ? (words[++i] as keyof ArcLook) : 'level',
        number(w),
      );
    else if (Object.hasOwn(arcShapes, w)) put('shape', w as ArcShape);
    else if (Object.hasOwn(arcPalettes, w) || Object.hasOwn(colors, w))
      put('palette', colors[w] ?? (w as ArcPalette));
    else throw Error('Unknown direction “' + w + '”. Try “First drop glacier strike level 95”.');
  }
  return alterArc(s, target, patch);
}
export function directArc(s: Show, ids: number[], text: string) {
  const lines = text
    .trim()
    .split(/\n|[.]\s+(?=[a-z])/i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (text.length > 1600 || !lines.length || lines.length > 32)
    throw Error('Enter 1–32 short directions, one per line.');
  return lines.reduce((draft, line, i) => {
    try {
      return instruction(draft, ids, line);
    } catch (e) {
      throw Error('Line ' + (i + 1) + ' · ' + (e instanceof Error ? e.message : 'Check the edit.'));
    }
  }, s);
}
