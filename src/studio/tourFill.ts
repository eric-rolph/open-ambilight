import type { StageGroupRole } from '../types';
import { roles, type Show, type Fixture } from './model';
import { mapRig, validateRules, type TourRules } from './tourMap';

// Extend only the sources that receive extra units. Freeze their existing
// selections in the pin so their original units stay with them.
export function fillTour(
  source: Show,
  destination: Show,
  rules: TourRules,
  group: StageGroupRole | 'all',
  from: StageGroupRole,
): TourRules {
  if ((group !== 'all' && !roles.includes(group)) || !roles.includes(from))
    throw Error('Choose a valid source and destination group.');
  const links = mapRig(source.fixtures, destination.fixtures, rules);
  const owners = new Set(links.flatMap((l) => l.targets));
  const byPosition = (a: Fixture, b: Fixture) => a.x - b.x || a.y - b.y || a.depth - b.depth;
  const candidates = source.fixtures
    .filter((f, i) => f.group === from && f.enabled && links[i].reason !== 'skip')
    .sort(byPosition);
  if (!candidates.length) throw Error('Choose a source group with active fixtures that are not skipped.');
  const missing = destination.fixtures
    .filter((f) => !owners.has(f.id) && (group === 'all' || group === f.group))
    .sort(byPosition);
  if (!missing.length) throw Error('No unassigned fixtures in this destination group.');
  const assignments = new Map(links.map((l) => [l.source, [...l.targets]]));
  const pins = new Map(Object.entries(rules.pins));
  const size = Math.min(missing.length, candidates.length);
  for (let i = 0; i < missing.length; i++) {
    // Distribute the whole span across the donors, keeping left and right order.
    const j =
      size === 1 && missing.length === 1
        ? Math.floor((candidates.length - 1) / 2)
        : Math.round((i * (candidates.length - 1)) / Math.max(1, missing.length - 1));
    const id = candidates[j].id,
      units = assignments.get(id)!;
    units.push(missing[i].id);
    pins.set(id, units);
  }
  return validateRules(source.fixtures, destination.fixtures, {
    ...structuredClone(rules),
    pins: Object.fromEntries([...pins].map(([id, targets]) => [id, [...targets]])),
  });
}
