import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileKey, identifyAudio, planRelink, reference, type AudioReference } from '../audioIdentity';
import { attached, filesForSet, retainSetFiles } from '../setRun';
import { createShow } from '../presets';
import { createSetItem, emptySet, parseSet, serializeSet, validateSet } from '../setlist';

vi.mock('../ui', () => ({}));

const file = (data = 'abc') => new File([data], 'take.wav', { lastModified: 100 });
const legacy = { name: 'take.wav', size: 3 };
function set(...refs: AudioReference[]) {
  const show = createShow('strip120');
  return { ...emptySet(), items: refs.map((ref) => ({ ...createSetItem(show, 'file'), file: ref })) };
}
const signal = () => new AbortController().signal;

afterEach(() => {
  filesForSet.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('setlist audio identity', () => {
  it('keeps equal-name, equal-byte and equal-date files distinct even in reversed selection order', async () => {
    const a = file(),
      b = file('ABC');
    const refs = await Promise.all([identifyAudio(a), identifyAudio(b)]);
    expect(refs[0]).toEqual({
      ...legacy,
      sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    });
    expect(fileKey(a)).not.toBe(fileKey(b));
    const saved = parseSet(serializeSet(set(...refs, refs[0])));
    const freshA = file(),
      freshB = file('ABC');
    const result = await planRelink(saved.items, [freshB, freshA], signal());
    expect(result).toMatchObject({ matched: 3, skipped: 0, upgraded: 0 });
    expect(result.staged.size).toBe(2);
    for (const [key, f] of result.staged) filesForSet.set(key, f);
    expect(attached(saved.items[0])).toBe(freshA);
    expect(attached(saved.items[1])).toBe(freshB);
    expect(attached(saved.items[2])).toBe(freshA);
    filesForSet.set(fileKey(refs[1]), freshA);
    expect(attached(saved.items[1])).toBeUndefined();
  });
  it('rejects a different fingerprint even if the name, size and length would match', async () => {
    const ref = await identifyAudio(file());
    const { items } = set(ref);
    const wrong = await planRelink(items, [file('xyz')], signal());
    expect(wrong).toMatchObject({ matched: 0, skipped: 1 });
    expect(wrong.staged.size).toBe(0);
    vi.stubGlobal('crypto', {});
    const unverifiable = await planRelink(items, [file()], signal());
    expect(unverifiable).toMatchObject({ matched: 0, skipped: 1 });
  });
  it('keeps local selections distinct without SubtleCrypto and prunes only files outside retained undo states', async () => {
    vi.stubGlobal('crypto', {});
    const a = file(),
      b = file('xyz');
    const ref = await identifyAudio(a),
      other = await identifyAudio(b);
    expect(ref.sha256).toBeUndefined();
    expect(ref.localId).not.toEqual(other.localId);
    expect(reference(a)).toEqual(ref);
    const list = parseSet(serializeSet(set(ref))),
      history = set(other);
    for (const f of [a, b]) filesForSet.set(fileKey(f), f);
    retainSetFiles(list, history);
    expect(attached(list.items[0])).toBe(a);
    expect(attached(history.items[0])).toBe(b);
    retainSetFiles(list);
    expect(filesForSet.size).toBe(1);
    expect(attached(history.items[0])).toBeUndefined();
    expect((await planRelink([list.items[0], history.items[0]], [file()], signal())).matched).toBe(0);
    const replacement = await planRelink(list.items, [file('xyz')], signal(), filesForSet);
    expect(replacement.staged.size).toBe(0);
    expect(replacement.items[0].file).toEqual(ref);
  });
  it('can still attach an explicitly chosen file when digest is denied, without inventing a hash', async () => {
    vi.stubGlobal('crypto', { subtle: { digest: vi.fn().mockRejectedValue(new Error('denied')) } });
    const target = file();
    const ref = await identifyAudio(target);
    expect(ref.localId).toBeTruthy();
    expect(ref.sha256).toBeUndefined();
    expect(fileKey(target)).toEqual(fileKey(ref));
  });
  it('upgrades a single unambiguous legacy file, skips duplicates and never infers by elimination', async () => {
    const target = set(legacy).items;
    const unique = await planRelink(target, [file()], signal());
    expect(unique).toMatchObject({ matched: 1, upgraded: 1 });
    expect(unique.items[0].file?.sha256).toHaveLength(64);
    expect(target[0].file).toEqual(legacy);
    const ambiguous = await planRelink(target, [file(), file('xyz')], signal());
    expect(ambiguous).toMatchObject({ matched: 0, skipped: 1 });
    const mixed = await planRelink([...target, ...unique.items], [file('xyz'), file()], signal());
    expect(mixed).toMatchObject({ matched: 1, upgraded: 0, skipped: 1 });
    expect(mixed.staged.size).toBe(1);
  });
  it('does not read irrelevant files or publish any partial results after cancellation', async () => {
    const a = file(),
      unwanted = new File(['xyz'], 'other.wav');
    const read = vi.spyOn(unwanted, 'arrayBuffer');
    const abort = new AbortController();
    vi.spyOn(a, 'arrayBuffer').mockImplementation(async () => {
      abort.abort();
      return new ArrayBuffer(3);
    });
    await expect(planRelink(set(legacy).items, [unwanted, a], abort.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(read).not.toHaveBeenCalled();
    expect(filesForSet.size).toBe(0);
  });
  it('rejects malformed or conflicting identity fields and tolerates older plain references', () => {
    expect(() => validateSet(set(legacy))).not.toThrow();
    for (const extra of [
      { sha256: 'a' },
      { sha256: 'g'.repeat(64) },
      { sha256: '0'.repeat(64), localId: 'a' },
      { localId: '../x' },
    ])
      expect(() => validateSet(set({ ...legacy, ...extra }))).toThrow(/fingerprint/);
  });
});
