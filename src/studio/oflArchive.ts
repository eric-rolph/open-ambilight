import { unzipSync } from 'fflate';
import { importOfl, maxOflModes } from './fixtureImport';
import type { Personality } from './personalities';

const MB = 1024 * 1024;
export const maxOflZip = 64 * MB;
const text = new TextDecoder('utf-8', { fatal: true });
const nameOf = (v: unknown) =>
  typeof v === 'string'
    ? v
        .replace(/[\u0000-\u001f]/g, ' ')
        .trim()
        .slice(0, 128)
    : '';
const normalized = (v: string) =>
  v
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const keyPattern = /^[a-z0-9][a-z0-9_-]*$/i;

export type OflEntry = {
  key: string;
  maker: string;
  manufacturer: string;
  name: string;
  categories: string[];
  modes: string[];
  search: string;
  read: (skipped?: string[]) => Personality[];
};
export type OflArchive = {
  entries: OflEntry[];
  manufacturers: Map<string, string>;
  skipped: string[];
};

export function searchOfl(archive: OflArchive, query = '', maker = '') {
  const words = normalized(query.trim()).split(/\s+/).filter(Boolean);
  return archive.entries.filter(
    (entry) => (!maker || entry.maker === maker) && words.every((word) => entry.search.includes(word)),
  );
}

/** Official OFL exports contain manufacturers.json and <maker>/<fixture>.json.
 * Also accept the repository ZIP's fixtures subtree. No resources are fetched
 * or written to disk. Only the chosen fixture expands its matrix templates. */
export function readOflArchive(bytes: Uint8Array): OflArchive {
  if (bytes.length > maxOflZip) throw Error('Use an OFL ZIP up to 64 MiB.');
  const seen = new Set<string>();
  let count = 0,
    total = 0;
  const files = unzipSync(bytes, {
    filter({ name, originalSize }) {
      if (++count > 24000) throw Error('The OFL ZIP contains too many files.');
      if (!name.endsWith('.json')) return false;
      if (
        name.length > 512 ||
        /[\\:\x00-\x1f]/.test(name) ||
        name.split('/').some((part) => !part || part === '..' || part === '.')
      )
        throw Error('Unexpected path in the OFL ZIP.');
      if (seen.has(name)) throw Error('Duplicate file in the OFL ZIP.');
      seen.add(name);
      if (originalSize > 8 * MB || (total += originalSize) > 96 * MB)
        throw Error('Limit OFL JSON to 8 MiB per file and 96 MiB in total.');
      return true;
    },
  });
  const paths = Object.keys(files);
  const roots = paths
    .filter((p) => p === 'manufacturers.json' || p.endsWith('/manufacturers.json'))
    .map((p) => p.slice(0, -'manufacturers.json'.length))
    .filter((root) =>
      paths.some((p) => p.startsWith(root) && /^[^/]+\/[^/]+\.json$/.test(p.slice(root.length))),
    );
  if (roots.length !== 1)
    throw Error('Choose an Open Fixture Library ZIP with one manufacturers.json and fixture folders.');
  const root = roots[0];
  let registry;
  try {
    registry = JSON.parse(text.decode(files[root + 'manufacturers.json']));
    if (!registry || typeof registry !== 'object' || Array.isArray(registry)) throw Error();
  } catch {
    throw Error('Cannot read manufacturers.json in this OFL ZIP.');
  }
  const entries: OflEntry[] = [],
    skipped: string[] = [];
  for (const path of paths) {
    if (!path.startsWith(root)) continue;
    const parts = path.slice(root.length, -5).split('/');
    if (parts.length !== 2) continue;
    const [maker, model] = parts;
    const key = parts.join('/');
    try {
      if (!parts.every((p) => keyPattern.test(p)) || !Object.hasOwn(registry, maker)) throw Error();
      const manufacturer = nameOf(registry[maker]?.name);
      const data = files[path];
      const raw = JSON.parse(text.decode(data));
      const name = nameOf(raw?.name);
      if (
        !name ||
        !manufacturer ||
        (raw.manufacturerKey !== undefined && raw.manufacturerKey !== maker) ||
        (raw.fixtureKey !== undefined && raw.fixtureKey !== model) ||
        !Array.isArray(raw.modes) ||
        !raw.modes.length ||
        raw.modes.length > maxOflModes ||
        !(raw.availableChannels || raw.templateChannels)
      )
        throw Error();
      const categories = Array.isArray(raw.categories)
        ? raw.categories.slice(0, 20).map(nameOf).filter(Boolean)
        : [];
      const modes = raw.modes.map((m: { name?: unknown }) => nameOf(m?.name) || 'DMX mode');
      entries.push({
        key,
        maker,
        manufacturer,
        name,
        categories,
        modes,
        search: normalized(
          [key, manufacturer, name, nameOf(raw.shortName), ...categories, ...modes].join(' '),
        ),
        read: (skipped) => importOfl(text.decode(data), manufacturer, skipped),
      });
    } catch {
      // Repository redirects and unsupported documents are never substitute profiles.
      skipped.push(key);
    }
  }
  if (!entries.length) throw Error('No OFL fixtures match this manufacturer registry.');
  const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  entries.sort((a, b) => compare.compare(a.manufacturer, b.manufacturer) || compare.compare(a.name, b.name));
  return { entries, manufacturers: new Map(entries.map((e) => [e.maker, e.manufacturer])), skipped };
}
