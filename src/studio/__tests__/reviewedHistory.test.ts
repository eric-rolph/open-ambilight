import { afterEach, expect, it, vi } from 'vitest';
import { History, ReviewStorageError, type SnapshotSink } from '../history';
import { serializeAutosave } from '../fixtureStorage';
import { linkLayer, makeEntry } from '../library';
import { nightfallShowcase } from '../nightfallShowcase';
import { createShow } from '../presets';
import { fieldKept, fieldSource } from '../programFields';
import { workspaceJSON } from '../workspaceStorage';

afterEach(() => vi.unstubAllGlobals());
const denied = () => { throw new DOMException('Access revoked', 'SecurityError'); };
const full = () => { throw new DOMException('No room', 'QuotaExceededError'); };

function storage() {
  let stored: string | null = null;
  const getItem = vi.fn(() => stored);
  const setItem = vi.fn((_key: string, value: string) => { stored = value; });
  vi.stubGlobal('localStorage', { getItem, setItem });
  return { getItem, setItem, externalSave: (value: string) => { stored = value; } };
}

function withRedo() {
  const store = storage();
  const journal = vi.fn<SnapshotSink>();
  const h = new History(createShow('four'), 'show', journal);
  h.show.name = 'Operator';
  h.commit();
  h.show.name = 'Redo';
  h.commit();
  h.move(false);
  store.setItem.mockClear();
  journal.mockClear();
  return { ...store, h, journal, proposal: { ...h.show, name: 'Revision' } };
}

it.each(['read', 'write', 'quota'] as const)('keeps history and recovery intact on %s failure and accepts a retry', failure => {
  const { h, getItem, setItem, journal, proposal } = withRedo();
  const initial = h.show, baseline = getItem();
  if (failure === 'read') getItem.mockImplementationOnce(denied);
  if (failure === 'write') setItem.mockImplementationOnce(denied);
  if (failure === 'quota') setItem.mockImplementationOnce(full).mockImplementationOnce(full);
  expect(() => h.applyReviewed(proposal)).toThrow(ReviewStorageError);
  expect(h.show).toBe(initial);
  expect(serializeAutosave(h.show)).toBe(baseline);
  expect(getItem()).toBe(baseline);
  expect(h.changedElsewhere).toBe(false);
  expect(h.saved && h.undoable && h.redoable).toBe(true);
  expect(journal).not.toHaveBeenCalled();
  const applied = h.applyReviewed(proposal);
  expect(h.show).toBe(applied);
  expect(h.redoable).toBe(false);
  expect(journal).toHaveBeenCalledExactlyOnceWith(getItem(), applied, 'edit', true);
  h.move(false);
  expect(h.show).toEqual(initial);
  h.move(true);
  expect(h.show).toEqual(proposal);
});

it('keeps the unsaved flag and ordinary recovery copy until the previous edit can be saved', () => {
  const { h, getItem, setItem, journal } = withRedo();
  const baseline = getItem();
  setItem.mockImplementationOnce(denied).mockImplementationOnce(denied);
  h.show.name = 'Unsaved';
  h.commit();
  const unsaved = serializeAutosave(h.show);
  expect(h.saved).toBe(false);
  expect(() => h.applyReviewed(h.show)).toThrow(ReviewStorageError);
  expect(h.saved).toBe(false);
  expect(getItem()).toBe(baseline);
  h.applyReviewed(h.show);
  expect(h.saved).toBe(true);
  expect(getItem()).toBe(unsaved);
  expect(journal).toHaveBeenCalledExactlyOnceWith(unsaved, h.show, 'edit', false);
  h.move(false);
  expect(h.show.name).toBe('Operator');
});

it('rechecks the baseline before retrying a compressed save and even on a no-op', () => {
  const { h, getItem, setItem, externalSave, journal, proposal } = withRedo();
  setItem.mockImplementationOnce(() => { externalSave('newer'); full(); });
  expect(() => h.applyReviewed(proposal)).toThrow(/Another tab/);
  expect(() => h.applyReviewed(h.show)).toThrow(/Another tab/);
  expect(h.changedElsewhere).toBe(true);
  expect(h.show.name).toBe('Operator');
  expect(h.redoable).toBe(true);
  expect(getItem()).toBe('newer');
  expect(setItem).toHaveBeenCalledTimes(1);
  expect(journal).not.toHaveBeenCalled();
});

it('compares against the exact slot read at boot, including empty and unreadable workspaces', () => {
  const { getItem, setItem, externalSave } = storage();
  const show = createShow('four');
  const original = serializeAutosave(show);
  const next = { ...show, name: 'Review' };
  externalSave('changed during boot');
  for (const autosave of [original, null, undefined]) {
    const h = new History(show, 'show', undefined, { autosave });
    expect(() => h.applyReviewed(next)).toThrow(autosave === undefined ? /original autosave/ : /Another tab/);
    expect(h.undoable).toBe(false);
    expect(h.show).toBe(show);
  }
  expect(setItem).not.toHaveBeenCalled();
  expect(getItem()).toBe('changed during boot');
  externalSave(original);
  const h = new History(show, 'show', undefined, { autosave: original });
  expect(h.applyReviewed(next)).toEqual(next);
});

it('refuses unverified baselines, invalid candidates and unfinished edits before writing', () => {
  const { h, getItem, setItem, journal, proposal } = withRedo();
  getItem.mockImplementationOnce(denied);
  const unverified = new History(createShow('four'), 'show', journal);
  expect(() => unverified.applyReviewed(proposal)).toThrow(/original autosave/);
  expect(() => h.applyReviewed({ ...proposal, master: 2 })).toThrow();
  h.show.name = 'In progress';
  expect(() => h.applyReviewed(proposal)).toThrow(/current edit/);
  expect(h.show.name).toBe('In progress');
  expect(setItem).not.toHaveBeenCalled();
  expect(journal).not.toHaveBeenCalled();
  h.cancel();
  h.move(true);
  expect(h.show.name).toBe('Redo');
});

it('detaches and records edits only on a private copy of the reviewed proposal', () => {
  const { setItem } = storage();
  const s = createShow('four'), layer = s.cues[0].layers[0];
  const entry = makeEntry(s, 'color', 'Operator', layer);
  s.library = [entry];
  linkLayer(layer, entry);
  const h = new History(s);
  const library = structuredClone(s.library);
  library[0].values.colors = ['#123456', '#112233', '#334455'];
  const shared = { ...s, library };
  setItem.mockImplementationOnce(denied);
  expect(() => h.applyReviewed(shared, 'operator')).toThrow(ReviewStorageError);
  const applied = h.applyReviewed(shared, 'operator').cues[0].layers[0];
  expect(applied.links).toBeUndefined();
  expect(fieldSource(applied, 'links')).toBe('operator');
  expect(fieldKept(applied, 'links')).toBe(true);
  expect(layer.links?.color).toBe(entry.id);
  expect(fieldKept(layer, 'links')).toBe(false);
  h.move(false);
  expect(h.show).toEqual(s);
});

it('keeps a compressed Nightfall autosave as the exact baseline through undo and review', () => {
  const { setItem, getItem } = storage();
  const journal = vi.fn<SnapshotSink>();
  const h = new History(nightfallShowcase(), 'show', journal);
  const before = serializeAutosave(h.show);
  setItem.mockImplementationOnce(full);
  const saved = h.applyReviewed({ ...h.show, name: 'Tour' });
  expect(getItem()).toMatch(/^oa-gzip-1:/);
  expect(workspaceJSON(getItem()!)).toBe(serializeAutosave(saved));
  expect(h.changedElsewhere).toBe(false);
  expect(h.applyReviewed(saved)).toBe(saved);
  expect(journal).toHaveBeenCalledExactlyOnceWith(workspaceJSON(getItem()!), saved, 'edit', true);
  h.move(false);
  expect(serializeAutosave(h.show)).toBe(before);
  expect(h.applyReviewed(saved)).toEqual(saved);
});
