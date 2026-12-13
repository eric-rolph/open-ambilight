import { musicEvent } from './referenceTiming';
import type { Placement } from './referenceScore';
import { localRequest } from './directorRequest';
import { referenceEvidence } from './referenceDirector';
import { sourceColors, type Study } from './referenceScore';
import type { Colors } from './model';
import { harmony, hue, pigment, schemes, type Rule } from './harmony';

// Models choose a bounded palette name. RGB values, the fixture patch, locks
// and all non-color decisions stay under Studio's control.
const palettes = {
  amber: ['#9a3407', '#ff9c20', '#ffe5a0'],
  ice: ['#143b99', '#5ae4ff', '#eefbff'],
  rose: ['#89204b', '#fe5994', '#ffcebc'],
  lagoon: ['#072f62', '#13b6a8', '#aaf6bf'],
  violet: ['#351764', '#9651ff', '#f59bff'],
  ember: ['#640814', '#ff4514', '#ffbb29'],
  sunset: ['#4c087c', '#ff5475', '#ffaf37'],
  cyanAmber: ['#1332be', '#00eaff', '#ffb147'],
  limePink: ['#50078e', '#fb1880', '#cfff30'],
  white: ['#afb9cd', '#ffffff', '#fff0d2'],
  midnight: ['#090c34', '#20318b', '#9868ef'],
  gold: ['#94410a', '#ffbf16', '#fff2b7'],
  crimson: ['#570011', '#e71939', '#ff5661'],
  blue: ['#0f1556', '#1447ff', '#66b9ff'],
  green: ['#063120', '#0aba4a', '#a4ff74'],
  orange: ['#9c2102', '#ff6809', '#ffb755'],
  pink: ['#951472', '#ff1bad', '#ffa5e6'],
  purple: ['#3b0053', '#8c18ce', '#ce77ff'],
  teal: ['#004546', '#00b0a3', '#75fff3'],
} satisfies Record<string, Colors>;
export const colorNames = {
  rainbow: 'Rainbow sweep',
  source: 'Restore source',
  cyanAmber: 'Cyan & amber',
  limePink: 'Lime & pink',
  sunset: 'Sunset',
  midnight: 'Midnight',
  amber: 'Amber',
  ice: 'Ice',
  rose: 'Rose',
  lagoon: 'Lagoon',
  violet: 'Violet',
  ember: 'Ember',
  white: 'White',
  gold: 'Gold',
  crimson: 'Crimson',
  blue: 'Blue',
  green: 'Green',
  orange: 'Orange',
  pink: 'Pink',
  purple: 'Purple',
  teal: 'Teal',
  keep: 'Keep palette',
} satisfies Record<keyof typeof palettes | 'keep' | 'source' | 'rainbow', string>;
export type ColorChoice = keyof typeof colorNames;
export const sequences = {
  drop: 'Gold on the drop',
  rise: 'Midnight to gold',
  tide: 'Ember to ice',
  rainbow: 'Rainbow sweep',
};
export type Recipe = ColorChoice | keyof typeof sequences | `harmony-${Rule}` | 'custom';
export type ColorRow = { index: number; colors: Colors; name: string };

export function selectedLooks(study: Study, from: number, to: number) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from > to || to >= study.frames.length)
    throw Error('Choose a valid range of looks.');
  const indices = study.frames.flatMap((f, i) => (i >= from && i <= to && !f.locked ? [i] : []));
  if (!indices.length) throw Error('Unlock a look in this range to revise it.');
  return indices;
}

export function resolveColors(study: Study, index: number, choice: ColorChoice): ColorRow {
  const frame = study.frames[index];
  let colors: Colors;
  if (choice === 'keep') colors = [...frame.colors];
  else if (choice === 'source') colors = sourceColors(frame.visual);
  else if (choice === 'rainbow') {
    // Phase follows the score, so an intervening lock cannot re-color later looks.
    const angle = (360 * index) / study.frames.length;
    colors = [pigment(angle, 0.98, 0.85), pigment(angle + 60), pigment(angle + 120, 0.78)];
  } else colors = [...palettes[choice]];
  return { index, colors, name: colorNames[choice] };
}

// Quantize exactly as referenceEvidence does, breaking brightness ties with
// lit area and then source order. Locked looks cannot receive an accent.
export function brightest(study: Study, from: number, to: number) {
  const value = (i: number) => {
    const v = study.frames[i].visual;
    return Math.round(v.level * 100) * 101 + Math.round(v.coverage * 100);
  };
  return selectedLooks(study, from, to).reduce((a, b) => (value(a) >= value(b) ? a : b));
}
export function colorSequence(
  study: Study,
  from: number,
  to: number,
  recipe: Recipe,
  custom: Colors,
): ColorRow[] {
  const indices = selectedLooks(study, from, to);
  if (!custom.every((c) => /^#[0-9a-f]{6}$/i.test(c))) throw Error('Check the selected colors.');
  if (recipe === 'drop') {
    const drops = indices.filter((i) => study.frames[i].music?.kind === 'drop');
    if (!drops.length) throw Error('Align an unlocked look to a drop in Music first.');
    return indices.map((index) => {
      const distance = Math.min(...drops.map((i) => Math.abs(i - index)));
      const choice: ColorChoice =
        distance === 0
          ? 'gold'
          : drops.includes(index + 1)
            ? 'midnight'
            : distance === 1
              ? 'sunset'
              : distance === 2
                ? 'violet'
                : 'blue';
      return resolveColors(study, index, choice);
    });
  }
  if (recipe === 'rise' || recipe === 'tide') {
    // The brightest picture is a visual anchor, not evidence of a musical drop.
    const peak = brightest(study, from, to);
    const begin = indices[0],
      end = indices.at(-1)!;
    const steps: ColorChoice[] =
      recipe === 'rise'
        ? ['midnight', 'violet', 'rose', 'sunset', 'gold']
        : ['ember', 'crimson', 'purple', 'blue', 'ice'];
    return indices.map((i) => {
      const distance = i < peak ? (peak - i) / (peak - begin) : i === peak ? 0 : (i - peak) / (end - peak);
      return resolveColors(study, i, steps[Math.floor((1 - distance) * (steps.length - 1))]);
    });
  }
  return indices.map((index) => {
    if (recipe === 'custom') return { index, colors: [...custom] as Colors, name: 'Custom palette' };
    if (recipe.startsWith('harmony-')) {
      const rule = recipe.slice(8) as Rule;
      if (!Object.hasOwn(schemes, rule)) throw Error('Choose a color harmony.');
      return { index, colors: harmony(hue(custom[0]), rule), name: schemes[rule] };
    }
    return resolveColors(study, index, recipe as ColorChoice);
  });
}

export async function directColors(
  study: Study,
  from: number,
  to: number,
  brief: string,
  signal: AbortSignal,
  place: Placement = { start: 0, length: study.length },
): Promise<ColorRow[]> {
  const indices = selectedLooks(study, from, to);
  const selected = indices.map((i) => study.frames[i]);
  const evidence = referenceEvidence(
    brief,
    selected,
    selected.map((f) => f.design),
    study.genre,
    signal,
    indices.map((i) => i + 1),
    indices.map((i) => musicEvent(study, place, i)),
  );
  const frames = evidence.map((f, i) => ({ ...f, palette: [...selected[i].colors] }));
  const result = await localRequest(
    'direct',
    { task: 'reference', mode: 'color', genre: study.genre, brief: brief.trim(), frames },
    signal,
  );
  signal.throwIfAborted();
  const invalid = 'The model returned an invalid palette sequence. No colors were changed.';
  const rows = (result as { colors?: unknown })?.colors;
  if (!Array.isArray(rows) || rows.length !== indices.length || Object.keys(result as object).length !== 1)
    throw Error(invalid);
  return indices.map((index, k) => {
    const row = rows[k];
    if (
      !row ||
      typeof row !== 'object' ||
      Object.keys(row).length !== 2 ||
      row.n !== index + 1 ||
      typeof row.choice !== 'string' ||
      !Object.hasOwn(colorNames, row.choice)
    )
      throw Error(invalid);
    return resolveColors(study, index, row.choice as ColorChoice);
  });
}
