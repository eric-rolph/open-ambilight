import { afterEach, expect, it, vi } from 'vitest';
import { History, storeKey } from '../history';
import { serializeNative } from '../fixtureStorage';
import { validateShow } from '../model';
import { nightfallShowcase } from '../nightfallShowcase';
import { saveWorkspace, workspaceJSON } from '../workspaceStorage';

afterEach(() => vi.unstubAllGlobals());

function storage(values: Map<string, string>, size: number) {
  vi.stubGlobal('localStorage', {
    get length() { return values.size; },
    key: (i: number) => [...values.keys()][i],
    getItem: (k: string) => values.get(k) ?? null,
    setItem(k: string, v: string) {
      if (v.length > size) throw new DOMException('No room', 'QuotaExceededError');
      values.set(k, v);
    },
  });
}

it('preserves native data, recovery, undo, redo and tab checks when an autosave needs a smaller slot', () => {
  const values = new Map<string, string>();
  storage(values, 210000);
  const snapshot = vi.fn();
  const h = new History(nightfallShowcase(), storeKey, snapshot);
  const original = serializeNative(h.show);
  h.show.name = 'Nightfall · 夜';
  h.commit();
  expect(h.saved).toBe(true);
  const stored = values.get(storeKey)!;
  expect(stored.length).toBeLessThan(210000);
  expect(h.changedElsewhere).toBe(false);
  expect(snapshot).toHaveBeenCalledWith(workspaceJSON(stored), h.show, 'edit', true);
  expect(serializeNative(validateShow(JSON.parse(workspaceJSON(stored))))).toBe(serializeNative(h.show));
  h.move(false);
  expect(serializeNative(h.show)).toBe(original);
  h.move(true);
  expect(h.show.name).toBe('Nightfall · 夜');
  values.set(storeKey, 'newer');
  expect(h.changedElsewhere).toBe(true);
});

it('reserves room for more mixes without pruning older projects or changing small saves', () => {
  const values = new Map([1, 2, 3, 4].map(i => [storeKey + '-' + i, 'old ' + i] as const));
  const before = [...values];
  storage(values, 5_000_000);
  const text = JSON.stringify({ test: '🎵'.repeat(150000) });
  const saved = saveWorkspace(storeKey, text, storeKey);
  expect(saved.length).toBeLessThan(text.length);
  expect(workspaceJSON(saved)).toBe(text);
  expect([...values].slice(0, 4)).toEqual(before);
  expect(() => workspaceJSON(saved.slice(0, -8))).toThrow();
  expect(workspaceJSON(saveWorkspace(storeKey, '{}', storeKey))).toBe('{}');
});

it('reports a full store and preserves the last save if even the fallback cannot fit', () => {
  const values = new Map([[storeKey, 'previous']]);
  storage(values, 1);
  expect(() => saveWorkspace(storeKey, 'x'.repeat(10000), storeKey)).toThrow(/No room/);
  expect(values.get(storeKey)).toBe('previous');
});
