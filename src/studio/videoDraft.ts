import type { Show, VideoCall } from './model';
import {
  callFor,
  deckContext,
  readChoices,
  type Composition,
  type VideoColumn,
  type VideoDeck,
} from './resolume';
import { localRequest } from './directorRequest';
type Plan = {
  show: Show;
  file: Composition;
  deck: VideoDeck;
  palette: VideoColumn[];
  labels: Map<string, string>;
  calls: (VideoCall | undefined)[];
  indices: number[];
};
type Scene = [number, string, number, number, number, number];
const wanted: Record<string, string[]> = {
  intro: ['intro', 'calm', 'dark', 'space', 'water'],
  suspension: ['dark', 'quiet', 'black', 'glitch'],
  suspense: ['dark', 'quiet', 'black', 'glitch'],
  drop: ['drop', 'impact', 'bright', 'motion', 'fire'],
  build: ['build', 'pulse', 'motion', 'glitch'],
  groove: ['motion', 'water', 'pulse', 'abstract'],
  breakdown: ['calm', 'dark', 'quiet', 'space', 'water'],
  finale: ['impact', 'bright', 'fire', 'gold', 'drop'],
  outro: ['outro', 'quiet', 'dark', 'calm', 'black'],
};
const hues: Record<string, number> = {
  red: 0,
  amber: 37,
  gold: 47,
  yellow: 60,
  green: 120,
  cyan: 180,
  blue: 224,
  purple: 277,
  pink: 323,
  warm: 29,
  cool: 208,
  water: 195,
  fire: 22,
};
/** Balance tag matches, motif recurrence and the operator's pace. Model suggestions
 * bias the ranking. Exact suggestions can also be used without this pass. */
export function scoreVideo(
  context: string,
  pace: 'sparse' | 'phrase' | 'fast',
  model?: number[],
  forced: ReadonlyMap<number, number> = new Map(),
) {
  const { cues, columns, bpm } = JSON.parse(context.slice(context.indexOf('\n') + 1)) as {
    cues: Scene[];
    columns: [number, number, string[]][];
    bpm: number;
  };
  const populated = columns.filter((c) => c[1] > 0);
  const options = populated.length ? populated : columns;
  const play: number[] = [];
  const history = new Map<number, number>();
  let last = 0,
    held = 0;
  const bars = pace === 'sparse' ? 8 : pace === 'phrase' ? 4 : 1;
  for (const [i, [n, scene, duration, energy, hue]] of cues.entries()) {
    const prev = cues[i - 1];
    const fresh = !prev || prev[0] !== n - 1;
    const change = fresh || prev[1] !== scene;
    const accent = change && ['drop', 'finale', 'suspense', 'breakdown', 'outro'].includes(scene);
    const gap = (2400 / bpm) * bars;
    // Changes occur on authored cue edges only, never an invented beat.
    const target = forced.get(i);
    if (target !== undefined) {
      const sustain = !change && last === target;
      play.push(sustain ? 0 : target);
      held = sustain ? held + duration : duration;
      history.set(target, i);
      last = target;
      continue;
    }
    if (!fresh && !accent && held < gap * (change ? 0.52 : 1) * (model?.[i] === 0 ? 1.4 : 1)) {
      play.push(0);
      held += duration;
      continue;
    }
    const ranking = options
      .map(([number, clips, tags]) => {
        let score = 0;
        const matches = (wanted[scene] ?? []).filter((x) => tags.includes(x));
        score += Math.min(3, matches.length) * 1.8;
        if (!['drop', 'finale'].includes(scene) && tags.some((x) => ['impact', 'drop', 'flash'].includes(x)))
          score -= 4;
        if (tags.some((t) => ['outro', 'intro'].includes(t)) && !tags.includes(scene)) score -= 2;
        if (tags.includes('pulse') || tags.includes('motion')) score += energy / 100;
        if (tags.includes('quiet')) score += 1 - energy / 100;
        if (hue >= 0)
          score += Math.max(
            0,
            ...tags.filter((x) => x in hues).map((t) => 1.2 * Math.cos(((hues[t] - hue) * Math.PI) / 180)),
          );
        if (last === number && !fresh) score -= 3.5;
        else if (history.has(number)) score -= 1.5 / Math.max(1, i - history.get(number)!);
        if (model?.[i] === number) score += accent ? 4 : 1.9;
        return { number, score };
      })
      .sort((a, b) => b.score - a.score);
    const take = ranking[0].number;
    play.push(last === take && !fresh && !accent ? 0 : take);
    history.set(take, i);
    last = take;
    held = duration;
  }
  return play;
}
/** Recognize simple explicit directions even when a small model loses track
 * of a long list. Reject unavailable or contradictory targets up front. */
export function videoDirections(brief: string, context: string) {
  const { cues, columns } = JSON.parse(context.slice(context.indexOf('\n') + 1)) as {
    cues: Scene[];
    columns: [number, number, string[]][];
  };
  const forced = new Map<number, number>();
  const sections = 'intro|opening|drop|groove|build|suspense|suspension|breakdown|outro|finale|climax';
  const aliases: Record<string, string> = { opening: 'intro', climax: 'finale', suspension: 'suspense' };
  const section = '(cue +[0-9]+|' + sections + ')s?';
  const column = '(?:col(?:umn)? +#?([0-9]+))';
  const connect = ' +(?:on |to |for |at |with |use |take |is |during )?(?:all |the )*';
  const positive = brief
    .toLowerCase()
    .split(/[.!?;\n,]/)
    .filter(
      (s) =>
        !/\b(?:avoid|never|not|except|don['’]t|instead|skip|without|no|first|last|only|after|before|exclude|unless|ignore)\b/.test(
          s,
        ),
    )
    .join('.');
  for (const m of positive.matchAll(
    new RegExp('\\b(?:' + column + connect + section + '|' + section + connect + column + ')\\b', 'g'),
  )) {
    const n = Number(m[1] ?? m[4]),
      label = m[2] ?? m[3];
    if (!columns.some((c) => c[0] === n)) throw Error('Column ' + n + ' is outside the selected bank.');
    for (const [i, [cue, scene]] of cues.entries()) {
      if (label.startsWith('cue ') ? Number(label.slice(4)) === cue : (aliases[label] ?? label) === scene) {
        if (forced.has(i) && forced.get(i) !== n) throw Error('Choose one column for cue ' + cue + '.');
        forced.set(i, n);
      }
    }
  }
  return forced;
}
export async function draftVideo(
  plan: Plan,
  pace: 'sparse' | 'phrase' | 'fast' | 'exact',
  brief?: string,
  signal?: AbortSignal,
) {
  const { show, file, deck, palette, labels, calls, indices } = plan;
  signal ??= new AbortController().signal;
  const context = deckContext(show, file, deck, palette, labels, calls, indices);
  const forced = videoDirections(pace === 'exact' ? '' : (brief ?? ''), context);
  let model: number[] | undefined;
  if (brief !== undefined) {
    if (!brief.trim() || brief.length > 1600)
      throw Error('Describe the visual direction in 1–1,600 characters.');
    const answer = await localRequest('direct', { task: 'plan', brief: brief.trim(), context }, signal);
    signal.throwIfAborted();
    model = readChoices(answer, indices.length, palette);
  }
  const numbers =
    model && pace === 'exact'
      ? model
      : scoreVideo(context, pace === 'exact' ? 'phrase' : pace, model, forced);
  const out = calls.slice();
  for (const [i, n] of numbers.entries()) {
    out[indices[i]] = n
      ? callFor(
          file,
          deck,
          palette.find((c) => c.number === n)!,
          labels,
        )
      : undefined;
  }
  return { out, model, numbers, forced };
}
