import type { Inventory } from './equipment';
import { patterns, type PixelKind } from './pixelLook';
import { availableSurfaces, type Sim, type Proposal } from './productionScore';
import type { arcRows } from './arcPlan';
import { opticalInventory, type OpticalIntent } from './productionOptics';

const inserts = ['texture', 'fan', 'halo', 'clear'] as const;
const roles = ['introduce', 'develop', 'withhold', 'impact', 'return', 'release'];
type Direction = {
  story: readonly { role: string; target: number; anchor?: number; accent: number }[];
  optics: Record<string, number>;
  reviewed?: readonly Proposal[];
};
type Choice = Pick<Proposal, 'pattern' | 'effect' | 'motif' | 'formation'> & { optic?: OpticalIntent };

function capabilityCounts(rig: Inventory, direction: Direction) {
  const available = opticalInventory({ fixtures: rig.enabled.map(({ f }) => f) });
  const counts = {} as Record<(typeof inserts)[number], number>;
  for (const name of inserts) {
    const count = direction.optics[name] ?? 0;
    if (!Number.isInteger(count) || count < 0 || count > available[name])
      throw Error('Check the optical inventory for the enabled rig.');
    counts[name] = count;
  }
  return counts;
}

// Validate a complete batch before allowing any model choices into the draft.
// The local gateway selects enums. It cannot set times, addresses, geometry,
// physical settings, intensity limits or the scope of an operator's selection.
export function productionBatch(
  rig: Inventory,
  surface: PixelKind | undefined,
  kit: Sim[],
  direction?: Direction,
) {
  if (surface && !availableSurfaces(rig).includes(surface)) throw Error('Choose an enabled pixel feed.');
  const choices = new Map<number, Choice>();
  const context = { equipment: rig.byGroup, surface: surface ?? 'none', kit: [...kit] };
  const optics = direction && capabilityCounts(rig, direction);
  const supported = new Set<string>(['inherit', ...inserts.filter((k) => optics && optics[k] > 0)]);
  const anchors = (ids: number[]) => [
    ...new Set(
      ids.flatMap((i) => {
        const anchor = direction?.story[i]?.anchor;
        return anchor === undefined ? [] : [anchor];
      }),
    ),
  ];
  return {
    context,
    anchors,
    contextFor(cues: ReturnType<typeof arcRows>, targets: number[]) {
      if (!direction) return context;
      // Whitelist scalars only. Never send notes, source audio, fixture IDs,
      // address maps or user-authored labels to a connected provider.
      const story = cues.map(({ n, start, end }) => {
        const beat = direction.story[n - 1];
        if (
          !beat ||
          !roles.includes(beat.role) ||
          !Number.isInteger(beat.target) ||
          beat.target < 0 ||
          beat.target > 100 ||
          !Number.isFinite(beat.accent) ||
          beat.accent < start ||
          beat.accent >= end ||
          (beat.anchor !== undefined &&
            (!Number.isInteger(beat.anchor) || beat.anchor < 0 || beat.anchor >= n - 1))
        )
          throw Error('Review the story and cue timing before drafting.');
        return {
          n,
          role: beat.role,
          target: beat.target,
          anchor: beat.anchor === undefined ? 0 : beat.anchor + 1,
          accent: beat.accent,
        };
      });
      // arcContext already carries the edited palette and shape. Include only
      // validated visual choices from earlier pages, never a provisional move.
      const reprises = anchors(targets).flatMap((i) => {
        const earlier = direction.reviewed?.[i];
        const prior = cues.find((c) => c.n === i + 1);
        if (!prior || prior.locked || i >= Math.min(...targets)) return [];
        const previous = choices.get(i) ?? (earlier?.use ? earlier : undefined);
        if (!previous) return [];
        const pattern = previous.pattern,
          optic = previous.optic;
        return [
          {
            n: i + 1,
            pattern: surface && pattern && Object.hasOwn(patterns, pattern) ? pattern : 'none',
            optic: optic && supported.has(optic) ? optic : 'inherit',
          },
        ];
      });
      return { ...context, optics, story, ...(reprises.length ? { reprises } : {}) };
    },
    choices,
    read(response: unknown, ids: number[]) {
      const rows = (response as { production?: unknown })?.production;
      const fail = () =>
        Error('The AI response does not match the selected rig and cue list. The draft was left unchanged.');
      if (!Array.isArray(rows) || rows.length !== ids.length) throw fail();
      const pending = new Map<number, Choice>();
      for (const row of rows) {
        if (
          !row ||
          typeof row !== 'object' ||
          Object.keys(row).length !== (direction ? 6 : 5) ||
          !Number.isInteger(row.n) ||
          !ids.includes(row.n - 1) ||
          choices.has(row.n - 1) ||
          pending.has(row.n - 1)
        )
          throw fail();
        const { pattern, effect, motif, formation, optic } = row;
        if (
          (pattern !== 'none' &&
            (!surface || typeof pattern !== 'string' || !Object.hasOwn(patterns, pattern))) ||
          (effect !== 'none' && !context.kit.includes(effect)) ||
          (direction ? !supported.has(optic) : Object.hasOwn(row, 'optic')) ||
          !['diamond', 'star', 'wave'].includes(motif) ||
          !['line', 'arc', 'wings'].includes(formation)
        )
          throw fail();
        pending.set(row.n - 1, {
          pattern: pattern === 'none' ? undefined : pattern,
          effect: effect === 'none' ? undefined : effect,
          motif,
          formation,
          ...(direction ? { optic } : {}),
        });
      }
      for (const [i, choice] of pending) choices.set(i, choice);
    },
  };
}
