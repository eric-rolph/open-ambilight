import { describe, expect, it } from 'vitest';
import { createShow, fixture } from '../presets';
import { buildPatch } from '../patch';
import { productionNightfall } from '../nightfallRig';
import { findTargets } from '../showTargets';
import { touringModes } from '../touring';

function show() {
  const s = createShow('arena');
  s.cues[0].callNumber = 0.5;
  s.cues[1].callNumber = 7;
  s.cues[6].callNumber = 70;
  s.cues[1].name = 'The reveal';
  s.cues[1].time = 12.25;
  s.fixtures = [
    fixture('spot', 'floor', 0, 0, 0, {
      name: 'The reveal',
      dmxUniverse: 12,
      dmxChannel: 101,
      mvr: { sourceId: 'drawing-1', fixtureIdNumeric: 2, fixtureId: 'SL-02' },
    }),
    fixture('moving_head', 'truss', 0, 0, 0, {
      name: 'Côté – 東京 / 7',
      dmxUniverse: 12,
      dmxChannel: 1,
      personality: touringModes().find((p) => p.catalog === 'rivale-65'),
      enabled: false,
    }),
  ];
  return s;
}

describe('Show navigation targets', () => {
  it('uses the public cue number including fractional calls and preserves the stack index', () => {
    const s = show();
    expect(findTargets(s, 'cue 7')).toEqual([
      { kind: 'cue', index: 1, title: 'Cue 07 · The reveal', detail: expect.stringContaining('00:12.25') },
    ]);
    expect(findTargets(s, ' CUE @07 ')).toEqual(findTargets(s, 'cue 7'));
    expect(findTargets(s, 'cue 0.5')[0]).toMatchObject({ index: 0, title: expect.stringContaining('0.5') });
    expect(findTargets(s, 'cue 3')[0].index).toBe(2);
    for (const term of ['cue 1', 'cue 2', 'cue 0.55', 'cue 0.5001', 'cue 7.', 'cue -7'])
      expect(findTargets(s, term)).toEqual([]);
  });

  it('keeps one-based patch order distinct from both plot ID fields', () => {
    const s = show();
    const one = findTargets(s, 'fixture 1');
    expect(one[0]).toMatchObject({ kind: 'fixture', index: 0, detail: expect.stringContaining('MVR ID SL-02 / 2') });
    expect(findTargets(s, 'mvr id sl-02')).toEqual(one);
    expect(findTargets(s, 'mvr 2')).toEqual(one);
    expect(findTargets(s, 'mvr SL-0')).toEqual([]);
    expect(findTargets(s, 'fixture #2')[0].index).toBe(1);
    for (const term of ['fixture 0', 'fixture 3', 'fixture 1.5']) expect(findTargets(s, term)).toEqual([]);
  });

  it('matches an exact starting address and exposes duplicate or disabled fixtures', () => {
    const s = show();
    const at = findTargets(s, 'DMX 12.001');
    expect(at).toHaveLength(1);
    expect(at[0].index).toBe(1);
    expect(at[0].detail).toContain('DMX 12.001');
    expect(at[0].detail).toContain('Disabled');
    expect(findTargets(s, 'dmx 12/1')).toEqual(at);
    expect(findTargets(s, 'dmx 12.002')).toEqual([]);
    expect(findTargets(s, 'dmx 12')).toEqual([]);
    s.fixtures[0].dmxChannel = 1;
    expect(findTargets(s, 'dmx 12.1').map((r) => r.index)).toEqual([0, 1]);
  });

  it('locates individual manufacturer functions and cells in the active Nightfall patch', () => {
    const s = productionNightfall(false, 'redrocks');
    const patch = buildPatch(s.fixtures);
    for (const input of ['U1.035', 'DMX U001.35', 'dmx: u1 / 035', ' Ｕ１．０３５ ']) {
      expect(findTargets(s, input, patch)).toMatchObject([{
        kind: 'fixture', index: 0, title: 'Fixture 1 · Truss 1 1',
        detail: expect.stringContaining('U1.035 · Slot 35 · Fixed gobo · DMX 1.001 · Ayrton'),
      }]);
    }
    expect(findTargets(s, 'DMX U26.086', patch)).toMatchObject([{
      index: 320, detail: expect.stringContaining('U26.086 · Slot 86 · Cell 20 red · DMX 26.001'),
    }]);
    expect(findTargets(s, 'DMX 1.035', patch)).toEqual([]);
  });

  it('skips tail padding and continues numbering local slots across split universes', () => {
    const s = show();
    s.fixtures = [{ ...s.fixtures[0], profile: 'rgb', ledCount: 172, dmxChannel: 509, name: 'U12.512' }];
    const patch = buildPatch(s.fixtures);
    expect(findTargets(s, 'U12.511', patch)[0].detail).toContain('Slot 3 · LED 1 · Blue');
    expect(findTargets(s, 'U13.001', patch)[0].detail).toContain('Slot 4 · LED 2 · Red');
    expect(findTargets(s, 'U14.003', patch)[0].detail).toContain('Slot 516 · LED 172 · Blue · DMX 12.509 · MVR ID SL-02');
    for (const q of ['U12.512', 'U13.511', 'DMX U13.512', 'U14.004', 'U0.1', 'U32769.1', 'U13.0', 'U13.513', 'U13.', 'U13..2'])
      expect(findTargets(s, q, patch)).toEqual([]);
  });

  it('offers both sides of a collision with diagnostics but never guesses a slot for an invalid mode', () => {
    const s = show();
    s.fixtures[0].dmxChannel = 2;
    const hits = findTargets(s, 'U12.002');
    expect(hits.map(h => h.index)).toEqual([0, 1]);
    expect(hits.every(h => h.detail.includes('Overlap at 12.2'))).toBe(true);
    expect(hits[1].detail).toContain('Disabled');
    s.fixtures[1].dmxChannel = 511;
    expect(findTargets(s, 'U12.511')).toEqual([]);
    expect(findTargets(s, 'U12.002')[0].index).toBe(0);
  });

  it('handles punctuation, accented names, non-Latin scripts and manufacturer metadata', () => {
    const s = show();
    const before = structuredClone(s);
    const original = findTargets(s, 'Côté – 東京 / 7');
    expect(original).toHaveLength(1);
    for (const term of ['cote 東京 7', 'fixture 東京', 'Ayrton Rivale', 'extended 65', 'rivale-65'])
      expect(findTargets(s, term)).toEqual(original);
    expect(findTargets(s, 'the reveal').map((r) => r.kind)).toEqual(['cue', 'fixture']);
    expect(findTargets(s, 'cue the reveal').map((r) => r.kind)).toEqual(['cue']);
    expect(findTargets(s, 'fixture the reveal').map((r) => r.kind)).toEqual(['fixture']);
    for (const term of ['', 'the', 'Cue', 'fixture', 'DMX', 'MVR', '*', '7'])
      expect(findTargets(s, term)).toEqual([]);
    expect(s).toEqual(before);
  });

  it('finds the last patch row and gives late exact names priority over broad prefixes', () => {
    const s = show();
    const spot = s.fixtures[0];
    s.fixtures = Array.from({ length: 400 }, (_, i) => ({ ...spot, name: 'Truss ' + (i + 1), id: String(i) }));
    expect(findTargets(s, 'fixture 400')[0].index).toBe(399);
    expect(findTargets(s, 'truss 7').map((r) => r.index)).toEqual([6]);
    s.fixtures[399].name = 'Truss';
    const results = findTargets(s, 'truss');
    expect(results).toHaveLength(8);
    expect(results[0].index).toBe(399);
    expect(results[1].index).toBe(0);
  });
});
