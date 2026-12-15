import type { Inventory } from './equipment';
import { patterns, type PixelKind } from './pixelLook';
import { availableSurfaces, type Sim, type Proposal } from './productionScore';

// Validate a complete batch before allowing any model choices into the draft.
// The local gateway selects enums. It cannot set times, addresses, geometry,
// physical settings, intensity limits or the scope of an operator's selection.
export function productionBatch(rig: Inventory, surface: PixelKind | undefined, kit: Sim[]) {
  if (surface && !availableSurfaces(rig).includes(surface)) throw Error('Choose an enabled pixel feed.');
  const choices = new Map<number, Pick<Proposal, 'pattern' | 'effect' | 'motif' | 'formation'>>();
  return {
    context: { equipment: rig.byGroup, surface: surface ?? 'none', kit: [...kit] },
    choices,
    read(response: unknown, ids: number[]) {
      const rows = (response as { production?: unknown })?.production;
      const fail = () =>
        Error('The AI response does not match the selected rig and cue list. The draft was left unchanged.');
      if (!Array.isArray(rows) || rows.length !== ids.length) throw fail();
      const pending = new Map<number, Pick<Proposal, 'pattern' | 'effect' | 'motif' | 'formation'>>();
      for (const row of rows) {
        if (
          !row ||
          typeof row !== 'object' ||
          Object.keys(row).length !== 5 ||
          !Number.isInteger(row.n) ||
          !ids.includes(row.n - 1) ||
          choices.has(row.n - 1) ||
          pending.has(row.n - 1)
        )
          throw fail();
        const { pattern, effect, motif, formation } = row;
        if (
          (pattern !== 'none' &&
            (!surface || typeof pattern !== 'string' || !Object.hasOwn(patterns, pattern))) ||
          (effect !== 'none' && !kit.includes(effect)) ||
          !['diamond', 'star', 'wave'].includes(motif) ||
          !['line', 'arc', 'wings'].includes(formation)
        )
          throw fail();
        pending.set(row.n - 1, {
          pattern: pattern === 'none' ? undefined : pattern,
          effect: effect === 'none' ? undefined : effect,
          motif,
          formation,
        });
      }
      for (const [i, choice] of pending) choices.set(i, choice);
    },
  };
}
