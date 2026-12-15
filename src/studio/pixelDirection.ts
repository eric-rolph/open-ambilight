import { arcContext } from './arcPlan';
import type { ArcStyle } from './arcDesign';
import type { ArcEvidence } from './arcMusic';
import { localRequest } from './directorRequest';
import type { Show } from './model';
import { scoredPixels } from './pixelCommands';
import { pixelKind, pixelLabels, pixelLooks, pixelOn, pixelRanges, validatePixelLook, type PixelLook, type PixelTarget } from './pixelLook';

export type PixelField = Exclude<keyof PixelLook, 'target'>;
export const pixelFields = (Object.keys(pixelLabels) as (keyof PixelLook)[])
  .filter((k): k is PixelField => k !== 'target');

type NumericField = keyof typeof pixelRanges;
// Only literal assignments, never relative language or a number intended for one
// section of a longer phrase. The panel shows each match before the request.
export function exactPixels(brief: string, count: number, allow: PixelField[]) {
  const result: Partial<Record<NumericField,number>> = {};
  const text = brief.toLowerCase().replaceAll('−','-');
  if (!count || (count > 1 && !/\b(every cue|all (selected )?cues)\b/.test(text)) ||
    /\b(no|not|never|avoid|except|unless|only if|instead of|don['’]t|from|between|then|until)\b/.test(text)) return result;
  for (const key of Object.keys(pixelRanges) as NumericField[]) {
    if (!allow.includes(key) || text.match(new RegExp(`\\b${key}\\b`,'g'))?.length !== 1) continue;
    const number = '([+-]?\\d{1,3})' + (key === 'response' || key === 'level' ? '%?' : '');
    const value = text.match(new RegExp(
      `(?:\\b${key}(?:\\s*=\\s*|\\s+(?:to\\s+|at\\s+)?exactly\\s+)${number}|\\bexactly\\s+${number}\\s+(?:music\\s+)?${key})` +
      '(?=$|[.,;!](?!\\d)|\\s+(?:and|with|on|for|across|in)\\b(?!\\s+[+\\-\\d]))'
    ));
    if (!value) continue;
    const n = Number(value[1] ?? value[2]);
    const [lo,hi] = pixelRanges[key];
    if (n >= lo && n <= hi) result[key] = n;
  }
  return result;
}

export function initialPixels(s: Show, index: number, target: PixelTarget) {
  const cue = s.cues[index];
  return { ...(pixelOn(cue,target) ?? pixelOn(cue,pixelKind(target)) ??
    scoredPixels(cue, target, s.cues[index + 1])), target };
}

export async function directPixels(s: Show, meters: ArcEvidence[], ids: number[], target: PixelTarget,
  style: ArcStyle, brief: string, allow: PixelField[], signal: AbortSignal, progress: (text: string) => void,
  keepExact = true) {
  const selected = ids.filter(i => !s.cues[i].arc?.locked);
  if (!selected.length) throw Error('Choose an unlocked cue.');
  if (!allow.length) throw Error('Allow AI to change at least one pixel setting.');
  if (!brief.trim() || brief.length > 1600) throw Error('Describe the pixel design in up to 1,600 characters.');
  const edits = new Map<number, PixelLook>();
  const exact = keepExact ? exactPixels(brief,ids.length,allow) : {};
  for (let offset = 0; offset < selected.length; offset += 16) {
    signal.throwIfAborted();
    const batch = selected.slice(offset, offset + 16);
    progress(`Designing pixels · ${offset / 16 + 1} of ${Math.ceil(selected.length / 16)}`);
    const current = Object.fromEntries(batch.map(i => {
      const { target: _, ...controls } = initialPixels(s, i, target);
      return ['c' + (i + 1), controls];
    }));
    // The other tracks are read-only design context. No rig labels or
    // addresses are needed, and only the chosen surface can be returned.
    const supporting = Object.fromEntries(batch.map(i => ['c' + (i+1),
      pixelLooks(s.cues[i]).filter(p => p.target !== target).map(p =>
        [p.target,p.pattern,p.palette,p.level,p.speed,p.detail,p.response])]));
    const reply = await localRequest('direct', {
      task: 'pixels', surface: target, style, brief, allow, current, supporting,
      bpm: s.bpm, duration: s.duration, cues: arcContext(s, meters, batch), targets: batch.map(i => i + 1),
    }, signal);
    signal.throwIfAborted();
    if (!Array.isArray(reply?.looks) || reply.looks.length !== batch.length)
      throw Error('The model omitted pixel cues. Try a smaller passage.');
    for (const item of reply.looks) {
      const { n, ...fields } = item;
      if (!Number.isInteger(n) || !batch.includes(n - 1) || edits.has(n - 1) || 'target' in fields)
        throw Error('The model changed the selection. Choose a smaller passage.');
      const candidate = { ...fields, target };
      validatePixelLook(candidate);
      const before = initialPixels(s, n - 1, target);
      for (const key of pixelFields)
        if (!allow.includes(key) && candidate[key] !== before[key]) throw Error('The model changed protected pixel controls.');
      // Only overlay after validating the entire model row and its protected fields.
      edits.set(n - 1, { ...candidate, ...exact });
    }
  }
  return edits;
}
