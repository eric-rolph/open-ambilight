import { nativeInventory, type Inventory, type ReturnTypeKey } from './nativeReturn';
import { mountInventory } from './mvrCompare';

export const outcomes = {
  diverged: 'Changed again',
  reverted: 'Back to original',
  external: 'Other changes',
  retained: 'Kept as sent',
};
export type Outcome = keyof typeof outcomes;
type Entry = { id: string; outcome: Outcome };
export type Lineage = {
  scope: string;
  counts: Record<Outcome, number>;
  edits: Entry[];
  unchanged: number;
  limit?: string;
};

function read(kind: ReturnTypeKey, bytes: Uint8Array) {
  return kind === 'mvr' ? mountInventory(bytes) : nativeInventory(kind, bytes);
}

// A missing key is different from a null value. Added and deleted records go
// through the same three-way test as a level, name or cue timing change.
function records(data: Inventory) {
  const map = new Map<string, string>();
  for (const [key, value] of [...data.rows, ...(data.guards ?? [])]) {
    if (map.has(key)) throw Error('Ambiguous record identities in the original export.');
    map.set(key, JSON.stringify(value));
  }
  return { map, scope: data.scope };
}

export function traceEdits(
  kind: ReturnTypeKey,
  original: Uint8Array,
  sent: Uint8Array,
  returned: Uint8Array,
): Lineage {
  const { map: a, scope } = records(read(kind, original));
  const { map: b, scope: sentScope } = records(read(kind, sent));
  const { map: c, scope: returnedScope } = records(read(kind, returned));
  if (scope !== sentScope || returnedScope !== sentScope)
    throw Error('The original, revision and return must cover the same export type.');
  const counts = { retained: 0, reverted: 0, diverged: 0, external: 0 };
  const edits: Entry[] = [];
  let unchanged = 0;
  for (const id of new Set([...a.keys(), ...b.keys(), ...c.keys()])) {
    const before = a.get(id),
      revision = b.get(id),
      now = c.get(id);
    if (before === revision && revision === now) {
      unchanged++;
      continue;
    }
    const outcome =
      before === revision
        ? 'external'
        : revision === now
          ? 'retained'
          : now === before
            ? 'reverted'
            : 'diverged';
    counts[outcome]++;
    edits.push({ id, outcome });
  }
  const limit =
    kind === 'esf3d'
      ? 'Mount records only. See the separate asset and programming checks.'
      : kind === 'mvr'
        ? 'UUID-linked mount fields only. Check the plot comparison for GDTF files, scene assets and numeric tolerances.'
        : kind === 'rpp'
          ? 'Check audio files, MIDI, plug-ins and automation in REAPER. Only supported arrangement fields are compared.'
          : undefined;
  return { scope, counts, edits, unchanged, limit };
}
