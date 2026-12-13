import { describe, expect, it, vi } from 'vitest';
import { createShow, fixture, makeLayer } from '../presets';
import { applyPersonality } from '../personalities';
import { touringModes } from '../touring';
import { buildPatch } from '../patch';
import { preflight } from '../preflight';
import { makeExecutor } from '../executorDesign';
import { linkLayer, makeEntry } from '../library';

function simple() {
  const s = createShow('strip120');
  s.cues = [{ ...s.cues[0], layers: [makeLayer({ effect: 'solid', signal: 'off' })], fade: 0 }];
  s.master = s.levels.center = 1;
  return s;
}
const check = (s: ReturnType<typeof createShow>) => preflight(s, buildPatch(s.fixtures));

describe('offline show preflight', () => {
  it('flags first GO, interrupted fades and active audio dependencies only for the main live stack', () => {
    const s = createShow('arena');
    s.bpm = 120;
    s.cues[0].trigger = { kind: 'hit', signal: 'bass', value: 60 };
    s.cues[0].fade = s.cues[1].fade = s.cues[2].fade = s.cues[3].fade = 3;
    s.cues[1].trigger = { kind: 'beats', value: 4 };
    s.cues[2].trigger = { kind: 'time', value: 2 };
    s.cues[3].trigger = { kind: 'follow', value: 0 };
    s.cues[4].trigger = { kind: 'beats', value: 6 };
    s.cues[5].trigger = { kind: 'hit', signal: 'kick', value: 50 };
    s.executors = [makeExecutor(1, [s.cues[5]])];
    const items = check(s).filter((row) => row.title.includes('Live stack'));
    expect(items).toMatchObject([
      { severity: 'review', cueIndex: 0, title: 'First Live stack cue requires GO' },
      { severity: 'review', cueIndex: 1, detail: expect.stringContaining('#2, #3 can start') },
      { severity: 'review', cueIndex: 5, detail: expect.stringContaining('#6 with active audio') },
    ]);
    s.bpm = 60;
    expect(check(s).find((row) => row.title.includes('interrupts'))?.cueIndex).toBe(2);
  });

  it.each(['arena', 'theatre', 'strip120', 'amphitheatre', 'wall'])(
    'keeps %s unchanged, lists operator boundaries and produces no blocking issues',
    (fixtureSet) => {
      const s = createShow(fixtureSet);
      const before = JSON.stringify(s);
      const items = check(s);
      expect(items.filter((i) => i.severity === 'error')).toEqual([]);
      expect(items.some((i) => i.title === 'No lit cues found')).toBe(false);
      expect(items.some((i) => i.detail.includes('512 slots'))).toBe(true);
      expect(items.at(-1)?.title).toBe('Scope of this check');
      expect(JSON.stringify(s)).toEqual(before);
    },
  );
  it('groups overlaps, distinguishes muted mechanics and reports stale addresses', () => {
    const s = simple();
    const head = fixture('moving_head', 'truss', 0.4, 0.2, 0.4, { enabled: false });
    s.fixtures.push(head, applyPersonality(fixture('spot', 'truss'), touringModes()[0]));
    const issues = check(s);
    expect(issues[0]).toMatchObject({
      title: 'Overlapping DMX addresses',
      severity: 'error',
      fixtureIndex: 0,
    });
    expect(issues.find((i) => i.title.includes('Muted movers'))?.detail).toContain('#2, #3');
    expect(issues.find((i) => i.title === 'Generic fixture modes')?.fixtureIndex).toBe(1);
    const previous = buildPatch(s.fixtures);
    s.fixtures[0].dmxUniverse = 2;
    expect(preflight(s, previous)[0].title).toContain('out of date');
    expect(check(createShow('blank'))[0].severity).toBe('error');
  });
  it('respects explicit masks over group roles, including empty and partially missing masks', () => {
    const s = simple();
    const l = s.cues[0].layers[0];
    l.target = 'wings';
    expect(check(s).some((i) => i.title.startsWith('Missing group'))).toBe(true);
    l.mask = [s.fixtures[0].id];
    expect(check(s).some((i) => i.cueIndex !== undefined)).toBe(false);
    l.mask.push('missing');
    expect(check(s).some((i) => i.title.startsWith('Missing group'))).toBe(true);
    expect(check(s).some((i) => i.title.includes('No lit'))).toBe(false);
    l.mask = [];
    expect(check(s).some((i) => i.detail.includes('empty mask'))).toBe(true);
    expect(check(s).some((i) => i.title.includes('No lit'))).toBe(true);
    l.mask = [s.fixtures[0].id];
    s.levels.center = 0;
    expect(check(s).some((i) => i.title === 'Inactive layer targets')).toBe(true);
  });
  it('identifies slot and step for missing or inactive playback targets while honoring masks', () => {
    const s = simple();
    const x = makeExecutor(19, [s.cues[0], s.cues[0]]);
    s.executors = [x];
    const first = x.steps[0].layers[0],
      second = x.steps[1].layers[0];
    first.target = 'wings';
    second.mask = [];
    const reviews = () => check(s).filter((item) => item.title === 'Unreachable playback targets');
    expect(reviews()).toMatchObject([
      { severity: 'review', detail: expect.stringMatching(/Slot 19 .*Step 1 .*Missing group/) },
      { severity: 'review', detail: expect.stringMatching(/Slot 19 .*Step 2 .*empty mask/) },
    ]);
    first.mask = [s.fixtures[0].id];
    second.colors[0] = '#000000';
    expect(reviews()).toHaveLength(0);
    s.levels.center = 0;
    expect(reviews()).toMatchObject([{ detail: expect.stringContaining('Inactive targets') }]);
    first.level = 0;
    expect(reviews()).toHaveLength(0);
  });
  it('reports house paths only when motion is enabled on a reachable playback step', () => {
    const s = simple();
    const x = makeExecutor(7, s.cues);
    s.executors = [x];
    x.steps[0].layers[0].movement = 'canopy';
    const info = () => check(s).find((i) => i.title.includes('Playback house'));
    expect(info()).toBeUndefined();
    x.motion = true;
    expect(info()).toMatchObject({ severity: 'info', detail: expect.stringMatching(/Slot 7 .*Step 1/) });
    x.steps[0].layers[0].mask = [];
    expect(info()).toBeUndefined();
  });
  it.each(['point', 'beam', 'move'] as const)(
    'flags linked %s controls only on affected motion-off steps',
    (kind) => {
      const s = simple();
      const x = makeExecutor(9, [s.cues[0], s.cues[0]]);
      s.executors = [x];
      const first = x.steps[0].layers[0],
        second = x.steps[1].layers[0];
      const color = makeEntry(s, 'color', 'Ocean', first);
      const palette = makeEntry(s, kind, 'Key light', makeLayer({ zoom: 8, movement: 'circle' }));
      s.library = [color, palette];
      linkLayer(first, color);
      linkLayer(second, palette);
      linkLayer(s.cues[0].layers[0], palette);
      const original = structuredClone(s);
      const warnings = () => check(s).filter((i) => i.title === 'Playback motion is off');
      expect(warnings()).toMatchObject([
        { severity: 'review', detail: expect.stringMatching(/Slot 9 .*Step 2 .*Key light.*Drive movement/) },
      ]);
      expect(warnings()[0].detail).not.toContain(palette.id);
      expect(s).toEqual(original);
      second.enabled = false;
      expect(warnings()).toEqual([]);
      second.enabled = true;
      x.motion = true;
      expect(warnings()).toEqual([]);
    },
  );
  it('reviews shared points only on the winning layer, including moving playback steps', () => {
    const s = simple();
    const f = fixture('moving_head', 'truss', 0.2, 0.25, 0.7, { dmxUniverse: 2 });
    s.fixtures.push(f);
    const cue = s.cues[0],
      layer = cue.layers[0];
    layer.target = 'truss';
    layer.point = { x: 0.2, y: 0.1, depth: 0.3 };
    const issues = () =>
      check(s).filter(
        (i) => i.title === 'Unreachable focus point' || i.title === 'Individual focus takes precedence',
      );
    expect(issues()).toMatchObject([
      { severity: 'review', cueIndex: 0, detail: expect.stringContaining('#2') },
    ]);
    cue.layers.push(makeLayer({ mask: [f.id], movement: 'hold' }));
    expect(issues()).toEqual([]);
    cue.layers.pop();
    const x = makeExecutor(5, [cue, cue]);
    s.executors = [x];
    cue.focus[f.id] = { pan: 5, tilt: 10 };
    expect(issues()).toMatchObject([{ severity: 'info', cueIndex: 0 }]);
    x.motion = true;
    x.steps[1].focus[f.id] = { pan: 2, tilt: -10 };
    expect(issues()).toMatchObject([
      { severity: 'review', detail: expect.stringMatching(/Slot 5 .*Step 1/) },
      { severity: 'info', cueIndex: 0 },
      { severity: 'info', detail: expect.stringMatching(/Slot 5 .*Step 2/) },
    ]);
    layer.movement = 'canopy';
    expect(check(s).find((i) => i.title.includes('House path overrides'))).toMatchObject({
      severity: 'info',
      cueIndex: 0,
    });
    f.enabled = false;
    expect(issues()).toEqual([]);
  });
  it('reviews a bump still held at show end and honors a release at the final timestamp', () => {
    const s = simple();
    const x = makeExecutor(27, s.cues);
    s.executors = [x];
    s.take = [{ at: 2, executor: x.id, action: 'bump' }];
    const before = structuredClone(s);
    const held = () => check(s).find((i) => i.title.includes('Bump held'));
    expect(held()).toMatchObject({ severity: 'review', detail: expect.stringContaining('Slot 27') });
    expect(s).toEqual(before);
    s.take.push({ at: s.duration, executor: x.id, action: 'release' });
    expect(held()).toBeUndefined();
    s.take.push({ at: s.duration, executor: x.id, action: 'go' });
    expect(held()).toBeUndefined();
  });
  it('distinguishes no source, audio dependence and a dark cue with a clipped fade', () => {
    const s = simple();
    const cue = s.cues[0],
      l = cue.layers[0];
    l.colors[0] = '#000000';
    expect(check(s).some((i) => i.title.includes('No lit'))).toBe(true);
    l.colors[0] = '#113355';
    l.blend = 'multiply';
    expect(check(s).some((i) => i.title.includes('No lit'))).toBe(true);
    l.blend = 'normal';
    l.amount = 1;
    l.signal = 'bass';
    l.movement = 'canopy';
    const c2 = { ...cue, time: s.duration - 2, fade: 3, id: 'last', layers: [makeLayer({ enabled: false })] };
    s.cues.push(c2);
    const result = check(s);
    expect(result.some((i) => i.title.includes('Audio-dependent'))).toBe(true);
    expect(result.some((i) => i.title.includes('House movements'))).toBe(true);
    expect(result.find((i) => i.title.includes('without a light source'))?.cueIndex).toBe(1);
    expect(result.find((i) => i.title.includes('Fade extends'))?.cueIndex).toBe(1);
    c2.fade = 2;
    expect(check(s).some((i) => i.title.includes('Fade extends'))).toBe(false);
    s.master = 0;
    expect(check(s).some((i) => i.title.includes('Master'))).toBe(true);
  });
});

const panel = vi.hoisted(() => ({
  html: '',
  button: { onclick: undefined as undefined | (() => void) },
  save: vi.fn(),
}));
vi.mock('../ui', () => ({
  dialog: { querySelector: () => panel.button },
  open: (_: string, html: string) => {
    panel.html = html;
  },
  btn: (act: string) => '<button data-act="' + act + '">',
  esc: (s: string) => s.replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
  clock: () => '02:00',
  icon: () => '',
  download: panel.save,
}));
it('escapes content and exports every issue without recalling cues when locked', async () => {
  const { openPreflight } = await import('../preflightPanel');
  const s = simple();
  s.name = '<Rig>';
  s.cues[0].name = '<Cue>';
  s.cues[0].layers[0].target = 'floor';
  const patch = buildPatch(s.fixtures);
  openPreflight(s, patch);
  expect(panel.html).toContain('data-act="editCue:0"');
  expect(panel.html).toContain('data-act="patch"');
  expect(panel.html).not.toContain('<Cue>');
  expect(panel.html).toContain('&lt;Rig&gt;');
  openPreflight(s, patch, false);
  expect(panel.html).not.toContain('data-act=');
  panel.button.onclick!();
  expect(panel.save.mock.calls[0][1]).toContain('Missing group or mask target');
  expect(panel.save.mock.calls[0][1]).toContain('Scope of this check');
});
