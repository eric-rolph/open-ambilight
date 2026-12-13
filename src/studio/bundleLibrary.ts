import { uid, type Cue, type Show } from './model';
import { syncLibrary, samePalette, maxLibrary, type LibraryEntry } from './library';

type Action = 'attach' | 'update' | 'copy';
type FixtureMap = Map<string, string>;

export function remapMask(mask: string[], mapping: FixtureMap): string[] {
  // An explicit empty mask targets no fixtures, even when target is "all".
  return mask.flatMap((id) => (mapping.has(id) ? [mapping.get(id)!] : []));
}

export function remapGroups(library: LibraryEntry[], mapping: FixtureMap): LibraryEntry[] {
  return library.map((entry) =>
    entry.kind !== 'group'
      ? entry
      : {
          ...entry,
          values: { target: 'all', mask: remapMask(entry.values.mask!, mapping) },
        },
  );
}

const key = (e: LibraryEntry) => e.kind + '/' + e.name.trim().toLowerCase();
const summarize = (names: string[]) =>
  names.slice(0, 5).join(', ') + (names.length > 5 ? ' and ' + (names.length - 5) + ' more' : '');
function affected(cues: Cue[], ids: Set<string>) {
  let n = 0;
  for (const cue of cues)
    for (const layer of cue.layers) if (Object.values(layer.links ?? {}).some((id) => ids.has(id))) n++;
  return n;
}

/** Mutates only the import draft. Attaching cue dependencies never updates
 * existing entries, even when the cue stack itself replaces an older stack. */
export function mergeLibrary(
  show: Show,
  entries: LibraryEntry[] | undefined,
  mapping: FixtureMap,
  action: Action,
  warnings: string[],
): Map<string, string> {
  const links = new Map<string, string>();
  if (!entries?.length) return links;
  const incoming = remapGroups(entries, mapping);
  const existing = show.library ?? [];
  const lookup = new Map(existing.map((e) => [e.id, e]));
  const reserved = new Set([...lookup.keys(), ...incoming.map((e) => e.id)]);
  const updates = new Map<string, LibraryEntry>();
  const additions: LibraryEntry[] = [];
  let reused = 0;
  for (const entry of incoming) {
    const prior = lookup.get(entry.id);
    if (
      prior &&
      action !== 'copy' &&
      prior.kind === entry.kind &&
      prior.name === entry.name &&
      samePalette(prior.values, entry)
    ) {
      links.set(entry.id, entry.id);
      reused++;
      continue;
    }
    if (prior && action === 'update' && prior.kind === entry.kind) {
      updates.set(entry.id, entry);
      links.set(entry.id, entry.id);
      continue;
    }
    let id = entry.id;
    // Preserve a free source ID so later cue imports can find the same palette.
    if (prior) {
      do {
        id = uid();
      } while (reserved.has(id));
      reserved.add(id);
    }
    links.set(entry.id, id);
    additions.push({ ...entry, id });
  }
  if (existing.length + additions.length > maxLibrary)
    throw Error(
      'This import needs ' +
        additions.length +
        ' new palettes. Only ' +
        (maxLibrary - existing.length) +
        ' of ' +
        maxLibrary +
        ' spaces are free.',
    );
  // Release old names of entries being updated together so swapping names
  // doesn't force a rename. Reserve original incoming names before suffixing.
  const names = new Set(existing.filter((e) => !updates.has(e.id)).map(key));
  const desired = new Set(incoming.map(key));
  const renamed: string[] = [];
  for (const entry of [...updates.values(), ...additions]) {
    const base = entry.name;
    let index = 2;
    if (names.has(key(entry))) {
      do {
        const suffix = ' (' + index++ + ')';
        const shortened = base
          .slice(0, 96 - suffix.length)
          .replace(/[\uD800-\uDBFF]$/, '')
          .trimEnd();
        entry.name = shortened + suffix;
      } while (names.has(key(entry)) || desired.has(key(entry)));
      renamed.push(base + ' → ' + entry.name);
    }
    names.add(key(entry));
  }
  show.library = [...existing.map((e) => updates.get(e.id) ?? e), ...additions];
  if (reused)
    warnings.push('Reused ' + reused + (reused === 1 ? ' identical palette.' : ' identical palettes.'));
  if (additions.length)
    warnings.push(
      'Added ' +
        additions.length +
        (additions.length === 1 ? ' independent palette.' : ' independent palettes.'),
    );
  if (renamed.length) warnings.push('Renamed palettes · ' + summarize(renamed) + '.');
  if (updates.size) {
    const ids = new Set(updates.keys());
    const cues = affected(show.cues, ids);
    const steps = affected(show.executors?.flatMap((x) => x.steps) ?? [], ids);
    warnings.push(
      'Updated palettes · ' +
        summarize(Array.from(updates.values(), (e) => e.name)) +
        '. Linked cue layers · ' +
        cues +
        '. Linked playback layers · ' +
        steps +
        '.',
    );
    syncLibrary(show);
  }
  return links;
}
