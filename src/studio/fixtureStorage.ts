import type { Show } from './model';
import type { Personality } from './personalities';
import { declarationBudget, validateFidelity, type FixtureFidelity } from './fixtureFidelity';

type Declaration = Pick<Personality, 'manufacturer' | 'name' | 'mode'> & {
  footprint: number;
  fidelity: FixtureFidelity;
};
type Stored = Show & { fixtureDeclarations?: Declaration[] };
type Reference = Personality & { fidelityRef?: number };

/**
 * Do not deduplicate the reviewed channel maps. An older reader still needs
 * every byte and an operator can map two instances of the same mode differently.
 * Pool only identical, repeated manufacturer declarations.
 */
export function serializeNative(show: Show): string {
  if (!show.fixtures.some((f) => f.personality?.fidelity)) return JSON.stringify(show);
  const matches = new Map<string, { record: Declaration; fixtures: number[] }>();
  const count = declarationBudget();
  show.fixtures.forEach(({ personality: p }, index) => {
    if (!p?.fidelity) return;
    const { manufacturer, name, mode, fidelity } = p;
    count(fidelity);
    const record = { manufacturer, name, mode, footprint: p.channels.length, fidelity };
    const key = JSON.stringify(record),
      found = matches.get(key);
    if (found) found.fixtures.push(index);
    else matches.set(key, { record, fixtures: [index] });
  });
  const fixtures = show.fixtures.slice(),
    fixtureDeclarations: Declaration[] = [];
  for (const { record, fixtures: indices } of matches.values()) {
    if (indices.length < 2) continue;
    const fidelityRef = fixtureDeclarations.push(record) - 1;
    for (const i of indices) {
      const { fidelity: _, ...inline } = fixtures[i].personality!;
      const personality: Reference = { ...inline, fidelityRef };
      fixtures[i] = { ...fixtures[i], personality };
    }
  }
  return JSON.stringify(fixtureDeclarations.length ? { ...show, fixtures, fixtureDeclarations } : show);
}

/** Expand a native file exactly once, before normal rig validation. Table
 * entries are terminal values, never references. No edits are made until the
 * full table, all links, and the expanded byte budget have passed. */
export function expandDeclarations(show: Stored) {
  const table = show.fixtureDeclarations;
  if (table === undefined) return show;
  const fail = () => Error('Check the shared GDTF declarations and fixture mode references.');
  if (
    !Array.isArray(show.fixtures) ||
    show.fixtures.length > 8192 ||
    !Array.isArray(table) ||
    !table.length ||
    table.length > show.fixtures.length
  )
    throw fail();
  for (const entry of table) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      Object.keys(entry).some(
        (key) => !['manufacturer', 'name', 'mode', 'footprint', 'fidelity'].includes(key),
      ) ||
      !Number.isInteger(entry.footprint) ||
      entry.footprint < 1 ||
      entry.footprint > 512
    )
      throw fail();
    validateFidelity(entry.fidelity, entry.footprint);
  }
  const count = declarationBudget(),
    used = new Set<number>();
  const changes: [Reference, FixtureFidelity][] = [];
  for (const f of show.fixtures) {
    const p: Reference | undefined = f?.personality;
    if (!p) continue;
    const i = p.fidelityRef;
    if (i === undefined) {
      if (p.fidelity !== undefined) {
        validateFidelity(p.fidelity, p.channels?.length);
        count(p.fidelity);
      }
      continue;
    }
    if (p.fidelity !== undefined || p.catalog || !Number.isInteger(i) || i < 0 || i >= table.length)
      throw fail();
    const row = table[i];
    if (
      row.name !== p.name ||
      row.mode !== p.mode ||
      row.manufacturer !== p.manufacturer ||
      row.footprint !== p.channels?.length
    )
      throw fail();
    count(row.fidelity);
    used.add(i);
    changes.push([p, row.fidelity]);
  }
  if (used.size !== table.length) throw fail();
  for (const [p, data] of changes) {
    delete p.fidelityRef;
    p.fidelity = structuredClone(data);
  }
  delete show.fixtureDeclarations;
  return show;
}
