import { validateRig, type Fixture } from './model';
import type { Patch } from './patch';
import { placeFixtures, type Placement } from './patchPlan';
import { applyPersonality, type Personality } from './personalities';
import { touringModes } from './touring';

export const factory = touringModes();
export const packageModes = { truss: 'rivale-42', wings: 'vl3600-49', floor: 'rogue-r2x-wash-15' } as const;
export const genericHead = (f: Fixture) => f.profile === 'head' && !f.personality;
export const forPackage = (f: Fixture) => genericHead(f) && Object.hasOwn(packageModes, f.group);

// A show stores a complete profile for each fixture. Check this lower bound
// before cloning the channel arrays. Apply still checks the full show size.
function checkProfileBudget(fixtures: Fixture[], replacements: Map<number, Personality>) {
  const encoder = new TextEncoder();
  const sizes = new Map<Personality, number>();
  let remaining = 16 * 1024 * 1024;
  for (let i = 0; i < fixtures.length; i++) {
    const profile = replacements.get(i) ?? fixtures[i].personality;
    if (!profile) continue;
    let bytes = sizes.get(profile);
    if (bytes === undefined) {
      bytes = encoder.encode(JSON.stringify(profile)).length;
      sizes.set(profile, bytes);
    }
    remaining -= bytes;
    if (remaining < 0)
      throw Error(
        'Fixture profiles alone exceed the 16 MiB show limit. Select fewer fixtures or choose a smaller mode.',
      );
  }
}

export function swapModes(
  fixtures: Fixture[],
  indices: number[],
  mode: Personality | 'package',
  retain = false,
) {
  const replacements = new Map<number, Personality>();
  for (const i of indices) {
    const f = fixtures[i];
    if (mode === 'package' && !forPackage(f))
      throw Error('Select generic heads from overhead, side towers or footlights for this package.');
    const p =
      mode === 'package'
        ? factory.find((m) => m.catalog === packageModes[f.group as keyof typeof packageModes])!
        : mode;
    replacements.set(i, p);
  }
  checkProfileBudget(fixtures, replacements);
  const result = fixtures.slice();
  for (const [i, p] of replacements) {
    const f = fixtures[i];
    result[i] = applyPersonality(f, p, retain && f.enabled);
  }
  validateRig(result);
  return result;
}

export type Notes = {
  label?: string;
  circuit?: string;
  every?: number;
  watts?: number;
  cable?: number;
  focus?: string;
  enabled?: boolean;
};
export function annotate(fixtures: Fixture[], indices: number[], values: Notes) {
  const { label, every, circuit, ...rest } = values;
  if (every !== undefined && (!Number.isInteger(every) || every < 1 || every > 8192 || !circuit))
    throw Error('Enter a circuit prefix and a group size of 1–8192.');
  const result = fixtures.slice();
  const numbered = (name: string, n: number) => name + ' ' + String(n + 1).padStart(2, '0');
  indices.forEach((i, n) => {
    result[i] = { ...fixtures[i], ...rest };
    if (label) result[i].name = numbered(label, n);
    if (circuit !== undefined) result[i].circuit = every ? numbered(circuit, Math.floor(n / every)) : circuit;
  });
  validateRig(result);
  return result;
}

export function patchContext(patch: Patch, indices: number[], universe: number, channel: number) {
  const groups: Record<string, number> = {},
    kinds: Record<string, number> = {};
  let conflicts = 0;
  for (const i of indices) {
    const { fixture: f, errors } = patch.rows[i];
    groups[f.group] = (groups[f.group] ?? 0) + 1;
    kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
    if (errors.length) conflicts++;
  }
  return (
    'Patch v1\n' +
    JSON.stringify({
      count: indices.length,
      universe,
      channel,
      universeCount: patch.universes.length,
      conflicts,
      groups,
      kinds,
      modes: factory.map((m) => m.catalog),
    })
  );
}

/** The model only supplies proposals. Every command is validated again locally.
 * No selection, activation or output verbs, and no partial success. */
export function parsePatchCommands(text: string) {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length || lines.length > 7 || text.length > 1600) throw Error('Use 1–7 commands, one per line.');
  const used = new Set<string>(),
    notes: Notes = {};
  let mode: Personality | undefined, route: Placement | undefined;
  for (const [n, line] of lines.entries()) {
    const [verb, ...words] = line.split(' '),
      value = words.join(' ');
    const key = verb === 'circuits' ? 'circuit' : verb;
    const error = () =>
      Error('Line ' + (n + 1) + ' · Check the ' + verb.slice(0, 24) + ' command and its limits.');
    if (used.has(key)) throw Error('Only one ' + key + ' command per draft.');
    used.add(key);
    const plain = (s: string, max = 64) =>
      s.length <= max && s.trim() === s && /^[A-Za-z0-9][A-Za-z0-9 ._&'()-]*$/.test(s);
    switch (verb) {
      case 'mode':
        mode = factory.find((p) => p.catalog === value);
        if (!mode) throw error();
        break;
      case 'patch': {
        const m =
          /^([1-9][0-9]{0,4})\.([0-9]{3}) (pack|holes|preserve) (number|reverse|address|left|snake) gap ([0-9]{1,3}) limit ([0-9]{1,3}) (together|separate)$/.exec(
            value,
          );
        if (!m || +m[1] > 32768 || +m[2] < 1 || +m[2] > 512 || +m[5] > 511 || +m[6] > 512) throw error();
        route = {
          universe: +m[1],
          channel: +m[2],
          policy: m[3] as Placement['policy'],
          order: m[4] as Placement['order'],
          gap: +m[5],
          perUniverse: +m[6],
          separate: m[7] === 'separate',
        };
        break;
      }
      case 'circuit':
      case 'label':
      case 'focus':
        if (!plain(value, verb === 'focus' ? 120 : 64)) throw error();
        notes[verb] = value;
        break;
      case 'circuits': {
        const m = /^(.+) every ([1-9]\d{0,3})$/.exec(value);
        if (!m || !plain(m[1]) || +m[2] > 8192) throw error();
        notes.circuit = m[1];
        notes.every = +m[2];
        break;
      }
      case 'cable':
      case 'watts':
        if (!/^(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,3})?$/.test(value) || +value > 100000) throw error();
        notes[verb] = Number(value);
        break;
      default:
        throw error();
    }
  }
  return { notes, mode, route };
}

export function runPatchCommands(fixtures: Fixture[], indices: number[], text: string) {
  if (
    !indices.length ||
    new Set(indices).size !== indices.length ||
    indices.some((i) => !Number.isInteger(i) || !fixtures[i])
  )
    throw Error('Check the selection.');
  const { notes, mode, route } = parsePatchCommands(text);
  const edited = mode ? swapModes(fixtures, indices, mode) : fixtures;
  const labeled = Object.keys(notes).length ? annotate(edited, indices, notes) : edited;
  return route ? placeFixtures(labeled, indices, route) : labeled;
}
