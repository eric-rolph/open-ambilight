import { SYNTH_STUDY } from './nightfall';
import { session, usesCloud } from './modelConnection';
import { measureDemo } from './arcDemo';
import { arcStyles, type ArcStyle } from './arcDesign';
import { arcPalettes } from './arcLook';
import { scanArc } from './arcMusic';
import { aiArc, arcOf, composeArc, equalArc } from './arcPlan';
import { validateSet, type SetItem, type SetList } from './setlist';
import type { buildSetPlan, SetMoment } from './setlistPlan';
import { decodeScoreAudio } from './setlistScore';
import { attached } from './audioIdentity';
import { recordEdits } from './programFields';
import { guardProgram } from './programming';

export type ArcBatchOptions = {
  mode: 'browser' | 'ai';
  style: ArcStyle;
  brief?: string;
  /** Zero-based song positions. Defaults to the entire set in performance order. */
  songs?: readonly number[];
};

const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's');

// Isolate the large PCM buffer here so its lifetime ends before the model
// request and before the next song is decoded. The set keeps only the score.
async function measureSong(
  item: SetItem,
  file: File | undefined,
  signal: AbortSignal,
  stage: (text: string) => void,
) {
  const progress = (fraction: number) => stage('Measuring music · ' + Math.round(fraction * 100) + '%');
  const { show } = item;
  // Mirror the set transport. The synth starts on the downbeat. Local files
  // use the set's own pickup, which can differ from a saved show grid.
  if (item.audio === 'demo') {
    stage('Measuring ' + SYNTH_STUDY);
    return measureDemo({ ...show, beatOffset: 0 }, show.bpm, signal, progress);
  }
  if (!file) throw Error('Relink the original recording.');
  const audio = await decodeScoreAudio(file, signal, stage);
  if (Math.abs(audio.duration - show.duration) > 0.1)
    throw Error(
      'Audio length differs from the cue list. Relink the original recording or generate a new score.',
    );
  return scanArc(audio, { ...show, beatOffset: item.offset }, signal, progress);
}

/** Score only the Song arc on each existing cue. No estimate fallback, deck
 * activation or partial application if a later song fails or is cancelled. */
export async function buildArcBatch(
  base: SetList,
  options: ArcBatchOptions,
  signal: AbortSignal,
  progress?: (text: string) => void,
): Promise<ReturnType<typeof buildSetPlan>> {
  signal.throwIfAborted();
  const { mode, style } = options;
  if ((mode !== 'browser' && mode !== 'ai') || !Object.hasOwn(arcStyles, style))
    throw Error('Choose a Song arc scoring mode and style.');
  const brief = options.brief?.trim() ?? '';
  if (mode === 'ai' && (!brief || brief.length > 1600))
    throw Error('Describe the AI direction in 1–1,600 characters.');
  const list = structuredClone(validateSet(base));
  const songs = [...new Set(options.songs ?? list.items.map((_, i) => i))].sort((a, b) => a - b);
  if (!songs.length || songs.some((i) => !Number.isInteger(i) || !list.items[i]))
    throw Error('Choose one or more songs in the set list.');

  const steps: string[] = [],
    moments: SetMoment[] = [];
  const queue: { item: SetItem; label: string; ids: number[]; file?: File; step: number }[] = [];
  // Catch a missing link before spending time analyzing any earlier tracks.
  for (const i of songs) {
    const item = list.items[i],
      label = `Song ${i + 1} · ${item.name}`;
    const ids = item.show.cues.flatMap((c, j) => (c.arc?.locked ? [] : [j]));
    if (item.skip) steps.push(label + ' · Skipped in the set');
    else if (!ids.length) steps.push(label + ' · Skipped, all cues locked');
    else if (item.audio === 'clock') steps.push(label + ' · Skipped, silent show clock');
    else {
      const file = item.audio === 'file' ? attached(item) : undefined;
      if (item.audio === 'file' && !file) throw Error(label + ' · Relink the missing recording.');
      queue.push({ item, label, ids, file, step: steps.length });
      steps.push('');
    }
  }
  if (!queue.length)
    throw Error('Choose an enabled song with unlocked cues and a linked recording or ' + SYNTH_STUDY + '.');

  for (const [index, { item, label, ids, file, step }] of queue.entries()) {
    const stage = (text: string) => {
      signal.throwIfAborted();
      progress?.(`${index + 1}/${queue.length} · ${label} · ${text}`);
      signal.throwIfAborted();
    };
    try {
      const source = item.show;
      const meters = await measureSong(item, file, signal, stage);
      signal.throwIfAborted();
      if (meters.length !== source.cues.length) throw Error('Song analysis incomplete.');
      let direction = arcStyles[style];
      const engine = session() ? (usesCloud() ? 'Connected AI' : 'Local AI') : 'Local AI';
      if (mode === 'ai') {
        const result = await aiArc(source, meters, ids, style, brief, signal, (page, pages) =>
          stage(`${engine} · ${page}/${pages}`),
        );
        item.show = result.show;
        direction = result.title + ' · ' + result.story;
      } else {
        stage('Composing ' + direction);
        item.show = composeArc(source, meters, ids, style);
      }
      signal.throwIfAborted();
      recordEdits(source, item.show, mode === 'ai' ? 'assistant' : 'director');
      guardProgram(source, item.show);
      const changed = ids.filter((j) => !equalArc(source.cues[j].arc, item.show.cues[j].arc));
      for (const cue of changed) moments.push({ song: item.id, cue });
      const locked = source.cues.length - ids.length;
      const pinned = changed.reduce((n, j) => n + source.cues[j].layers.filter((l) => l.keepColor).length, 0);
      const colors = new Set(changed.map((j) => arcPalettes[arcOf(item.show.cues[j]).palette]));
      steps[step] = [
        label,
        item.audio === 'demo' ? SYNTH_STUDY : 'Local recording',
        mode === 'ai' ? engine : 'Browser score',
        count(changed.length, 'cue') + ' changed',
        locked && count(locked, 'locked cue') + ' skipped',
        pinned && count(pinned, 'layer color') + ' kept',
        colors.size && 'Palettes ' + [...colors].join(', '),
        direction,
      ]
        .filter(Boolean)
        .join(' · ');
    } catch (error) {
      signal.throwIfAborted();
      throw Error(label + ' · ' + (error instanceof Error ? error.message : 'Could not score this song.'));
    }
  }
  if (!moments.length) throw Error('This score leaves the selected songs unchanged.');
  return { list: validateSet(list), steps, moments };
}
