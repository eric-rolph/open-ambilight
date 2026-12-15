import type { Show } from './model';

/** Metres relative to the deck. x and distance are plan centres. Positive
 * distance runs from the apron towards the audience. Rise is the base. */
export type OccupiedArea = {
  name: string;
  kind: 'audience' | 'crew' | 'performer';
  x: number;
  distance: number;
  rise: number;
  width: number;
  depth: number;
  height: number;
};

export type AudienceRecords = {
  height: number;
  areas: OccupiedArea[];
  event: string;
  date: string;
  site: string;
  notes: string;
  entries: Partial<Record<string, { owner: string; reference: string; revision: string }>>;
};

// Each reference points to evidence held by the production. Studio has no
// information about the state of any physical device or external permission.
export const protections: { id: string; name: string; detail: string; url?: string }[] = [
  {
    id: 'masking',
    name: 'Masking and termination',
    detail: 'Reference the installed beam stops, physical masks and inspection of potential reflections.',
    url: 'https://www.ilda.com/safety-basics.htm',
  },
  {
    id: 'interlocks',
    name: 'Interlocks and emission cutoffs',
    detail: 'Identify the equipment and technician’s verification for this configuration.',
  },
  {
    id: 'scan',
    name: 'Scan-failure protection',
    detail: 'Reference the specialist’s assessment of abnormal motion and loss of scanning.',
    url: 'https://www.fda.gov/media/72658/download#page=15',
  },
  {
    id: 'stop',
    name: 'Independent emergency stops',
    detail:
      'Record who can stop emission and where the physical controls were verified. Studio blackout cannot do this.',
  },
  {
    id: 'personnel',
    name: 'Laser safety personnel',
    detail: 'Identify the qualified lead, operators, observers and their communication plan.',
  },
  {
    id: 'exposure',
    name: 'Exposure assessment',
    detail:
      'Reference site-specific measurements and the specialist’s assessment of direct and reflected exposure.',
    url: 'https://www.ilda.com/audiencescanningsafety.htm',
  },
  {
    id: 'fda',
    name: 'FDA variance and reports',
    detail:
      'For applicable US shows, reference the producer’s variance approval letter, conditions and reports.',
    url: 'https://www.fda.gov/radiation-emitting-products/home-business-and-entertainment-products/laser-light-shows',
  },
  {
    id: 'faa',
    name: 'Outdoor airspace review',
    detail:
      'For US outdoor shows, record the FAA applicability review, notice and determination where required.',
    url: 'https://www.faa.gov/regulations_policies/advisory_circulars/index.cfm/go/document.information/documentID/1040741',
  },
  {
    id: 'venue',
    name: 'Venue and local permissions',
    detail: 'Reference current venue conditions and applicable state and local permissions for this event.',
  },
];

export function defaultRecords(): AudienceRecords {
  // A study assumption only. This is neither an exposure nor a clearance limit.
  return { height: 2.4, areas: [], event: '', date: '', site: '', notes: '', entries: {} };
}

const ids = new Set(protections.map((p) => p.id));
const fields = Object.keys(defaultRecords());
const areaFields = ['name', 'kind', 'x', 'distance', 'rise', 'width', 'depth', 'height'];
function record(value: unknown) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}
function shape(value: object, keys: string[]) {
  return (
    record(value) && Object.keys(value).length === keys.length && keys.every((k) => Object.hasOwn(value, k))
  );
}
const between = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max;
const line = (v: string, max: number) =>
  typeof v === 'string' && v.length <= max && !/[\x00-\x1f\x7f]/.test(v);
function validDate(date: string) {
  if (date === '') return true;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return false;
  const day = new Date(date + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date;
}

export function validateRecords(r: AudienceRecords): void {
  if (
    !shape(r, fields) ||
    !between(r.height, 1, 10) ||
    !line(r.site, 128) ||
    !line(r.event, 128) ||
    !validDate(r.date) ||
    typeof r.notes !== 'string' ||
    r.notes.length > 2000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(r.notes)
  )
    throw Error('Check the audience study height, event, site, date and notes.');
  if (!Array.isArray(r.areas) || r.areas.length > 32 || Object.keys(r.areas).length !== r.areas.length)
    throw Error('Use up to 32 occupied areas.');
  for (const a of r.areas) {
    if (
      !shape(a, areaFields) ||
      !line(a.name, 128) ||
      !a.name.trim() ||
      !['audience', 'crew', 'performer'].includes(a.kind) ||
      ![a.x, a.distance, a.rise].every((v) => between(v, -1000, 1000)) ||
      ![a.width, a.depth, a.height].every((v) => between(v, 0.1, 1000))
    )
      throw Error('Check the occupied area name, type, centre, base and dimensions.');
  }
  if (!record(r.entries)) throw Error('Check the audience review evidence list.');
  for (const [id, e] of Object.entries(r.entries)) {
    if (
      !ids.has(id) ||
      !e ||
      !shape(e, ['owner', 'reference', 'revision']) ||
      !line(e.owner, 128) ||
      !line(e.reference, 500) ||
      !line(e.revision, 64) ||
      (e.revision !== '' && !/^[0-9a-f]{64}$/i.test(e.revision))
    )
      throw Error('Check each audience review owner, evidence reference and revision.');
  }
}

/** Digest the current design and site assumptions only. Recording evidence
 * or editing a note must never invalidate a different specialist's record.
 * Order object keys because packing and expanding shared fixture declarations
 * may change their insertion order. Preserve every array order and identity. */
export async function audienceRevision(show: Show, records: AudienceRecords): Promise<string> {
  validateRecords(records);
  const { audienceRecords: _, ...design } = show as Show & { audienceRecords?: AudienceRecords };
  const { height, areas, event, site, date } = records;
  const source = JSON.stringify({ design, height, areas, event, site, date }, (_, value) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, value[key]]),
    );
  });
  if (!globalThis.crypto?.subtle) throw Error('Revision checks require a secure browser context.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
