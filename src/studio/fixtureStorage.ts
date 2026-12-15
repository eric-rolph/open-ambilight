import type { Fixture, Show } from './model';
import { validatePersonality, type Personality } from './personalities';
import { declarationBudget, validateFidelity, type FixtureFidelity } from './fixtureFidelity';

type Declaration = Pick<Personality, 'manufacturer' | 'name' | 'mode'> & {
  footprint: number;
  fidelity: FixtureFidelity;
};
type Stored = Show & { fixtureDeclarations?: Declaration[]; localProfiles?: Reference[] };
type Reference = Personality & { fidelityRef?: number };
type SnapshotFixture = Omit<Fixture, 'personality'> & { personality?: Personality | { localProfile: number } };
const localProfileLimit = 16 * 1024 * 1024;
const minSavings = 32 * 1024;
const encoder = new TextEncoder();

/**
 * Do not deduplicate the reviewed channel maps. An older reader still needs
 * every byte and an operator can map two instances of the same mode differently.
 * Pool only identical, repeated manufacturer declarations.
 */
export function serializeNative(show: Show): string {
  return JSON.stringify(packDeclarations(show));
}
function packDeclarations(show: Show): Stored {
  if (!show.fixtures.some((f) => f.personality?.fidelity)) return show;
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
  return fixtureDeclarations.length ? { ...show, fixtures, fixtureDeclarations } : show;
}

/** Workspace and undo snapshots only. Compare the complete current mode,
 * including edited bytes, rather than trusting a model name or catalog ID. */
export function serializeAutosave(show: Show): string {
  const packed = packDeclarations(show);
  if (packed.fixtures.length < 32) return JSON.stringify(packed);
  const groups = new Map<string, number[]>();
  packed.fixtures.forEach(({ personality }, i) => {
    if (!personality) return;
    const key = JSON.stringify(personality);
    const indices = groups.get(key);
    if (indices) indices.push(i);
    else groups.set(key, [i]);
  });
  let saved = 0, expanded = 0;
  const localProfiles: Reference[] = [];
  const fixtures: SnapshotFixture[] = packed.fixtures.slice();
  for (const [text, indices] of groups) {
    if (indices.length < 2) continue;
    expanded += encoder.encode(text).length * indices.length;
    // Larger in-memory shows still have the ordinary history and quota behavior.
    if (expanded > localProfileLimit) return JSON.stringify(packed);
    const localProfile = localProfiles.push(packed.fixtures[indices[0]].personality!) - 1;
    // Allow for the marker and table separators in this savings estimate.
    saved += text.length * (indices.length - 1) - 24 * indices.length;
    for (const i of indices) {
      // Keeping the marker in the personality field makes a missing table
      // fail normal mode validation instead of silently using generic RGB.
      fixtures[i] = { ...fixtures[i], personality: { localProfile } };
    }
  }
  return JSON.stringify(saved >= minSavings ? { ...packed, fixtures, localProfiles } : packed);
}

/** Check every link and count the full byte cost before allocating copies.
 * Local profile rows can reference a GDTF declaration, never another mode. */
function expandProfiles(show: Stored, table: Reference[]) {
  const fail = () => Error('Check the local fixture profiles and references.');
  if (!Array.isArray(show.fixtures) || show.fixtures.length > 8192 || !Array.isArray(table) ||
      !table.length || table.length * 2 > show.fixtures.length) throw fail();
  const counts = new Uint16Array(table.length);
  const links = new Map<number, number>();
  show.fixtures.forEach((f, i) => {
    const p = f?.personality;
    if (!p || typeof p !== 'object' || !('localProfile' in p)) return;
    const index = p.localProfile;
    if (Object.keys(p).length !== 1 || typeof index !== 'number' ||
        !Number.isInteger(index) || index < 0 || index >= table.length)
      throw fail();
    counts[index]++;
    links.set(i, index);
  });
  let remaining = localProfileLimit;
  const texts = table.map((profile, index) => {
    if (counts[index] < 2 || !profile || typeof profile !== 'object' || Array.isArray(profile) ||
        Object.hasOwn(profile, 'localProfile') || Object.hasOwn(profile, 'fidelity')) throw fail();
    const { fidelityRef, ...mode } = profile;
    if (fidelityRef !== undefined && show.fixtureDeclarations === undefined) throw fail();
    validatePersonality(mode);
    const text = JSON.stringify(profile);
    remaining -= encoder.encode(text).length * counts[index];
    if (remaining < 0) throw Error('Expanded local fixture profiles exceed 16 MiB.');
    return text;
  });
  const fixtures = show.fixtures.slice();
  for (const [i, index] of links) fixtures[i] = { ...fixtures[i], personality: JSON.parse(texts[index]) };
  return fixtures;
}

/** Expand a native file exactly once, before normal rig validation. Table
 * entries are terminal values, never references. No edits are made until the
 * full table, all links, and the expanded byte budget have passed. */
export function expandDeclarations(show: Stored) {
  if (show.localProfiles !== undefined) {
    const fixtures = expandProfiles(show, show.localProfiles);
    expandDeclarations({ ...show, fixtures, localProfiles: undefined });
    show.fixtures = fixtures;
    delete show.localProfiles;
    delete show.fixtureDeclarations;
    return show;
  }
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
