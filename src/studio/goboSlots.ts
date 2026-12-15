import type { Fixture } from './model';
import { checkTouring, touringChart, touringModes } from './touring';

export const goboWheels = ['fixedGobo', 'indexedGobo'] as const;
export type GoboWheel = (typeof goboWheels)[number];
export const wheelNames = { fixedGobo: 'Fixed gobo', indexedGobo: 'Indexed gobo' } as const;
export type GoboSlot = { value: string; label: string; byte: number };

// Only stationary, enumerated positions from the reviewed chart. The document
// stores a mode and physical slot number, never an arbitrary channel value.
const catalog = new Map<string, GoboSlot[]>();
function positions(mode: string, attr: GoboWheel) {
  const key = mode + '/' + attr;
  if (!catalog.size) {
    for (const template of touringModes()) {
      for (const wheel of goboWheels) {
        const name = wheelNames[wheel];
        const chart = touringChart(template)?.options?.[name];
        if (!chart || !template.channels.some((c) => c.role === 'gobo' && c.name === name)) continue;
        const slots = Object.entries(chart).map(([byte, label], slot) =>
          Object.freeze({ value: template.catalog + ':' + slot, label, byte: Number(byte) }),
        );
        catalog.set(template.catalog + '/' + wheel, slots);
      }
    }
  }
  return catalog.get(key);
}

/** Resolve a serialized token when no patch is present (e.g. a cue bundle). */
export function catalogGobo(attr: GoboWheel, token: unknown) {
  if (typeof token !== 'string') return;
  return positions(token.split(':', 1)[0], attr)?.find((entry) => entry.value === token);
}

export function goboSlots(f: Fixture, attr: GoboWheel): GoboSlot[] {
  const mode = f.personality;
  if (!mode?.catalog || f.profile !== 'head' || f.kind !== 'moving_head' || f.ledCount !== 1) return [];
  const slots = positions(mode.catalog, attr);
  if (!slots) return [];
  try {
    checkTouring(mode);
  } catch {
    return [];
  }
  return slots.slice();
}
