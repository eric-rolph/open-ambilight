import type { Show } from './model';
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
  name: string;
  created: number;
  draft: Rehearsal;
  colors: string[];
  cue: number;
  time: number;
};
export const historyLimit = 24;

// New copies of built-in examples can generate fresh UUIDs. Normalize only
// declared object IDs and their references in factory shows. User files and
// Director snapshots always require exact IDs. Order, mask keys, patches,
// targeting and timings remain part of the digest.
export async function rehearsalBase(project: string, show: Show, map?: SongMap, factory = false) {
  const json = JSON.stringify([project, show, map?.moments, map?.profile]);
  const ids = new Map<string, number>();
  if (factory) {
    for (const match of json.matchAll(/"id":"([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})"/gi)) {
      if (!ids.has(match[1])) ids.set(match[1], ids.size);
    }
  }
  const source = ids.size ? json.replace(/"([\da-f-]{36})"/gi, (all, id) =>
    ids.has(id) ? '"\\u0000' + ids.get(id) + '"' : all) : json;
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
export function writeRehearsal(base: string, value?: SessionDraft) {
  if (!value) return sessionStorage.removeItem(sessionKey(base));
  sessionStorage.setItem(sessionKey(base), JSON.stringify({
    current: readDraft(value.current),
    past: value.past.slice(-historyLimit).map(readDraft),
    future: value.future.slice(-historyLimit).map(readDraft),
  }));
}
export function readRehearsal(base: string): SessionDraft | undefined {
  const raw = sessionStorage.getItem(sessionKey(base));
  if (!raw) return;
  const entry: SessionDraft = JSON.parse(raw);
  if (![entry.past, entry.future].every(rows => Array.isArray(rows) && rows.length <= historyLimit))
    throw Error('Invalid draft history.');
  return { current: readDraft(entry.current), past: entry.past.map(readDraft), future: entry.future.map(readDraft) };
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
  return { project, base, name: name.trim(), created, colors, cue, time, draft: readDraft(item.draft) };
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

export function saveVersion(item: Version) {
  const value = readVersion(item, item.project);
  return transaction('readwrite', data => data.add(value));
}
export function removeVersion(item: Version) {
  return transaction('readwrite', data => data.delete([item.project, item.base, item.name]));
}
export async function readVersions(project: string) {
  const rows = await transaction('readonly', data => data.index('byProject').getAll(project));
  const result: Version[] = [];
  for (const row of rows) {
    try { result.push(readVersion(row, project)); } catch { /* Isolate a damaged record. */ }
  }
  return result.sort((a, b) => b.created - a.created);
}
