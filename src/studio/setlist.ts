import { bundleFormat, validateBundle } from './bundleData';
import { numberIn, roles, uid, validateRig, type Fixture, type Show } from './model';
import { buildPatch } from './patch';
import type { Personality } from './personalities';
import type { AudioReference } from './audioIdentity';

export const setFormat = 'open-ambilight/setlist/1';
export const maxSetItems = 128;
export const maxSetBytes = 64 * 1024 * 1024;
export type SetList = { format: typeof setFormat; name: string; items: SetItem[] };
export type SetItem = {
  id: string;
  name: string;
  notes: string;
  show: Show;
  audio: 'demo' | 'file' | 'clock';
  file?: AudioReference;
  /** Beat grid pickup in seconds. This does not trim playback. */
  offset: number;
  end: 'hold' | 'next';
  skip: boolean;
};

export function emptySet(): SetList {
  return { format: setFormat, name: 'New set list', items: [] };
}

export function createSetItem(show: Show, audio: SetItem['audio'] = 'clock'): SetItem {
  const entry: SetItem = {
    id: uid(),
    name: show.name,
    notes: '',
    show: structuredClone(show),
    audio,
    offset: 0,
    end: 'hold',
    skip: false,
  };
  validateSet({ ...emptySet(), items: [entry] });
  return entry;
}

function record(value: unknown, allowed?: string) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    throw Error('Expected a plain record in the set list.');
  if (allowed) {
    const fields = allowed.split(' ');
    if (Object.keys(value).some((k) => !fields.includes(k))) throw Error('Unexpected field in the set list.');
  }
}

function label(value: unknown, limit: number): value is string {
  return (
    typeof value === 'string' && value.length <= limit && !!value.trim() && !/[\x00-\x1f\x7f]/.test(value)
  );
}

// Reuse the strict production exchange validator for nested Studio fields,
// with one transient profile index per custom fixture. The portable file
// itself contains independent native shows, never an external profile link.
function checkShow(s: Show) {
  record(
    s,
    'format name venue scenic fixtures cues duration bpm beatOffset beatSha256 wallScore timecode desk projection equipmentPreview outputAimPreview referencePassages lyrics master levels set wallSurfaces effects executors take library',
  );
  if (s.format !== 'open-ambilight/6' || !Array.isArray(s.fixtures) || s.fixtures.length > 8192)
    throw Error('Expected a Studio show with up to 8,192 fixtures.');
  const profiles: Personality[] = [];
  const fixtures = s.fixtures.map((f) => {
    record(f);
    if (Object.hasOwn(f, 'profileIndex')) throw Error('Expected a native fixture definition.');
    if (f.personality === undefined && !Object.hasOwn(f, 'personality')) return f;
    const { personality, ...fixture } = f;
    if (personality === undefined) return fixture;
    return { ...fixture, profileIndex: profiles.push(personality) - 1 };
  });
  validateBundle({ ...s, format: bundleFormat, kind: 'show', fixtures, profiles });
}

function check(value: unknown): SetList {
  record(value, 'format name items');
  const list = value as SetList;
  if (list.format !== setFormat || !label(list.name, 256) || !Array.isArray(list.items))
    throw Error('Choose an Open Ambilight set list, version 1.');
  if (list.items.length > maxSetItems) throw Error('Use up to ' + maxSetItems + ' songs per set list.');
  const ids = new Set<string>();
  for (const [index, item] of list.items.entries()) {
    try {
      record(item, 'id name notes show audio file offset end skip');
      if (!label(item.id, 128) || Object.hasOwn(Object.prototype, item.id) || ids.has(item.id))
        throw Error('Use a unique song ID.');
      ids.add(item.id);
      if (
        !label(item.name, 256) ||
        typeof item.notes !== 'string' ||
        item.notes.length > 4000 ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(item.notes)
      )
        throw Error('Use a song title of up to 256 characters and notes up to 4,000 characters.');
      if (
        !['demo', 'clock', 'file'].includes(item.audio) ||
        typeof item.skip !== 'boolean' ||
        !['hold', 'next'].includes(item.end) ||
        !numberIn(item.offset, 0, 1.5)
      )
        throw Error('Check the audio source, beat offset, end action and skip setting.');
      if (item.file !== undefined) {
        record(item.file, 'name size sha256 localId');
        const { name, size, sha256, localId } = item.file;
        if (
          (sha256 !== undefined && (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256))) ||
          (localId !== undefined &&
            (sha256 !== undefined || typeof localId !== 'string' || !/^[a-zA-Z0-9-]{1,96}$/.test(localId)))
        )
          throw Error('Check the audio fingerprint or local file reference.');
        if (
          item.audio !== 'file' ||
          !label(name, 255) ||
          /[\\/:]/.test(name) ||
          /^\.{1,2}$/.test(name.trim()) ||
          !Number.isSafeInteger(size) ||
          size < 0
        )
          throw Error(
            'Supply only a local audio filename and byte count. Paths and audio data are not supported.',
          );
      }
      checkShow(item.show);
    } catch (error) {
      throw Error(
        'Song ' + (index + 1) + ' · ' + (error instanceof Error ? error.message : 'Invalid set list entry.'),
      );
    }
  }
  return list;
}

const encoder = new TextEncoder();
function bytes(text: string, remaining = maxSetBytes) {
  if (text.length <= remaining) {
    const size = encoder.encode(text).length;
    if (size <= remaining) return size;
  }
  throw Error('The set list exceeds 64 MiB. Split it into smaller sets.');
}

// Check each snapshot before joining. Repeated references in a draft must
// count at their full portable size without allocating an oversized string.
function encode(list: SetList, save: boolean) {
  const prefix = JSON.stringify({ format: list.format, name: list.name, items: [] }).slice(0, -2);
  let room = maxSetBytes - bytes(prefix) - 2;
  const parts: string[] = [];
  for (const [index, item] of list.items.entries()) {
    const text = JSON.stringify(item);
    room -= bytes(text, room - (index ? 1 : 0)) + (index ? 1 : 0);
    if (save) parts.push(text);
  }
  return save ? prefix + parts.join(',') + ']}' : '';
}

export function validateSet(value: unknown): SetList {
  const list = check(value);
  encode(list, false);
  return list;
}
export function serializeSet(list: SetList): string {
  return encode(check(list), true);
}
export function parseSet(text: string): SetList {
  if (typeof text !== 'string') throw Error('Expected a set list JSON file.');
  bytes(text);
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('Cannot read this set list JSON.');
  }
  return check(value);
}

// Key order has no significance in JSON. Fixture order does, particularly
// for a strip output, as do the order and exact values of personality slots.
function equalSettings(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => equalSettings(v, b[i]))
    );
  const x = a as Record<string, unknown>,
    y = b as Record<string, unknown>;
  return (
    Object.keys(x).every((k) => equalSettings(x[k], Object.hasOwn(y, k) ? y[k] : undefined)) &&
    Object.keys(y).every((k) => Object.hasOwn(x, k) || y[k] === undefined)
  );
}
// Pixel feeds are per-song programming. The hardware layout stays fixed.
function settings({ id, name, pixelFeed, ...rig }: Fixture) {
  return rig;
}

/** Compares operational rig settings, not bridge permission. The DMX session
 * still requires its own exact reviewed layout key including fixture IDs. */
export function compatibleRig(a: Show, b: Show): boolean {
  try {
    if (
      !a.venue ||
      !b.venue ||
      !equalSettings(a.venue, b.venue) ||
      a.fixtures.length !== b.fixtures.length ||
      !numberIn(a.master, 0, 1) ||
      a.master !== b.master ||
      !roles.every((r) => numberIn(a.levels[r], 0, 1) && a.levels[r] === b.levels[r])
    )
      return false;
    validateRig(a.fixtures, a.venue);
    validateRig(b.fixtures, b.venue);
    if (!a.fixtures.every((f, i) => equalSettings(settings(f), settings(b.fixtures[i])))) return false;
    // Identical address maps require a single overlap and capacity check.
    return buildPatch(a.fixtures).valid;
  } catch {
    return false;
  }
}

function clock(seconds: number) {
  const ms = Math.round(seconds * 1000);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return (
    pad(Math.floor(ms / 3600000)) +
    ':' +
    pad(Math.floor(ms / 60000) % 60) +
    ':' +
    pad(Math.floor(ms / 1000) % 60) +
    '.' +
    pad(ms % 1000, 3)
  );
}
function cell(v: string | number) {
  if (typeof v === 'number') return String(v);
  const guard = /^(?:'|\s*[=+\-@＝＋－＠]|\s*[\t\r\n])/u.test(v) ? "'" : '';
  return '"' + guard + v.replaceAll('"', '""') + '"';
}

/** Planned elapsed times omit skipped items and exclude operator holds. */
export function setCsv(list: SetList): string {
  validateSet(list);
  let elapsed = 0;
  const rows = list.items.map((x, i) => {
    const start = elapsed;
    if (!x.skip) elapsed += x.show.duration;
    return [
      list.name,
      i + 1,
      x.name,
      x.skip ? 'Skip' : 'Play',
      x.skip ? '' : clock(start),
      clock(x.show.duration),
      x.skip ? '' : clock(elapsed),
      x.end,
      x.audio,
      x.file?.name ?? '',
      x.file?.size ?? '',
      x.show.bpm,
      x.offset,
      x.show.cues.length,
      x.show.name,
      x.notes,
    ]
      .map(cell)
      .join(',');
  });
  const header =
    'Set,No.,Song,Status,Planned start,Duration,Planned end,At end,Audio,Filename,File bytes,BPM,Beat offset (s),Cues,Show,Notes';
  return '\uFEFF' + [header, ...rows, ''].join('\r\n');
}
