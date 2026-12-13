import { afterEach, describe, it, expect, vi } from 'vitest';
import { createShow } from '../presets';
import { createSetItem, emptySet, parseSet } from '../setlist';
import { readSet, writeSet } from '../setlistStore';

afterEach(() => vi.unstubAllGlobals());

// Manual commits allow a slow transaction to be observed without relying on
// timing. A put does not update the database if the transaction aborts.
function storage() {
  const saved = new Map<string, string>();
  const close = vi.fn(),
    createObjectStore = vi.fn();
  const writes: { key: string; text: string; commit: () => void; abort: () => void }[] = [];
  const db = {
    objectStoreNames: { contains: () => createObjectStore.mock.calls.length > 0 },
    createObjectStore,
    close,
    transaction() {
      const tx = {
        error: undefined as Error | undefined,
        oncomplete: () => {},
        onabort: () => {},
        objectStore: () => ({
          get: (key: string) => {
            queueMicrotask(() => tx.oncomplete());
            return { result: saved.get(key) };
          },
          put: (text: string, key: string) => {
            writes.push({
              key,
              text,
              commit() {
                saved.set(key, text);
                tx.oncomplete();
              },
              abort() {
                tx.error = Error('Quota exceeded');
                tx.onabort();
              },
            });
          },
        }),
      };
      return tx;
    },
  };
  const open = vi.fn(() => {
    const request = { result: db, onupgradeneeded: () => {}, onsuccess: () => {} };
    queueMicrotask(() => {
      if (!createObjectStore.mock.calls.length) request.onupgradeneeded();
      request.onsuccess();
    });
    return request;
  });
  vi.stubGlobal('indexedDB', { open });
  const next = async (index: number) => {
    for (let i = 0; i < 20 && !writes[index]; i++) await Promise.resolve();
    expect(writes[index]).toBeDefined();
    return writes[index];
  };
  return { saved, writes, close, next, open };
}

describe('IndexedDB set snapshots', () => {
  it('orders overlapping saves and a read per project, snapshots at invocation and waits for commit', async () => {
    const store = storage();
    expect(await readSet('desk')).toBeUndefined();
    const list = emptySet();
    list.items.push(createSetItem(createShow('strip120')));
    const done = vi.fn();
    const a = writeSet('desk', list).then(done);
    list.items[0].name = 'Second';
    const b = writeSet('desk', list);
    list.items[0].name = 'Third';
    const read = readSet('desk');
    const first = await store.next(0);
    expect(parseSet(first.text).items[0].name).not.toBe('Second');
    expect(store.writes).toHaveLength(1);
    expect(done).not.toHaveBeenCalled();
    first.commit();
    await a;
    const second = await store.next(1);
    expect(parseSet(second.text).items[0].name).toBe('Second');
    second.commit();
    await b;
    const saved = await read;
    expect(saved!.items[0].name).toBe('Second');
    saved!.items[0].name = 'Changed';
    expect((await readSet('desk'))!.items[0].name).toBe('Second');
    expect(store.close).toHaveBeenCalledTimes(5);
  });
  it('allows other projects to commit during a blocked save and recovers the queue after a quota error', async () => {
    const store = storage();
    const first = writeSet('p1', emptySet());
    const retry = writeSet('p1', { ...emptySet(), name: 'Retry' });
    const independent = writeSet('p2', { ...emptySet(), name: 'Independent' });
    const firstTx = await store.next(0),
      otherTx = await store.next(1);
    expect(otherTx.key).toBe('p2');
    otherTx.commit();
    await independent;
    expect((await readSet('p2'))?.name).toBe('Independent');
    firstTx.abort();
    await expect(first).rejects.toThrow(/Quota/);
    expect(store.saved.has('p1')).toBe(false);
    (await store.next(2)).commit();
    await retry;
    expect((await readSet('p1'))?.name).toBe('Retry');
  });
  it('rejects corrupt restores and invalid overwrites before committing any data', async () => {
    const store = storage();
    store.saved.set('p', 'bad JSON');
    await expect(readSet('p')).rejects.toThrow();
    await expect(writeSet('p', { ...emptySet(), name: '' })).rejects.toThrow();
    expect(store.saved.get('p')).toBe('bad JSON');
    expect(store.open).toHaveBeenCalledTimes(1);
    vi.stubGlobal('indexedDB', undefined);
    await expect(readSet('p')).rejects.toThrow(/IndexedDB/);
  });
});
