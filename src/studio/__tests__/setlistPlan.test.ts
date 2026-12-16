import { afterEach, describe, expect, it, vi } from 'vitest';
import { kelvinToHex } from '../../driver/protocol';
import { makeExecutor } from '../executorDesign';
import { linkLayer, makeEntry } from '../library';
import { createShow } from '../presets';
import { inks } from '../revision';
import { createSetItem, emptySet, maxSetItems, validateSet } from '../setlist';
import { buildSetPlan, suggestSetPlan } from '../setlistPlan';
import { stories, storySteps } from '../setStories';
import { sceneNames } from '../score';

function set() {
  const list = emptySet();
  list.items = ['Opening', 'Long night', 'Last dance'].map((name, i) => {
    const show = createShow('arena');
    show.name = 'Private show title';
    show.bpm = 110 + i;
    show.cues[0].notes = 'PRIVATE cue';
    const layer = show.cues[0].layers[0];
    const entry = makeEntry(show, 'color', 'North Sea', layer);
    show.library = [entry];
    if (i !== 1) show.library.unshift(makeEntry(show, 'beam', 'North Sea', layer));
    linkLayer(layer, entry);
    show.executors = [makeExecutor(4, [show.cues[0]])];
    show.take = [{ at: 0, executor: show.executors[0].id, action: 'go' }];
    const item = createSetItem(show, i === 0 ? 'file' : i === 1 ? 'demo' : 'clock');
    item.name = name;
    item.notes = 'PRIVATE note';
    item.offset = 0.125;
    if (i === 0) item.file = { name: 'PRIVATE.wav', size: 123456789 };
    return item;
  });
  return list;
}

describe('Set list planning', () => {
  it('attributes palette edits to the assistant across cue and playback links and refuses protected edits atomically', () => {
    const base = set();
    const command = 'song all palette "North Sea" color #abcdef';
    const protectedLayer = base.items[2].show.executors![0].steps[0].layers[0];
    protectedLayer.program = { pinned: ['colors'] };
    const saved = structuredClone(base);
    expect(() => buildSetPlan(base, command)).toThrow(/Song 3.*Protected colors/);
    expect(base).toEqual(saved);
    delete protectedLayer.program;
    const draft = buildSetPlan(base, command);
    for (const { show } of draft.list.items) {
      expect(show.cues[0].layers[0].program?.fields?.colors).toBe('assistant');
      expect(show.executors![0].steps[0].layers[0].program?.fields?.colors).toBe('assistant');
    }
  });
  it('credits only net changes in one set list draft', () => {
    const base = set();
    const cue = base.items[0].show.cues[0];
    cue.fade = 0.6;
    cue.program = { fields: { fade: 'director' } };
    const undo = 'song 1 cue 1 fade 0.37\nsong 1 cue 1 fade 0.6';
    expect(() => buildSetPlan(base, undo)).toThrow(/unchanged/);
    const { list, moments } = buildSetPlan(base, undo + '\nsong 1 cue 2 fade 0.37');
    expect(list.items[0].show.cues[0]).toEqual(cue);
    expect(moments).toEqual([{ song: base.items[0].id, cue: 1 }]);
    expect(list.items[0].show.cues[1].program?.fields?.fade).toBe('assistant');
    const duplicate = buildSetPlan(base, 'song 1 cue 1 fade 0.37\nsong 1 duplicate\nsong 1 cue 1 fade 0.6');
    expect(duplicate.list.items[0].show.cues[0].program).toEqual(cue.program);
    expect(duplicate.list.items[1].show.cues[0].program?.fields?.fade).toBe('assistant');
  });
  it('drafts stack rules for matching sections and leaves the set transport and saved shows alone', () => {
    const base = set();
    base.items[1].show.cues[3].name = 'Spoken bridge';
    const prior = structuredClone(base);
    const { list, moments } = buildSetPlan(base, 'song all cue drop trigger hit kick 65%');
    expect(moments).toEqual([0, 2].map((i) => ({ song: base.items[i].id, cue: 3 })));
    expect(list.items[1]).toEqual(base.items[1]);
    for (const i of [0, 2]) {
      expect(list.items[i].show.cues[3].trigger).toEqual({ kind: 'hit', signal: 'kick', value: 65 });
      expect(list.items[i].show.take).toEqual(base.items[i].show.take);
      expect(list.items[i].end).toBe(base.items[i].end);
    }
    const restored = structuredClone(base);
    for (const i of [0, 2]) restored.items[i].show.cues[3].program = { fields: { trigger: 'assistant' } };
    expect(buildSetPlan(list, 'song 1,3 cue 4 trigger go').list).toEqual(restored);
    const draft = buildSetPlan(base, 'song 2 cue 2-3 trigger time 3.5\nsong 3 cue 4 trigger follow 0');
    expect(draft.moments).toHaveLength(3);
    expect(base).toEqual(prior);
    for (const action of ['current trigger time 2', '2 go', '2 trigger hit kick 200%', '2 trigger go now'])
      expect(() => buildSetPlan(base, 'song 1 cue 3 trigger beats 4\nsong all cue ' + action)).toThrow();
  });

  it.each(stories.map((story, i) => [story.name, i] as const))(
    'previews every section of %s and keeps the original times',
    (_name, i) => {
      const base = set();
      const show = base.items[0].show;
      show.cues.push({ ...structuredClone(show.cues[0]), time: 116, id: 'outro' });
      Object.values(sceneNames).forEach((scene, i) => (show.cues[i].name = scene));
      const steps = storySteps(base, i);
      expect(steps.split('\n')).toHaveLength(8);
      const { list, moments } = buildSetPlan(base, steps);
      expect(moments.filter((m) => m.song === base.items[0].id)).toHaveLength(8);
      expect(list.items[0].show.cues.map((c) => c.time)).toEqual(show.cues.map((c) => c.time));
      expect(list.items[0].show.fixtures).toEqual(show.fixtures);
    },
  );
  it('follows musical sections at different times and reports songs with no matching section', () => {
    const base = set();
    base.items[1].show.cues[3].name = 'Spoken bridge';
    base.items[2].show.cues[3].time = 52;
    base.items[2].show.cues[3].name = 'Burst';
    base.items[2].show.cues[3].notes = 'Drop · Full release';
    const { list, steps, moments } = buildSetPlan(
      base,
      'song all cue drop layer lead violet and gold, opening fan, kick',
    );
    expect(steps[0]).toContain('no drop in 2');
    expect(moments).toEqual([0, 2].map((i) => ({ song: base.items[i].id, cue: 3 })));
    for (const i of [0, 2]) {
      const layer = list.items[i].show.cues[3].layers[0];
      expect(layer.colors).toEqual([inks.violet, inks.gold, inks.violet]);
      expect(layer.movement).toBe('canopy');
      expect(layer.signal).toBe('kickOnset');
    }
    expect(list.items[1]).toEqual(base.items[1]);
    expect(() => buildSetPlan(base, 'song all cue outro layer lead amber')).toThrow();
    expect(() => buildSetPlan(base, 'song all cue "Drop" layer lead amber')).toThrow();
    expect(() => buildSetPlan(base, 'song all cue drop layer "Missing" amber')).toThrow();
  });

  it('combines harmonies, playback speed, patterns and movement on distinct moments', () => {
    const { list } = buildSetPlan(
      set(),
      [
        'song all cue finale layer lead rainbow, tilt wave',
        'song all cue breakdown layer lead ice and navy, half speed',
        'song 3 cue 1 layer lead teal, triadic, pulse',
        'song all cue build layer lead 3200K, gobo petals, zoom 18',
      ].join('\n'),
    );
    expect(list.items[0].show.cues[6].layers[0].effect).toBe('rainbow');
    expect(list.items[0].show.cues[2].layers[0].gobo).toBe('petals');
    expect(list.items[2].show.cues[0].layers[0].effect).toBe('pulse');
  });
  it('keeps distinct edited cues attached to song identities after reordering', () => {
    const base = set();
    const { moments } = buildSetPlan(
      base,
      [
        'song 3 cue 2 fade 0.37',
        'song 3 move 1',
        'song 1 cue 2 fade 0.46',
        'song 2-3 cue 1 layer lead amber and teal',
      ].join('\n'),
    );
    expect(moments).toEqual([
      { song: base.items[2].id, cue: 1 },
      { song: base.items[0].id, cue: 0 },
      { song: base.items[1].id, cue: 0 },
    ]);
  });
  it('applies metadata and order edits against the updated list in one draft', () => {
    const base = set(),
      before = structuredClone(base);
    const lines = [
      'setlist name Late show',
      'song last move first',
      'song 2 swap 3',
      'song 2 skip',
      'song 1,3 end next',
      'song "Long night" restore',
      'song 3 name Closer',
      'song 2 notes Wait for final line',
      'song first clear notes',
    ];
    const { list, steps } = buildSetPlan(base, lines.join('\n'));
    expect(list.name).toBe('Late show');
    expect(list.items.map((i) => i.name)).toEqual(['Last dance', 'Long night', 'Closer']);
    expect(list.items.map((i) => i.end)).toEqual(['next', 'hold', 'next']);
    expect(list.items.every((i) => !i.skip)).toBe(true);
    expect(list.items.map((i) => i.notes)).toEqual(['', 'Wait for final line', 'PRIVATE note']);
    expect(list.items[2].show).toEqual(before.items[0].show);
    expect(list.items[2].show).not.toBe(base.items[0].show);
    expect(steps).toHaveLength(lines.length);
    expect(steps[1]).toContain('position 1');
    expect(validateSet(list)).toBe(list);
    expect(base).toEqual(before);
  });

  it('duplicates local file metadata without aliasing any cue, palette, playback or file object', () => {
    const base = set();
    const { list } = buildSetPlan(
      base,
      'song 1 duplicate as Encore\nsong 2 palette "North Sea" color violet\nsong 2 skip',
    );
    const [a, b] = list.items;
    expect(b.name).toBe('Encore');
    expect(b.id).not.toBe(a.id);
    expect(b.skip).toBe(true);
    expect(b.audio).toBe('file');
    expect(b.offset).toBe(a.offset);
    expect(b.file).toEqual(a.file);
    expect(b.file).not.toBe(a.file);
    expect(b.show.cues[0].layers[0].colors[0]).toBe(inks.violet);
    expect(b.show.executors![0].steps[0].layers[0].colors[0]).toBe(inks.violet);
    expect(b.show.take).toEqual(a.show.take);
    expect(a).toEqual(base.items[0]);
  });

  it('resolves color masters by name in each library, including skipped songs, and keeps local overlays independent', () => {
    const base = set();
    base.items[1].skip = true;
    const speed = base.items[1].show.cues[0].layers[0].speed;
    const { list, steps } = buildSetPlan(
      base,
      [
        'song all palette "north sea" color teal and amber',
        'song 2 cue 1 layer 1 3200K, half speed',
        'song 1-2 bpm 110',
        'song 1,3 cue 2 fade 0.25',
      ].join('\n'),
    );
    expect(list.items.map((i) => i.show.bpm)).toEqual([110, 110, 112]);
    expect(list.items.map((i) => i.show.cues[1].fade)).toEqual([0.25, base.items[1].show.cues[1].fade, 0.25]);
    for (const item of list.items) {
      expect(item.show.library!.at(-1)!.values.colors).toEqual([inks.teal, inks.amber, inks.teal]);
      expect(item.show.executors![0].steps[0].layers[0].links?.color).toBe(item.show.library!.at(-1)!.id);
    }
    const layer = list.items[1].show.cues[0].layers[0];
    expect(layer.links?.color).toBeUndefined();
    expect(layer.speed).toBeCloseTo(speed / 2);
    expect(layer.colors[0]).toBe(kelvinToHex(3200));
    expect(steps[1]).toContain('detach 1 palette link');
    expect(steps[2]).toContain('1 changed');
  });

  it('rejects missing and ambiguous names and leaves the input intact on a late error', () => {
    const base = set();
    base.items[1].name = 'Opening';
    base.items[2].show.library!.at(-1)!.name = 'Ocean';
    const before = structuredClone(base);
    expect(() => buildSetPlan(base, 'song "Opening" skip')).toThrow(/unique/);
    expect(() => buildSetPlan(base, 'song 2 skip\nsong all palette "North Sea" color ice')).toThrow(
      /Step 2.*Song 3.*No color palette/,
    );
    expect(base).toEqual(before);
  });

  it('limits song count and rejects no-op drafts', () => {
    const base = set();
    expect(() => buildSetPlan(base, 'song 1 skip\nsong 1 restore')).toThrow(/unchanged/);
    const small = createShow('strip120');
    base.items = Array.from({ length: maxSetItems }, () => createSetItem(small));
    expect(() => buildSetPlan(base, 'song last duplicate')).toThrow(/full/);
  });

  it.each([
    'song 0 skip',
    'song 2-1 restore',
    'song 4 skip',
    'song all move 1',
    'song 1 duplicate; song 1 skip',
    'song 1 remove',
    'song 2 play',
    'song 2 offset -1',
    'song 1 cue 2 layer 1 move',
    'song 1 cue current layer lead violet',
    'song all cue 1 layer 1 blue, effect unknown',
    'song all cue 1 layer 1 blue, fixtures 1',
    'song all cue 1 layer 1 remove',
    'song all cue 1 layer 1 target floor',
    'song 1 cue 1 layer 1 999K',
    'song 3 cue 2 layer lead 15000K',
    'song all palette "North Sea" remove',
    'song all rig auto',
    'song all desk song',
    'song 1 executor 4 go',
    'song all master 100%',
    'song 2 start arena',
    'song all fixtures 1 remove',
    'song 1 bpm 300',
    'song 3 end play',
    'song 1 skip\nsong all end next\nplay next',
    'song 1 name X\u2028song 1 skip',
  ])('blocks malformed, out-of-scope or control requests · %s', (line) => {
    const base = set(),
      before = structuredClone(base);
    expect(() => buildSetPlan(base, line)).toThrow();
    expect(base).toEqual(before);
  });
});

afterEach(() => vi.unstubAllGlobals());
function mock(reply: unknown) {
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json(reply));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
  return request;
}

describe('Local AI set list drafts', () => {
  it('constrains local context, omits notes, filenames and IDs and returns lines without applying', async () => {
    const base = set(),
      before = structuredClone(base);
    const request = mock({ commands: ['song 1 move last', 'song 2 skip'] });
    const controller = new AbortController();
    expect(await suggestSetPlan(base, 'Move the first song last then skip song 2', controller.signal)).toBe(
      'song 1 move last\nsong 2 skip',
    );
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0],
      body = JSON.parse(String(init.body));
    expect(url).toBe('http://127.0.0.1:5193/api/direct');
    expect(body.task).toBe('plan');
    expect(body.context).toMatch(/^Setlist v1\n/);
    expect(body.context.length).toBeLessThanOrEqual(6000);
    expect(JSON.parse(body.context.split('\n')[1])).toEqual({
      count: 3,
      names: base.items.map((i) => i.name),
      palettes: ['North Sea'],
    });
    expect(body.context).not.toMatch(/private|123456789|take|file|notes/i);
    expect(body.context).not.toContain(base.items[0].id);
    expect(base).toEqual(before);
    controller.abort();
    await expect(suggestSetPlan(base, 'Skip song 1', controller.signal)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it.each([
    { commands: ['song 1 skip\nsong all end next'] },
    { commands: ['song all executor 1 go'] },
    { commands: ['song 2 skip', 'play song 2'] },
    { commands: ['song 1 skip'], other: true },
    { commands: Array(25).fill('song 1 skip') },
    { commands: ['song 5 skip'] },
  ])('validates untrusted model output %#', async (reply) => {
    mock(reply);
    await expect(suggestSetPlan(set(), 'Skip song 1', new AbortController().signal)).rejects.toThrow();
  });
});
