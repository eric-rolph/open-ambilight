import { parseSet, serializeSet, type SetList } from './setlist';

const database = 'open-ambilight/studio-setlists';
const store = 'projects';
const pending = new Map<string, Promise<void>>();

// Queue reads as well as writes, so restoring a project immediately after
// saving sees the last committed version. A failure rejects its own caller
// without blocking a later retry for the same project.
function ordered<T>(key: string, operation: () => Promise<T>): Promise<T> {
  if (typeof key !== 'string' || !key.trim()) return Promise.reject(Error('Choose a set list project.'));
  const result = (pending.get(key) ?? Promise.resolve()).then(operation);
  const done = result
    .then(
      () => {},
      () => {},
    )
    .finally(() => {
      if (pending.get(key) === done) pending.delete(key);
    });
  pending.set(key, done);
  return result;
}

function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined')
      throw Error('Set list autosave needs IndexedDB. Export a local copy.');
    const request = indexedDB.open(database, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
    };
    request.onerror = () => reject(request.error ?? Error('Could not open set list storage.'));
    request.onblocked = () => {
      blocked = true;
      reject(Error('Close other Studio tabs and try saving the set list again.'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

async function transaction(key: string, text?: string): Promise<string | undefined> {
  const db = await connect();
  try {
    return await new Promise<string | undefined>((resolve, reject) => {
      const tx = db.transaction(store, text === undefined ? 'readonly' : 'readwrite');
      const data = tx.objectStore(store);
      // Resolve writes at commit, not request success. Quota errors can
      // still abort an apparently successful put.
      tx.onabort = () => reject(tx.error ?? Error('Set list storage transaction aborted.'));
      if (text === undefined) {
        const request = data.get(key);
        tx.oncomplete = () => resolve(request.result);
      } else {
        data.put(text, key);
        tx.oncomplete = () => resolve(undefined);
      }
    });
  } finally {
    db.close();
  }
}

export function readSet(key: string): Promise<SetList | undefined> {
  return ordered(key, async () => {
    const text = await transaction(key);
    return text === undefined ? undefined : parseSet(text);
  });
}
export async function writeSet(key: string, list: SetList): Promise<void> {
  // Snapshot synchronously before the caller can edit this draft again.
  // The portable representation excludes local files and runtime state.
  const text = serializeSet(list);
  await ordered(key, () => transaction(key, text));
}
