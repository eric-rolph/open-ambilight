import { expandDeclarations, serializeNative } from './fixtureStorage';
import type { Show } from './model';
import { recordingHash, recordingMap } from './nightfallRecording';
import { maxCommand, maxSteps, planSteps } from './planSteps';
import type { PlanPosition } from './showPlan';
import type { SongMap } from './songScan';

// Keep only replayable steps. Never serialize a model conversation, a complete
// show, a review acknowledgement or the result of an output check.
export type Rehearsal = {
  text: string;
  pos: PlanPosition;
  focus?: { first: number; ids: number[] };
};
export type SessionDraft = { current: Rehearsal; past: Rehearsal[]; future: Rehearsal[] };
export type Version = {
  project: string;
  base: string;
  score?: string;
  name: string;
  created: number;
  draft: Rehearsal;
  colors: string[];
  look?: { level: number; motion: number; width: number };
  cue: number;
  time: number;
};
export const historyLimit = 24;

// New copies of built-in examples can generate fresh UUIDs. Normalize only
// declared object IDs and their references in factory shows. User files and
// Director snapshots always require exact IDs. Order, mask keys, patches,
// targeting and timings remain part of the digest.
export async function rehearsalBase(project: string, show: Show, map?: SongMap, factory = false, includeMusic = true) {
  const json = JSON.stringify([project, show, map?.moments, map?.profile]);
  const ids = new Map<string, number>();
  if (factory) {
    for (const match of json.matchAll(/"id":"([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})"/gi)) {
      if (!ids.has(match[1])) ids.set(match[1], ids.size);
    }
  }
  const source = ids.size ? json.replace(/"([\da-f-]{36})"/gi, (all, id) =>
    ids.has(id) ? '"\\u0000' + ids.get(id) + '"' : all) : json;
  return sha256(includeMusic && map ? source + await scoreFingerprint(show, map) : source);
}

// Section scoring reads the exact grid, transients and isolated instruments.
// Include the implicit Nightfall analysis too. Hash the data itself: a recording
// SHA identifies the audio, not which analysis of that recording was used.
export function scoreFingerprint(show: Show, map?: SongMap) {
  const song = map ?? (show.beatSha256 === recordingHash ? recordingMap() : undefined);
  const study = song?.study;
  return sha256(JSON.stringify(['section-score/1', song && [
    song.bpm, song.offset, song.duration, song.moments, song.profile,
    song.hits?.map(h => [h.time, h.band, h.strength]),
    study && [study.sha256, study.beats, study.downbeats, study.sections,
      ...[study.kick, study.drums, study.bass, study.vocals, study.other].map(a => Array.from(a))],
  ]]));
}

// Keep the historical show key for unrelated commands, so adding a stem
// study never orphans a manually programmed look. Guard the whole undo stack.
export function usesScore(draft: Rehearsal) {
  return /^\s*rescore\s+sections\b/im.test(draft.text);
}
type MusicSource = { score?: string; alignment?: string };

// A whole-show rescore uses only the map alignment test, moments and
// profile. The latter two already belong to the legacy show fingerprint.
function alignment(show: Show, map?: SongMap) {
  if (!map) return;
  const compatible = !map.study || !show.beatSha256 || map.study.sha256 === show.beatSha256;
  return sha256(JSON.stringify(['rescore/1', map.duration, compatible, map.moments, map.profile]));
}

export async function rehearsalSources(project: string, show: Show, map?: SongMap, factory = false) {
  const [base, score, grid] = await Promise.all([
    rehearsalBase(project, show, map, factory, false), scoreFingerprint(show, map), alignment(show, map),
  ]);
  return { base, score, alignment: grid };
}

export class RehearsalMusicError extends Error {}
function musicError() {
  return new RehearsalMusicError('Scoring needs matching music analysis. Reopen the original analysis or review the steps again.');
}

export function musicBinding(drafts: Rehearsal[], source: MusicSource = {}) {
  if (drafts.some(usesScore)) {
    if (!source.score || !/^[\da-f]{64}$/.test(source.score)) throw musicError();
    return source.score;
  }
  if (drafts.some(d => /^\s*rescore\s/im.test(d.text))) return source.alignment;
}

async function sha256(source: string) {
  const bytes = new TextEncoder().encode(source);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}

export function rehearsal(text: string, pos: PlanPosition, focus?: Rehearsal['focus']): Rehearsal {
  const { cue, layer, fixture } = pos;
  if (![cue, layer, fixture].every(Number.isSafeInteger) || cue < 0 || layer < 0 || fixture < -1)
    throw Error('Invalid saved selection.');
  const clean: Rehearsal = { text: text ? planSteps(text).join('\n') : '', pos: { cue, layer, fixture } };
  if (focus) {
    const { first, ids } = focus;
    if (!Array.isArray(ids) || !ids.length || ids.length > 512 || !ids.includes(first) ||
        ids.some((i, n) => !Number.isInteger(i) || i < 0 || i >= 512 || (n > 0 && ids[n - 1] >= i)))
      throw Error('Invalid lighting selection.');
    clean.focus = { first, ids: [...ids] };
  }
  return clean;
}

function readDraft(data: Rehearsal) {
  if (typeof data.text !== 'string' || data.text.length > maxSteps * (maxCommand + 1))
    throw Error('Invalid saved steps.');
  return rehearsal(data.text, data.pos, data.focus);
}

export function checkAnchor(show: Show, pos: PlanPosition) {
  if (!show.cues[pos.cue]?.layers[pos.layer] || (pos.fixture !== -1 && !show.fixtures[pos.fixture]))
    throw Error('The original cue, layer or fixture is unavailable.');
}

const sessionKey = (base: string) => 'open-ambilight/rehearsal/1/' + base;
function timeline(entry: SessionDraft) {
  return [entry.current, ...entry.past, ...entry.future];
}
export function writeRehearsal(base: string, value?: SessionDraft, source?: MusicSource) {
  if (!value) return sessionStorage.removeItem(sessionKey(base));
  const entry = {
    current: readDraft(value.current),
    past: value.past.slice(-historyLimit).map(readDraft),
    future: value.future.slice(-historyLimit).map(readDraft),
  };
  const score = musicBinding(timeline(entry), source);
  sessionStorage.setItem(sessionKey(base), JSON.stringify({ ...entry, score }));
}
export function readRehearsal(base: string, source?: MusicSource): SessionDraft | undefined {
  const raw = sessionStorage.getItem(sessionKey(base));
  if (!raw) return;
  const entry: SessionDraft & { score?: string } = JSON.parse(raw);
  if (![entry.past, entry.future].every(rows => Array.isArray(rows) && rows.length <= historyLimit))
    throw Error('Invalid draft history.');
  const value = { current: readDraft(entry.current), past: entry.past.map(readDraft), future: entry.future.map(readDraft) };
  if (musicBinding(timeline(value), source) !== entry.score) throw musicError();
  return value;
}

export function readVersion(item: Version, project: string): Version {
  if (item.project !== project || typeof item.base !== 'string' || !/^[\da-f]{64}$/.test(item.base) ||
      typeof item.name !== 'string' || !item.name.trim() || item.name.length > 48 ||
      !Number.isSafeInteger(item.created) || !Number.isInteger(item.cue) || item.cue < 0 || item.cue >= 512 ||
      !Number.isFinite(item.time) || item.time < 0 || !item.draft.text ||
      !Array.isArray(item.colors) || item.colors.length > 6 ||
      !item.colors.every(c => typeof c === 'string' && /^#[\da-f]{6}$/i.test(c)))
    throw Error('Invalid rehearsal version.');
  const { base, name, created, colors, cue, time } = item;
  const value: Version = { project, base, name: name.trim(), created, colors, cue, time, draft: readDraft(item.draft) };
  if (typeof item.score === 'string' && /^[\da-f]{64}$/.test(item.score)) value.score = item.score;
  if (item.look) {
    const { level, motion, width } = item.look;
    if ([level, motion, width].every(n => Number.isFinite(n) && n >= 0 && n <= 100))
      value.look = { level, motion, width };
  }
  return value;
}

// A store apart from the project autosave quota. A unique key and add()
// prevent two editors from silently overwriting the same version.
const store = 'versions';
async function transaction<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('open-ambilight/studio-rehearsals', 1);
    open.onupgradeneeded = () => {
      const data = open.result.createObjectStore(store, { keyPath: ['project', 'base', 'name'] });
      data.createIndex('byProject', 'project');
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = run(tx.objectStore(store));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? request.error);
    });
  } finally {
    db.close();
  }
}

export function saveVersions(items: Version[]) {
  // add() is intentional. If another window claims a name during an
  // import, IndexedDB aborts the whole batch rather than replacing it.
  if (!items.length) throw Error('Choose at least one version.');
  const values = items.map(item => readVersion(item, items[0].project));
  return transaction('readwrite', data => values.map(value => data.add(value)).at(-1)!);
}
export function removeVersion(item: Version) {
  return transaction('readwrite', data => {
    // A second tab may have deleted and reused this name since the list
    // opened. Check the version and remove it within a single transaction.
    const key = [item.project, item.base, item.name];
    const get = data.get(key);
    get.onsuccess = () => {
      const current = get.result as Version | undefined;
      if (!current) return;
      if (current.score !== item.score || current.created !== item.created || JSON.stringify(current.draft) !== JSON.stringify(item.draft))
        return data.transaction.abort();
      data.delete(key);
    };
    return get;
  });
}
export async function readVersions(project: string) {
  const rows = await transaction('readonly', data => data.index('byProject').getAll(project));
  const result: Version[] = [];
  for (const row of rows) {
    try { result.push(readVersion(row, project)); } catch { /* Isolate a damaged record. */ }
  }
  return result.sort((a, b) => b.created - a.created);
}

// Portable bundles omit the local project key, thumbnails and preview state.
// Recompute presentation and validation from the destination's show. Require
// the exact file IDs here, even when a demo has generated fresh copies.
const format = 'open-ambilight/rehearsal-versions/1';
const scoredFormat = 'open-ambilight/rehearsal-versions/2';
export const packetLimit = 2 * 1024 * 1024;
type Portable = Pick<Version, 'name' | 'draft' | 'created'>;
type TransferSource = MusicSource & { source: string; portable: string; legacyPortable?: string };

// A native save pools repeated GDTF declarations. Reopening appends their
// fidelity field after the inline mode. Follow that exact storage rule only
// when the key can move. Leave unique modes and every other key in order.
function transferLayout(show: Show) {
  if (!show.fixtures.some(({ personality: p }) => p?.fidelity && Object.keys(p).at(-1) !== 'fidelity'))
    return show;
  const packed = JSON.parse(serializeNative(show));
  return packed.fixtureDeclarations ? expandDeclarations(packed) : show;
}

// Chrome and the offline player can differ by one floating-point step
// when computing a built-in motion curve. Preserve the exact hash for
// existing files, plus a second digest stable across math libraries.
// Only fractional values in the digest are rounded. Commands and show
// data keep their full precision, and IDs, channels and order stay exact.
function portableHash(show: Show, map?: SongMap) {
  const rounded = JSON.stringify(['transfer', show, map?.moments, map?.profile], (_, value) =>
    typeof value === 'number' && !Number.isInteger(value) ? Number(value.toPrecision(12)) : value);
  return sha256(rounded);
}

export async function transferSource(show: Show, map?: SongMap): Promise<TransferSource> {
  const layout = transferLayout(show);
  const [identity, portable, legacyPortable] = await Promise.all([
    rehearsalSources('transfer', show, map), portableHash(layout, map),
    // Earlier packets rounded the original in-memory key order. Keep this
    // fallback local to the reader so the wire format remains unchanged.
    layout === show ? undefined : portableHash(show, map),
  ]);
  const { base: source, ...music } = identity;
  return { source, portable, ...music, ...(legacyPortable && { legacyPortable }) };
}

export function exportVersions(identity: TransferSource, items: Version[]) {
  const { source, portable } = identity;
  const versions = items.map(v => {
    const { name, draft, created } = readVersion(v, items[0].project);
    if (v.base !== items[0].base) throw Error('Choose versions from one show.');
    if (v.score !== undefined && musicBinding([draft], identity) !== v.score) throw musicError();
    return { name, draft, created };
  });
  const score = musicBinding(versions.map(v => v.draft), identity);
  const text = JSON.stringify({ format: score ? scoredFormat : format, source, portable, score, versions }, null, 2);
  if (!versions.length || versions.length > 128 || new TextEncoder().encode(text).length > packetLimit)
    throw Error('Use up to 128 versions and 2 MiB per transfer.');
  return text;
}

export function importVersions(text: string, identity: TransferSource): Portable[] {
  const { source, portable, legacyPortable } = identity;
  if (text.length > packetLimit || new TextEncoder().encode(text).length > packetLimit)
    throw Error('Version files can be up to 2 MiB.');
  const packet = JSON.parse(text);
  if ((packet?.format !== format && packet?.format !== scoredFormat) || !Array.isArray(packet.versions) || !packet.versions.length ||
      packet.versions.length > 128) throw Error('Choose a Studio versions file.');
  if (packet.source !== source && (!portable || packet.portable !== portable) &&
      (!legacyPortable || packet.portable !== legacyPortable))
    throw Error('Different source show. Open the original show and matching analysis first.');
  const names = new Set<string>();
  const versions: Portable[] = packet.versions.map(({ name, draft, created }: Portable) => {
    if (typeof name !== 'string' || !name.trim() || name.length > 48 || name !== name.trim() ||
        names.has(name) || !Number.isSafeInteger(created) || created < 0 || !draft?.text)
      throw Error('Check version names, times and steps.');
    names.add(name);
    return { name, created, draft: readDraft(draft) };
  });
  const score = musicBinding(versions.map(v => v.draft), identity);
  if (packet.score !== score || (score ? scoredFormat : format) !== packet.format) throw musicError();
  return versions;
}
