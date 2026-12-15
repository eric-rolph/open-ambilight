import { unzipSync } from 'fflate';
import { readGdtfModes, SpecialistDeviceError, type GdtfMode } from './fixtureImport';
import { declarationBudget } from './fixtureFidelity';
import { validatePersonality, type Personality } from './personalities';
import { checksumReader, verify } from './mvrArchive';

export type GdtfMatch = 'identical' | 'repacked';
const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

// A CAD writer can change ZIP order, timestamp or compression while leaving
// every resource intact. Only compare against a freshly generated Studio mode.
// The known files bound all allocation, including before the CRC checks.
function repacked(actual: Uint8Array, expected: Uint8Array, budget: { remaining: number }) {
  if (budget.remaining <= 0) return false;
  try {
    const original = unzipSync(expected);
    const checksum = checksumReader(actual);
    const entries = new Map<string, { originalSize: number; crc: number }>();
    const returned = unzipSync(actual, {
      filter: ({ name, originalSize, attrs, size, compression }) => {
        if (
          !Object.hasOwn(original, name) ||
          entries.has(name) ||
          originalSize !== original[name].length ||
          (compression === 0 && size !== originalSize) ||
          (attrs & 0x10) ||
          (attrs >>> 28 && attrs >>> 28 !== 8) ||
          (budget.remaining -= originalSize) < 0
        )
          throw Error('The returned GDTF contents differ.');
        entries.set(name, { originalSize, crc: checksum() });
        return true;
      },
    });
    if (entries.size !== Object.keys(original).length) return false;
    for (const [name, item] of entries) {
      verify(name, returned[name], item);
      if (!equal(original[name], returned[name])) return false;
    }
    return true;
  } catch {
    // An unsupported ZIP variant or an invalid archive cannot establish identity.
    return false;
  }
}
/** The enclosing MVR may contain hundreds of unrelated meshes, fixture
 * descriptions and vendor files. Read only the named GDTFs; never look
 * outside this archive or resolve a fixture name to a network resource. */
export function mvrProfiles(bytes: Uint8Array, specs: Set<string>) {
  const resolve = mvrProfileSets(bytes, specs);
  return (spec: string, mode: string): Personality => {
    const profiles = resolve(spec, mode);
    if (profiles.length !== 1) throw Error('This mode requires all ' + profiles.length + ' DMX breaks.');
    return profiles[0];
  };
}

export function mvrProfileSets(bytes: Uint8Array, specs: Set<string>) {
  const wanted = new Set<string>();
  const filename = (spec: string) => (/\.gdtf$/i.test(spec) ? spec : spec + '.gdtf');
  for (const spec of specs) {
    if (spec.length > 512 || /[\\/\x00-\x1f]/.test(spec))
      throw Error('Use a GDTF filename at the root of the MVR archive.');
    wanted.add(filename(spec));
  }
  if (wanted.size > 256) throw Error('Reduce this rig to 256 distinct linked GDTF files.');
  const portableNames = new Set([...wanted].map((name) => name.toLowerCase()));
  const entries = new Set<string>();
  const seen = new Set<string>();
  let size = 0;
  const files = wanted.size
    ? unzipSync(bytes, {
        filter: (entry) => {
          // An editor extracting on a case-insensitive filesystem could otherwise
          // use a different profile from the one selected during import.
          const key = entry.name.toLowerCase();
          if (!portableNames.has(key)) return false;
          if (entries.has(key)) throw Error('Duplicate GDTF in MVR · ' + entry.name);
          entries.add(key);
          if (!wanted.has(entry.name)) return false;
          seen.add(entry.name);
          size += entry.originalSize;
          if (size > 64 * 1024 * 1024) throw Error('The linked GDTF archives exceed 64 MiB.');
          return true;
        },
      })
    : {};
  const budget = { remaining: 32 * 1024 * 1024 };
  const countDetails = declarationBudget();
  const catalog = new Map<string, GdtfMode[] | Error>();
  const validated = new Map<GdtfMode, Personality[]>();
  function resolve(spec: string, mode: string): Personality[] {
    if (!spec)
      throw Error(
        mode
          ? 'No GDTFSpec for “' + mode + '”.'
          : 'No fixture profile. Assign a GDTFSpec and GDTFMode in the source rig.',
      );
    if (!mode) throw Error('Missing GDTFMode for “' + spec + '”.');
    const name = filename(spec);
    if (!seen.has(name)) throw Error('Missing embedded “' + name + '” for mode “' + mode + '”.');
    let modes = catalog.get(name);
    if (!modes) {
      try {
        modes = readGdtfModes(files[name], budget);
      } catch (error) {
        modes =
          error instanceof SpecialistDeviceError
            ? error
            : Error(name + ' · ' + (error instanceof Error ? error.message : 'Unreadable GDTF.'));
      }
      catalog.set(name, modes);
    }
    if (modes instanceof Error) throw modes;
    const matches = modes.filter((m) => m.name === mode);
    if (!matches.length)
      throw Error(
        'Unknown GDTF mode “' +
          mode +
          '” in ' +
          name +
          '. Available modes include ' +
          modes
            .slice(0, 4)
            .map((m) => m.name.slice(0, 128))
            .join(', ') +
          '.',
      );
    if (matches.length > 1) throw Error('Ambiguous GDTF mode “' + mode + '” in ' + name + '.');
    const match = matches[0];
    let profiles = validated.get(match);
    if (!profiles) {
      profiles = match.breaks ?? (match.profile ? [match.profile] : []);
      if (!profiles.length) throw Error(name + ' · ' + mode + ' · ' + match.error);
      for (const profile of profiles) validatePersonality(profile);
      validated.set(match, profiles);
    }
    for (const profile of profiles) countDetails(profile.fidelity);
    return profiles;
  }
  const compareBudget = { remaining: 64 * 1024 * 1024 };
  function matches(spec: string, expected: Uint8Array): GdtfMatch | undefined {
    const name = filename(spec);
    const actual = files[name];
    if (!seen.has(name)) return;
    if (equal(expected, actual)) return 'identical';
    if (repacked(actual, expected, compareBudget)) return 'repacked';
  }
  return Object.assign(resolve, { matches });
}
