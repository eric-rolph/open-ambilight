import { afterEach, expect, it, vi } from 'vitest';
import { History, homeProject, showcaseWorkspace, storeKey } from '../history';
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

const festival = storeKey + '-home-festival';
const extended = storeKey + '-home-extended';
const showcase = storeKey + '-home-showcase';
const home = (view: string | null = null, resume = false) =>
  homeProject(view, resume, show => show.name === 'Prior festival');

const headline = (old = false, reopen = false) =>
  showcaseWorkspace(showcase, s => s.name === 'Legacy', old, reopen);

it('retains a compressed earlier show and order, even after editing and reopening either edition', () => {
  const values = new Map([[showcase + '-running-order', 'older order']]);
  storage(values, 10_000);
  const saved = saveWorkspace(showcase, JSON.stringify({name:'Legacy', notes:'x'.repeat(270000)}), storeKey);
  expect(saved.startsWith('oa-gzip-1:')).toBe(true);
  const next = showcase + '-headline';
  expect(headline()).toMatchObject({key:next, switchLabel:'Resume saved show'});
  expect(headline(false,true).key).toBe(showcase);
  values.set(next + '-running-order', 'new order');
  expect(headline(false,true).key).toBe(next);
  expect(headline(true)).toMatchObject({key:showcase, previous:true});
  expect(values.get(showcase)).toBe(saved);
  expect(values.get(showcase + '-running-order')).toBe('older order');
  values.set(showcase, '{"name":"Renamed original"}');
  values.set(next, '{"name":"Legacy"}');
  expect(headline().key).toBe(next);
  expect(headline(true).key).toBe(showcase);
});

it('does not move a current edit into a different slot if it later resembles a prior demo', () => {
  const values = new Map<string,string>();
  storage(values, 1000);
  expect(headline().key).toBe(showcase);
  values.set(showcase, '{"name":"Legacy"}');
  expect(headline()).toMatchObject({key:showcase, switchLabel:''});
});

it('can reopen an earlier show when the edition marker cannot be saved', () => {
  const values = new Map([[showcase, '{"name":"Legacy"}']]);
  storage(values, 0);
  expect(headline().key).toBe(showcase + '-headline');
  expect(headline(true).key).toBe(showcase);
  expect([...values]).toEqual([[showcase, '{"name":"Legacy"}']]);
});

it('starts on the usual key and honors later edits even if the show is replaced', () => {
  const values = new Map<string,string>();
  storage(values, 5_000_000);
  expect(home()).toMatchObject({ key: storeKey, saved: false, switchLabel: '' });
  values.set(storeKey, JSON.stringify({ name: 'Prior festival' }));
  expect(home().key).toBe(storeKey);
});

it('leaves a custom project or edited Showcase on the current homepage', () => {
  for (const name of ['Graduation', 'Edited Showcase']) {
    const values = new Map([[festival, JSON.stringify({ name })]]);
    storage(values, 5_000_000);
    expect(home()).toMatchObject({ key: festival, saved: false, switchLabel: '' });
  }
});

it('recognizes a compressed prior festival in the original Studio workspace without replacing its set', () => {
  const values = new Map([[storeKey + '-festival-slot', storeKey], [storeKey + '-running-order', 'act 2']]);
  storage(values, 10_000);
  const saved = saveWorkspace(storeKey, JSON.stringify({ name: 'Prior festival', data: 'x'.repeat(270000) }), storeKey);
  expect(saved.startsWith('oa-gzip-1:')).toBe(true);
  expect(home()).toMatchObject({ key: showcase, destination: './?show=workspace' });
  expect(home('workspace')).toMatchObject({ key: storeKey, saved: true, destination: './' });
  expect(home(null, true).key).toBe(storeKey);
  values.set(showcase, '{"name":"My version"}');
  expect(home(null, true).key).toBe(showcase);
  expect(values.get(storeKey)).toBe(saved);
  expect(values.get(storeKey + '-running-order')).toBe('act 2');
});

it('keeps all three older workspaces reachable after upgrading the festival demo', () => {
  const prior = JSON.stringify({ name: 'Prior festival' });
  const values = new Map([[festival, prior], [extended, '{}'], [storeKey, '{}']]);
  storage(values, 1000);
  expect(home()).toMatchObject({key: showcase, destination:'./?show=workspace-festival',
    olderWorkspace:true, olderExtended:true});
  expect(home('workspace-festival').key).toBe(festival);
  expect(home('workspace-extended').key).toBe(extended);
  expect(home('workspace').key).toBe(storeKey);
  expect(values.get(festival)).toBe(prior);
});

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
