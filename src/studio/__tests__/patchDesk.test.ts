import { describe, expect, it, vi } from 'vitest';
import { balanceDemo } from '../balanceTools';
import { validateShow } from '../model';
import { buildPatch } from '../patch';
import {
  annotate,
  factory,
  forPackage,
  parsePatchCommands,
  patchContext,
  runPatchCommands,
  swapModes,
} from '../patchCommands';
import { address, makeSnapshot, modeName, packageDemo, patchChanges, start } from '../patchDesk';
import type { Personality } from '../personalities';
import { createShow, fixture } from '../presets';

const rivale = factory.find((p) => p.catalog === 'rivale-42')!;
const heads = () => createShow('arena').fixtures.slice(0, 4);
const route = 'patch 3.478 pack number gap 2 limit 3 together';

describe('Patch desk drafts', () => {
  it('counts UTF-8 bytes of fixed and replacement profiles before copying any channel maps', () => {
    const large: Personality = {
      ...rivale,
      catalog: undefined,
      channels: Array.from({ length: 512 }, (_, i) => ({
        name: '暖'.repeat(100) + i,
        role: i === 0 ? 'dimmer' : 'off',
      })),
    };
    const original = heads()[0];
    const installed = swapModes([original], [0], large)[0];
    const rows = Array.from({ length: 110 }, (_, i) => ({
      ...(i < 55 ? installed : original),
      id: 'fixture-' + i,
    }));
    const selected = rows.flatMap((_, i) => (i < 55 ? [] : [i]));
    // The incoming half fits alone. Existing mappings push it past the limit.
    const clone = vi.spyOn(globalThis, 'structuredClone');
    try {
      expect(() => swapModes(rows, selected, large)).toThrow(/16 MiB/);
      expect(clone).not.toHaveBeenCalled();
    } finally {
      clone.mockRestore();
    }
    expect(rows[55].personality).toBeUndefined();
    expect(rows[0].personality).toBe(installed.personality);
    // An existing profile being replaced must not count twice.
    const refit = swapModes(
      rows,
      rows.flatMap((_, i) => (i < 55 ? [i] : [])),
      large,
    );
    expect(refit[54].personality?.channels).toHaveLength(512);
  });

  it('adapts the festival demo while preserving the score, fixed addresses and existing mute states', () => {
    const { show } = balanceDemo();
    const selected = show.fixtures.flatMap((f, i) => (forPackage(f) ? [i] : []));
    expect(selected).toHaveLength(192);
    show.fixtures[selected[0]].enabled = false;
    const before = structuredClone(show);
    const result = packageDemo(show);
    const view = makeSnapshot(show.fixtures, result.fixtures);
    expect(validateShow(result)).toBe(result);
    expect(result.cues).toEqual(before.cues);
    expect(result.executors).toEqual(before.executors);
    expect(view.patch).toMatchObject({ valid: true, requiresReview: true, channels: 34752 });
    expect(view.patch.universes).toHaveLength(70);
    expect(view.atlas.totals.size).toBe(70);
    expect([...view.atlas.totals.values()].reduce((sum, n) => sum + n, 0)).toBe(view.patch.channels);
    expect(view.problems.size).toBe(0);
    expect(view.modified).toEqual(new Set(selected));
    expect(view.changes.filter((c) => c.label === 'State')).toEqual([]);
    const expected = { truss: 'rivale-42', wings: 'vl3600-49', floor: 'rogue-r2x-wash-15' };
    result.fixtures.forEach((f, i) => {
      const src = before.fixtures[i];
      if (!forPackage(src)) expect(f).toEqual(src);
      else {
        expect(f.personality?.catalog).toBe(expected[src.group as keyof typeof expected]);
        expect(f.id).toBe(src.id);
        expect(f.enabled).toBe(src.enabled);
      }
    });
    expect(show).toEqual(before);
  });

  it('leaves a strip-only demo untouched when no fixture can use the touring package', () => {
    const strip = createShow('strip120');
    const before = structuredClone(strip);
    expect(packageDemo(strip)).toEqual(before);
    expect(strip).toEqual(before);
  });

  it('flags overlapping mode-only drafts for review until repatched, retaining the mute and fixed addresses', () => {
    const rows = heads();
    const draft = runPatchCommands(rows, [0], 'mode rivale-42');
    const view = makeSnapshot(rows, draft);
    expect(view.patch.valid).toBe(false);
    expect(view.problems).toEqual(new Set([0, 1, 2, 3]));
    expect(view.atlas.totals.get(1)).toBe(42);
    expect(view.atlas.view(1).filter((slot) => slot.overlap)).toHaveLength(24);
    expect(view.changes.map((c) => c.label)).toEqual(['Mode', 'State']);
    const rerouted = runPatchCommands(draft, [0], 'patch 1.001 preserve address gap 0 limit 0 together');
    const repaired = makeSnapshot(rows, rerouted);
    expect(repaired.patch.valid).toBe(true);
    expect(repaired.modified).toEqual(new Set([0]));
    expect(rerouted[0].enabled).toBe(false);
    expect(start(rerouted[0])).toBe('1.033');
    expect(rerouted.slice(1)).toEqual(rows.slice(1));
  });

  it('maps all 120 RGB pixels and carries pixel numbering over an incomplete universe tail', () => {
    const rows = createShow('strip120').fixtures;
    const before = structuredClone(rows);
    const initial = makeSnapshot(rows, rows);
    expect(initial.atlas.totals.get(1)).toBe(360);
    expect(initial.atlas.view(1)[359]).toMatchObject({ index: 0, name: 'Pixel 120 · Blue', last: true });
    const next = runPatchCommands(rows, [0], 'patch 7.508 pack number gap 0 limit 0 together');
    const { atlas, patch, changes, search } = makeSnapshot(rows, next);
    expect(patch.valid).toBe(true);
    expect([...atlas.totals]).toEqual([
      [7, 3],
      [8, 357],
    ]);
    const a = atlas.view(7),
      b = atlas.view(8);
    expect(a).toHaveLength(512);
    expect(b).toHaveLength(512);
    expect(a[507]).toMatchObject({ first: true, name: 'Pixel 1 · Red' });
    expect(a[509]).toMatchObject({ last: true, name: 'Pixel 1 · Blue' });
    expect(a.slice(510).map((s) => s.index)).toEqual([-1, -1]);
    expect(b[0]).toMatchObject({ first: true, name: 'Pixel 2 · Red' });
    expect(b[356]).toMatchObject({ last: true, name: 'Pixel 120 · Blue' });
    expect(b[357].index).toBe(-1);
    expect(atlas.view(1).filter((s) => s.index === -1 && s.name === 'Free')).toHaveLength(512);
    expect(search[0]).toContain('7.508');
    expect(changes).toEqual([{ index: 0, label: 'Address', before: '1.001', after: '7.508' }]);
    expect(rows).toEqual(before);
  });

  it('counts overlapping slots once and marks only conflicted channels, even on disabled fixtures', () => {
    const rows = [
      fixture('moving_head', 'truss'),
      fixture('spot', 'wings', 0.2, 0.5, 0.2, { dmxChannel: 4, enabled: false }),
      fixture('spot', 'floor', 0.2, 0.5, 0.2, { dmxChannel: 6, profile: 'rgbw' }),
      fixture('spot', 'floor', 0.2, 0.5, 0.2, { dmxChannel: 512, profile: 'dimmer' }),
    ];
    const { patch, atlas, problems } = makeSnapshot(rows, rows);
    expect(patch.valid).toBe(false);
    expect(problems).toEqual(new Set([0, 1, 2]));
    expect(atlas.totals.get(1)).toBe(10);
    const slots = atlas.view(1);
    expect(slots.flatMap((s, i) => (s.overlap ? [i + 1] : []))).toEqual([4, 5, 6, 7, 8]);
    expect(slots[0]).toMatchObject({ first: true, name: 'Pan' });
    expect(slots[8]).toMatchObject({ index: 2, name: 'White', last: true });
    expect(slots[511]).toMatchObject({ index: 3, name: 'Dimmer', first: true, last: true });
    const repaired = runPatchCommands(rows, [1, 2], 'patch 1.001 holes number gap 0 limit 0 together');
    const view = makeSnapshot(rows, repaired);
    expect(view.problems.size).toBe(0);
    expect(view.atlas.totals.get(1)).toBe(16);
    expect(repaired.map(start)).toEqual(['1.001', '1.009', '1.012', '1.512']);
    expect(repaired[1].enabled).toBe(false);
  });

  it('applies the new footprint before placement regardless of command order and mutes all replacements', () => {
    const rows = heads();
    const before = structuredClone(rows);
    const commands = [
      route,
      'mode rivale-42',
      'label Key',
      'circuits FOH every 2',
      'focus Main mic',
      'watts 575',
      'cable 4.125',
    ];
    const next = runPatchCommands(rows, [2, 1, 0], commands.join('\r\n'));
    expect(runPatchCommands(rows, [2, 1, 0], commands.reverse().join('\n'))).toEqual(next);
    expect(next.map(start)).toEqual(['4.001', '4.045', '4.089', '1.025']);
    expect(next.map((f) => f.enabled)).toEqual([false, false, false, true]);
    expect(next[2]).toMatchObject({
      name: 'Key 01',
      circuit: 'FOH 01',
      focus: 'Main mic',
      watts: 575,
      cable: 4.125,
    });
    expect(next[0]).toMatchObject({ name: 'Key 03', circuit: 'FOH 02' });
    expect(next[0].personality).not.toBe(rivale);
    expect(next[0].personality).not.toBe(next[1].personality);
    expect(next[3]).toBe(rows[3]);
    const view = makeSnapshot(rows, next);
    expect(view.patch.valid).toBe(true);
    expect(view.modified).toEqual(new Set([0, 1, 2]));
    expect(view.search[2]).toContain('ayrton rivale profile');
    expect(view.search[2]).toContain('foh 01');
    expect(
      view.atlas
        .view(4)
        .slice(0, 42)
        .map((s) => s.name),
    ).toEqual(rivale.channels.map((ch) => ch.name));
    expect(view.changes).toContainEqual({ index: 2, label: 'State', before: 'Enabled', after: 'Muted' });
    expect(rows).toEqual(before);
  });

  it('shows mapping changes even when the mode label stays identical and ignores structural copies', () => {
    const rows = swapModes(heads(), [0], rivale);
    const next = structuredClone(rows);
    expect(patchChanges(rows, next).changes).toEqual([]);
    next[0].personality!.channels[0].name += ' reviewed';
    const diff = patchChanges(rows, next);
    expect(diff.modified).toEqual(new Set([0]));
    expect(diff.changes).toHaveLength(1);
    expect(diff.changes[0]).toMatchObject({ label: 'Mode', before: modeName(rows[0]) });
    expect(diff.changes[0].after).toContain('mapping changed');
    const strip = createShow('strip120').fixtures;
    const batten = runPatchCommands(strip, [0], 'mode x4-bar-20-88');
    expect(patchChanges(strip, batten).changes).toContainEqual({
      index: 0,
      label: 'Pixels',
      before: '120',
      after: '20',
    });
    expect(batten[0]).toMatchObject({ enabled: false, profile: 'rgbw', ledCount: 20, optic: 'batten' });
  });

  it('preserves a mute on explicit retention and limits the multi-model package to compatible generic heads', () => {
    const rows = heads();
    rows[0].enabled = false;
    const retained = swapModes(rows, [0, 1], 'package', true);
    expect(retained.map((f) => f.enabled)).toEqual([false, true, true, true]);
    expect(swapModes(rows, [0, 1], 'package').map((f) => f.enabled)).toEqual([false, false, true, true]);
    expect(annotate(rows, [1], { enabled: false }).map((f) => f.enabled)).toEqual([false, false, true, true]);
    expect(() => swapModes(retained, [0], 'package')).toThrow();
    expect(() => swapModes([fixture('moving_head', 'center')], [0], 'package')).toThrow();
    expect(() => swapModes(createShow('strip120').fixtures, [0], 'package')).toThrow();
  });

  it('sends only selected aggregate data and supported mode IDs to the proposal service', () => {
    const rows = heads();
    Object.assign(rows[0], {
      id: 'secret-id',
      name: 'secret-label',
      focus: 'secret-focus',
      circuit: 'secret-circuit',
    });
    rows[1].dmxChannel = 1;
    const context = patchContext(buildPatch(rows), [0, 2], 7, 65);
    const [header, data] = context.split('\n');
    expect(header).toBe('Patch v1');
    expect(JSON.parse(data)).toEqual({
      count: 2,
      universe: 7,
      channel: 65,
      universeCount: 1,
      conflicts: 1,
      groups: { truss: 2 },
      kinds: { moving_head: 2 },
      modes: factory.map((p) => p.catalog),
    });
    expect(context).not.toContain('secret');
  });
});

describe('Patch command constraints', () => {
  it('accepts boundary values and formats one-based channel numbers consistently', () => {
    expect([address(1, 1), address(8, 12), address(32768, 512)]).toEqual(['1.001', '8.012', '32768.512']);
    const parsed = parsePatchCommands(
      'patch 32768.512 preserve snake gap 511 limit 512 separate\ncircuits Up-stage every 8192\ncable 0\nwatts 100000',
    );
    expect(parsed.route).toEqual({
      universe: 32768,
      channel: 512,
      policy: 'preserve',
      order: 'snake',
      gap: 511,
      perUniverse: 512,
      separate: true,
    });
    expect(parsed.notes).toEqual({ circuit: 'Up-stage', every: 8192, cable: 0, watts: 100000 });
  });
  it('rejects invalid syntax, bounds, duplicate instructions, device commands and unsafe text', () => {
    for (const text of [
      '',
      ' ',
      'mode unknown',
      'mode __proto__',
      'mode package',
      'mode rivale-42\nmode rivale-42',
      'circuit A\ncircuits B every 2',
      'circuits A every 0',
      'circuits B every 8193',
      'label =1+2',
      'label <script>',
      'label ' + 'a'.repeat(65),
      'focus ' + 'x'.repeat(121),
      'watts -1',
      'cable Infinity',
      'watts 1e3',
      'cable 100000.001',
      'watts 2.1234',
      'select all',
      'enable',
      'enabled true',
      'unmute',
      'output artnet',
      'blackout off',
      'patch 1.001',
      ...['0.001', '1.000', '1.513', '32769.001', '3.1'].map((v) => route.replace('3.478', v)),
      route.replace('gap 2', 'gap 512'),
      route.replace('limit 3', 'limit 513'),
      route.replace('number', 'random'),
      route.replace('pack', 'auto'),
      route + '\n' + route,
      route + ' '.repeat(1601),
    ])
      expect(() => parsePatchCommands(text), text.slice(0, 70)).toThrow();
  });
  it('rejects invalid selections and bad rig notes without changing a row', () => {
    const rows = heads();
    const before = structuredClone(rows);
    for (const indices of [[], [-1], [0, 0], [0, 4], [1.5], [NaN]]) {
      expect(() => runPatchCommands(rows, indices, 'mode rivale-42')).toThrow();
    }
    for (const values of [
      { every: 2 },
      { circuit: 'Power', every: 0 },
      { watts: NaN },
      { cable: 100001 },
      { focus: 'x'.repeat(257) },
    ])
      expect(() => annotate(rows, [0, 1], values)).toThrow();
    expect(() =>
      runPatchCommands(rows, [0, 1], 'mode rivale-42\npatch 32768.512 pack left gap 0 limit 0 together'),
    ).toThrow();
    expect(() => runPatchCommands(rows, [0], 'label New\nmode rivale-42\nenable')).toThrow();
    expect(rows).toEqual(before);
  });
});
