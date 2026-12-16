import { cook, pointKey, validateDesk, type Desk } from './recipeDesk';
import type { Show, Fixture, Cue } from './model';

// A part can time recipes for fixtures outside its captured selection.
// Dropping its final member would silently reset those recipes to cue time.
export function protectRecipeClocks(before: Cue, after: Cue) {
  for (const r of before.recipes ?? []) {
    if (
      !r.timed &&
      before.transition?.parts?.some((part) => part.number === r.part) &&
      !after.transition?.parts?.some((part) => part.number === r.part)
    )
      throw Error(
        'Cue “' +
          before.name +
          '” needs part ' +
          r.part +
          ' for preset ' +
          r.preset +
          '. Retarget the part or set explicit recipe timing before changing the rig.',
      );
  }
}

// Grid positions are deliberately authored independently of mount coordinates.
// Only a unique explicit association can change an identity on transfer.
export function remapDesk(
  source: Show,
  fixtures: Fixture[],
  targets?: ReadonlyMap<string, readonly string[]>,
): Desk {
  const original = source.desk!;
  const patch = new Map(fixtures.map((f) => [f.id, f]));
  const before = new Map(source.fixtures.map((f) => [f.id, f]));
  const where = ' Open Programmer and retarget the affected group or preset first.';
  const target = (id: string) => {
    if (!targets) return patch.has(id) ? id : undefined;
    const ids = targets.get(id);
    if (!ids || ids.length !== 1 || !patch.has(ids[0]))
      throw Error(
        'Programmer fixture “' +
          (before.get(id)?.name ?? id) +
          '” needs one destination. Pin one fixture in Rig transfer.' +
          where,
      );
    return ids[0];
  };
  function retain<T extends { id: string }>(values: T[], pool: string) {
    const result: T[] = [];
    for (const value of values) {
      const id = target(value.id);
      if (id !== undefined) result.push({ ...value, id });
    }
    if (!result.length)
      throw Error('Removing the last member of ' + pool + ' would invalidate the programmer pool.' + where);
    return result;
  }
  const next: Desk = {
    ...original,
    groups: original.groups.map((g) => ({ ...g, points: retain(g.points, 'group ' + g.n) })),
    worlds: original.worlds.map((w) => ({
      ...w,
      ids: retain(
        w.ids.map((id) => ({ id })),
        'world ' + w.n,
      ).map((p) => p.id),
    })),
    presets: original.presets.map((p) =>
      p.members ? { ...p, members: retain(p.members, 'selective preset ' + p.n) } : p,
    ),
  };
  try {
    validateDesk({ ...source, fixtures, desk: next });
    // Ordinary recipe validation can succeed after one member silently loses
    // compatibility. Compare every eligible member before interleave, so a
    // legitimate deletion can still reflow the remaining phase and delay.
    for (const list of [source.cues, ...(source.executors ?? []).map((x) => x.steps)]) {
      for (const cue of list)
        for (const r of cue.recipes ?? []) {
          const full = { ...r, spread: { ...r.spread, every: 1, offset: 0 } };
          const expected = new Set<string>();
          for (const m of cook(original, full, before).members) {
            const id = target(m.id);
            if (id !== undefined) expected.add(pointKey({ id, cell: m.cell }));
          }
          const actual = cook(next, full, patch).members;
          if (expected.size !== actual.length || actual.some((m) => !expected.has(pointKey(m))))
            throw Error(
              'Cue “' +
                cue.name +
                '” would change compatible members for group ' +
                r.group +
                ' and preset ' +
                r.preset +
                '.',
            );
        }
    }
  } catch (e) {
    throw Error('Programmer patch conflict. ' + (e as Error).message + where);
  }
  return next;
}
