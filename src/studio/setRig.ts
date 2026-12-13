import { remapGroups } from './bundleLibrary';
import { remapCue } from './bundleMerge';
import { buildPatch } from './patch';
import { compatibleRig, validateSet, type SetList } from './setlist';

export function setCompatibility(list: SetList) {
  const first = list.items.find((item) => !item.skip);
  if (!first) return 'Enable a song before starting.';
  const patch = buildPatch(first.show.fixtures);
  if (!patch.valid || !first.show.fixtures.length) return 'Check the patch before connecting.';
  for (const [i, item] of list.items.entries()) {
    if (item.skip || item === first) continue;
    if (!compatibleRig(first.show, item.show))
      return 'Song ' + (i + 1) + ' has a different rig, master or group level.';
    if (buildPatch(item.show.fixtures).layoutKey !== patch.layoutKey)
      return 'Song ' + (i + 1) + ' has different fixture IDs or addresses.';
  }
  return '';
}

/** Explicit operator action only. The ordered fixture list defines the match.
 * Validate all references before remapping, since package imports can otherwise
 * omit unresolved masks and recorded focus. Never move an ID between slots. */
export function alignSetRig(list: SetList): SetList {
  validateSet(list);
  const first = list.items.find((item) => !item.skip);
  if (!first) throw Error('Enable a song before aligning fixture IDs.');
  const rig = first.show.fixtures;
  if (!buildPatch(rig).valid)
    throw Error('Check the first enabled song’s patch before aligning fixture IDs.');

  const positions = new Map<string, number>();
  const items = list.items.map((item, i) => {
    // Clone each snapshot independently even when two songs share a draft show.
    const next = structuredClone(item);
    if (item.skip) return next;
    const show = next.show;
    const label = 'Song ' + (i + 1);
    if (item !== first && !compatibleRig(first.show, show))
      throw Error(label + ' has a different rig, master or group level.');

    const mapping = new Map<string, string>();
    for (const [j, fixture] of show.fixtures.entries()) {
      if (fixture.name !== rig[j].name)
        throw Error(label + ' has a different name for fixture ' + (j + 1) + '.');
      const prior = positions.get(fixture.id);
      if (prior !== undefined && prior !== j)
        throw Error(label + ' reuses the ID of fixture ' + (prior + 1) + ' at position ' + (j + 1) + '.');
      positions.set(fixture.id, j);
      mapping.set(fixture.id, rig[j].id);
    }

    if (show.fixtures.every((f, j) => f.id === rig[j].id)) return next;
    for (const [j, fixture] of show.fixtures.entries()) fixture.id = rig[j].id;
    show.cues = show.cues.map((cue) => remapCue(cue, mapping));
    for (const playback of show.executors ?? [])
      playback.steps = playback.steps.map((step) => remapCue(step, mapping));
    if (show.library) show.library = remapGroups(show.library, mapping);
    for (const piece of show.set ?? []) {
      if (piece.fixtureId !== undefined) piece.fixtureId = mapping.get(piece.fixtureId)!;
      if (piece.hung) piece.hung = piece.hung.map((id) => mapping.get(id)!);
    }
    return next;
  });
  const aligned = validateSet({ ...list, items });
  const issue = setCompatibility(aligned);
  if (issue) throw Error(issue);
  return aligned;
}
