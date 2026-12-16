import { describe, expect, it, vi } from 'vitest';
import { createShow } from '../presets';
import { createSetItem, emptySet, parseSet, serializeSet, validateSet } from '../setlist';
import { setCompatibility } from '../setRig';
import { makeExecutor } from '../executorDesign';
import { freshTransfer, serializeTransfer } from '../tourData';
import { reviewSetTour } from '../tourSet';

function song(name: string) {
  const show = createShow('strip120');
  const [strip] = show.fixtures;
  show.cues[0].layers[0].mask = [strip.id];
  show.cues[1].trigger = { kind: 'beats', value: 16 };
  show.executors = [makeExecutor(5, show.cues.slice(0, 2))];
  show.take = [{ executor: show.executors[0].id, at: 1.5, action: 'go' }];
  const item = createSetItem(show, 'file');
  item.file = { name: 'Mix.wav', size: 14000, sha256: (name === 'Opening' ? '1' : '2').repeat(64) };
  item.name = name;
  item.notes = 'Follow stage manager';
  item.offset = 0.115;
  return item;
}
function project() {
  const a = song('Opening'),
    b = song('Finale'),
    spare = createSetItem(createShow('arena'), 'demo');
  a.end = 'next';
  b.show.bpm = 117;
  b.show.duration = 151;
  spare.skip = true;
  const list = validateSet({ ...emptySet(), items: [a, spare, b] });
  const destination = createShow('theatre');
  const t = freshTransfer(a.show, destination);
  const map = () => new File([serializeTransfer(a.show, t)], 'Tour-map.json');
  return { a, b, spare, list, t, map };
}
const signal = () => new AbortController().signal;
describe('saved rig maps across a set', () => {
  it('previews the actual exported file, preserves song order, timing, triggers and audio, and leaves skipped spare rigs untouched', async () => {
    const { list, map, a, b, spare, t } = project();
    const original = serializeSet(list);
    const progress = vi.fn();
    const draft = await reviewSetTour(list, map(), signal(), progress);
    expect(serializeSet(list)).toBe(original);
    expect(progress.mock.calls).toEqual([
      [1, 2],
      [2, 2],
    ]);
    expect(draft).toMatchObject({
      enabled: 2,
      skipped: 1,
      assigned: 36,
      fixtures: 36,
      matched: 1,
      sources: 1,
      cues: 14,
      playbacks: 2,
      selection: 'fixtures',
    });
    const loaded = parseSet(serializeSet(draft.list));
    expect(setCompatibility(loaded)).toBe('');
    expect(loaded.items[1]).toEqual(spare);
    expect(loaded.items.map((it) => it.id)).toEqual([a.id, spare.id, b.id]);
    for (const index of [0, 2]) {
      const { show, ...metadata } = loaded.items[index],
        { show: prior, ...before } = list.items[index];
      expect(metadata).toEqual(before);
      expect(show.bpm).toBe(prior.bpm);
      expect(show.duration).toBe(prior.duration);
      expect(show.cues.map(({ id, time, trigger, fade }) => [id, time, trigger, fade])).toEqual(
        prior.cues.map(({ id, time, trigger, fade }) => [id, time, trigger, fade]),
      );
      expect(show.take).toEqual(prior.take);
      expect(show.fixtures).toEqual(t.destination.fixtures);
      expect(show.cues[0].layers[0].mask).toEqual(show.fixtures.map((f) => f.id));
      expect(show.executors![0].steps[0].layers[0].mask).toEqual(show.fixtures.map((f) => f.id));
    }
    draft.list.items[0].show.fixtures[0].x = 0.9;
    expect(draft.list.items[2].show.fixtures[0].x).not.toBe(0.9);
    draft.list.items[0].file!.name = 'Replacement.wav';
    expect(a.file!.name).toBe('Mix.wav');
  });
  it('counts dropped masks and raw focus in both song and playback layers for review', async () => {
    const src = createShow('theatre');
    const first = src.fixtures[0].id;
    src.cues[0].focus = { [first]: { pan: 5, tilt: 30 } };
    src.cues[0].layers[0].mask = [first];
    src.executors = [makeExecutor(1, [src.cues[0]])];
    const t = freshTransfer(src, createShow('theatre'));
    t.rules.pins[first] = [];
    const list = { ...emptySet(), items: [createSetItem(src), createSetItem(src)] };
    const draft = await reviewSetTour(list, new Blob([serializeTransfer(src, t)]), signal());
    expect(draft.lostFocus).toBe(4);
    expect(draft.emptyLayers).toBeGreaterThanOrEqual(4);
    expect(draft.warnings.join(' ')).toContain('All enabled songs');
    expect(draft.list.items[0].show.cues[0].layers[0].mask).toEqual([]);
  });
  it('rejects a map atomically if a later song protects an instruction for an omitted fixture', async () => {
    const source = createShow('theatre');
    const id = source.fixtures[0].id;
    const transfer = freshTransfer(source, createShow('theatre'));
    transfer.rules.pins[id] = [];
    const list = { ...emptySet(), items: [createSetItem(source), createSetItem(source)] };
    list.items[1].show.cues[2].tracking = {
      [id]: { level: { kind: 'move', value: 0, protected: true, owner: 'operator' } },
    };
    const map = new Blob([serializeTransfer(source, transfer)]);
    const before = structuredClone(list);
    await expect(reviewSetTour(list, map, signal())).rejects.toThrow(/Song 2.*Cue 3.*protected.*Level/i);
    expect(list).toEqual(before);
  });

  it('rejects a mismatched later song atomically, then allows it as a skipped spare', async () => {
    const { list, b, map } = project();
    b.show.fixtures[0].x = 0.66;
    const before = structuredClone(list);
    await expect(reviewSetTour(list, map(), signal())).rejects.toThrow(/Song 3.*source plot changed/);
    expect(list).toEqual(before);
    b.skip = true;
    const draft = await reviewSetTour(list, map(), signal());
    expect(draft.list.items[2]).toEqual(b);
    expect(draft.enabled).toBe(1);
  });
  it('refuses invalid destination patches and inconsistent master levels without rewriting levels', async () => {
    const { list, t, map, b } = project();
    const good = map(),
      [one, two] = t.destination.fixtures;
    two.dmxChannel = one.dmxChannel;
    two.dmxUniverse = one.dmxUniverse;
    await expect(reviewSetTour(list, map(), signal())).rejects.toThrow(/destination patch/);
    b.show.master = 0.24;
    await expect(reviewSetTour(list, good, signal())).rejects.toThrow(/master/);
    expect(b.show.master).toBe(0.24);
  });
  it('refuses wrong file kinds, malformed or tampered maps, all skipped sets and all-empty exact maps', async () => {
    const { list, t, a, map } = project();
    for (const bad of [
      '{',
      'null',
      JSON.stringify(t.destination),
      JSON.stringify({ ...JSON.parse(await map().text()), aim: 'copy' }),
    ])
      await expect(reviewSetTour(list, new Blob([bad]), signal())).rejects.toThrow();
    const tooBig = new Blob();
    Object.defineProperty(tooBig, 'size', { value: 32 * 1024 * 1024 + 1 });
    await expect(reviewSetTour(list, tooBig, signal())).rejects.toThrow(/32 MiB/);
    t.rules.pins[a.show.fixtures[0].id] = [];
    await expect(reviewSetTour(list, map(), signal())).rejects.toThrow(/No fixtures matched/);
    for (const song of list.items) song.skip = true;
    await expect(reviewSetTour(list, map(), signal())).rejects.toThrow(/Enable/);
  });
  it('does not publish a draft if cancelled on a later song', async () => {
    const { list, map } = project();
    const controller = new AbortController();
    const before = structuredClone(list);
    await expect(
      reviewSetTour(list, map(), controller.signal, (n) => {
        if (n === 2) controller.abort();
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(list).toEqual(before);
  });
});
