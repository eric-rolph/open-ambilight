import { maxJson } from './bundleData';
import { buildPatch } from './patch';
import { maxSetBytes, validateSet, type SetItem, type SetList } from './setlist';
import { setCompatibility } from './setRig';
import { loadTransfer, transferFormat, type Transfer } from './tourData';
import { applyTour } from './tourShow';

export interface SetTourReview {
  list: SetList;
  destination: string;
  selection: Transfer['selection'];
  aim: Transfer['aim'];
  enabled: number;
  skipped: number;
  assigned: number;
  fixtures: number;
  matched: number;
  sources: number;
  cues: number;
  playbacks: number;
  lostFocus: number;
  emptyLayers: number;
  warnings: string[];
}

/** A local, all-or-nothing draft. The file is a portable mapping, never a
 * source for song metadata or programming. Skipped spares keep their own rig. */
export async function reviewSetTour(
  list: SetList,
  file: Blob,
  signal: AbortSignal,
  progress?: (song: number, total: number) => void,
): Promise<SetTourReview> {
  signal.throwIfAborted();
  if (file.size > maxJson) throw Error('Choose a saved rig map up to 32 MiB.');
  const text = await file.text();
  signal.throwIfAborted();
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('Cannot read the rig map. Choose Tour-map.json from Rig transfer.');
  }
  if (data?.format !== transferFormat) throw Error('Choose a saved Tour-map.json from Rig transfer.');
  validateSet(list);
  const enabled = list.items.filter((x) => !x.skip).length;
  if (!enabled) throw Error('Enable at least one song before loading a rig map.');
  const items: SetItem[] = [];
  const warnings = new Map<string, number[]>();
  const bytes = new TextEncoder();
  let remaining = maxSetBytes,
    last = performance.now();
  let summary:
    | Pick<
        SetTourReview,
        'destination' | 'selection' | 'aim' | 'assigned' | 'fixtures' | 'matched' | 'sources'
      >
    | undefined;
  let assignments = '',
    checked = 0,
    cues = 0,
    playbacks = 0,
    lostFocus = 0,
    emptyLayers = 0;
  for (const [index, song] of list.items.entries()) {
    signal.throwIfAborted();
    let item: SetItem;
    if (song.skip) item = structuredClone(song);
    else {
      progress?.(++checked, enabled);
      signal.throwIfAborted();
      try {
        const { destination, rules, selection, aim } = loadTransfer(song.show, data);
        if (!summary) {
          const patch = buildPatch(destination.fixtures);
          if (!patch.valid)
            throw Error('Fix the destination patch first. ' + (patch.errors[0] ?? 'Check addresses.'));
        }
        const result = applyTour(song.show, destination, rules, aim, selection);
        // Source IDs can differ between songs made from the same template.
        // Require actual assignments by source position to agree as well.
        const route = JSON.stringify(result.links.map((link) => link.targets));
        if (!summary) {
          const count = destination.fixtures.length;
          summary = {
            destination: destination.name,
            selection,
            aim,
            fixtures: count,
            assigned: count - result.unassigned.length,
            matched: result.links.filter((link) => link.targets.length).length,
            sources: result.links.length,
          };
          assignments = route;
          if (!summary.assigned && selection === 'fixtures')
            throw Error('No fixtures matched. Check your saved map.');
        } else if (route !== assignments)
          throw Error('Fixture assignments differ. Pin the source fixtures in Rig transfer.');
        const { show, ...metadata } = song;
        item = { ...structuredClone(metadata), show: result.show };
        cues += show.cues.length;
        playbacks += show.executors?.length ?? 0;
        lostFocus += result.lostFocus;
        emptyLayers += result.emptyLayers;
        for (const warning of result.warnings) {
          if (!warnings.has(warning)) warnings.set(warning, []);
          warnings.get(warning)!.push(index + 1);
        }
      } catch (e) {
        throw Error(
          'Song ' +
            (index + 1) +
            ' · ' +
            song.name +
            ' · ' +
            (e instanceof Error ? e.message : 'Check this rig.'),
        );
      }
    }
    // Bound drafts as they grow, before cloning the next song's destination.
    remaining -= bytes.encode(JSON.stringify(item)).byteLength;
    if (remaining < 0) throw Error('The mapped set exceeds 64 MiB. Split it into smaller sets.');
    items.push(item);
    if (performance.now() - last > 20) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      last = performance.now();
    }
  }
  signal.throwIfAborted();
  const draft = validateSet({ ...list, items });
  const issue = setCompatibility(draft);
  if (issue) throw Error(issue + ' Review the enabled songs before applying a shared patch.');
  return {
    list: draft,
    ...summary!,
    enabled,
    skipped: items.length - enabled,
    cues,
    playbacks,
    lostFocus,
    emptyLayers,
    warnings: Array.from(warnings, ([message, indices]) => {
      const scope =
        indices.length === enabled
          ? 'All enabled songs'
          : (indices.length === 1 ? 'Song ' : 'Songs ') + indices.join(', ');
      return scope + ' · ' + message;
    }),
  };
}
