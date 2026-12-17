import { describe, expect, it } from 'vitest';
import { cadChannelSource, channelInputs } from '../cadChannelSource';
import { emptyDesk, stepValue } from '../recipeDesk';
import { defaultSpread, selectGrid } from '../selectionGrid';
import { makeExecutor } from '../executorDesign';
import { goboSlots } from '../goboSlots';
import { applyPersonality, type Personality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { editTrackingBatch } from '../tracking';

const head = () => fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id: 'profile' });
const catalog = (id: string) => applyPersonality(head(), touringModes().find(p => p.catalog === id)!, true);

describe('CAD slot inputs from the patch', () => {
  it('maps zero-based generic slots to one-based emitters without counting universe padding', () => {
    const strip = fixture('strip', 'rim', 0.5, 0.5, 0.5, { ledCount: 120, dmxChannel: 509 });
    expect(channelInputs(strip, 2).attrs).toEqual(['cell:1:level', 'cell:1:color']);
    expect(channelInputs(strip, 3).attrs).toEqual(['cell:2:level', 'cell:2:color']);
    expect(channelInputs(strip, 359).attrs).toEqual(['cell:120:level', 'cell:120:color']);
    expect(channelInputs({ ...strip, profile: 'rgbw' }, 479).attrs).toEqual(['cell:120:level', 'cell:120:color']);
    expect(channelInputs({ ...strip, ledCount: 1 }, 1).attrs).toEqual(['level', 'color']);
    expect(channelInputs({ ...head(), profile: 'dimmer' }, 0).attrs).toEqual(['level']);
    expect([0, 1, 2, 3].map(slot => channelInputs(head(), slot).attrs)).toEqual([
      ['pan'], ['pan'], ['tilt'], ['tilt'],
    ]);
    for (const index of [-1, 360, 0.5, NaN]) {
      expect(channelInputs(strip, index)).toEqual({ attrs: [], notes: ['Unverified channel mapping.'] });
    }
  });

  it('resolves wheel drives and native framing, including fine bytes that appear parked in a chart', () => {
    const f = catalog('rivale-65');
    const lanes = (slot: number) => channelInputs(f, slot - 1).attrs;
    for (const slot of [11, 12]) expect(lanes(slot)).toEqual(['zoom']);
    for (const slot of [19, 20]) expect(lanes(slot)).toEqual(['level', 'color']);
    for (const slot of [32, 33, 34]) expect(lanes(slot)).toEqual(['indexedGobo']);
    expect(lanes(35)).toEqual(['fixedGobo']);
    for (const slot of [39, 40, 41]) expect(lanes(slot)).toEqual(['prism1']);
    for (const slot of [42, 43, 44]) expect(lanes(slot)).toEqual(['prism2']);
    for (const slot of [47, 48]) expect(lanes(slot)).toEqual(['blade1a']);
    for (const slot of [63, 64]) expect(lanes(slot)).toEqual(['moduleturn']);
    for (const slot of [37, 38]) expect(lanes(slot)).toEqual(['iris']);
    expect(lanes(45)).toEqual(['frost']);
    for (const slot of [13, 14]) {
      expect(lanes(slot)).toEqual([]);
      expect(channelInputs(f, slot - 1).notes.join(' ')).toMatch(/no direct tracking lane/i);
    }
    const vl = catalog('vl3600-54');
    for (const slot of [24, 25, 26]) expect(channelInputs(vl, slot - 1).attrs).toEqual(['secondGobo']);
    expect(channelInputs(vl, 37).attrs).toEqual(['prism1']);
  });

  it('distinguishes held, fixed, gated, disabled and invalid mappings from a programmable lane', () => {
    const mode: Personality = {
      manufacturer: 'Studio', name: 'Fixture', mode: 'Custom', cells: 1, panRange: 360, tiltRange: 180,
      channels: [
        { name: 'Fine', role: 'dimmerFine' }, { name: 'Color wheel', role: 'wheel', value: 14 },
        { name: 'Coarse', role: 'dimmer' }, { name: 'Shutter', role: 'shutterOpen', value: 19 },
        { name: 'Literal', role: 'fixed', value: 52 }, { name: 'Fixed gobo', role: 'gobo', value: 25 },
        { name: 'Pan', role: 'off' },
      ],
    };
    const f = applyPersonality(head(), mode);
    expect(channelInputs(f, 0).attrs).toEqual(['level']);
    expect(channelInputs(f, 2).attrs).toEqual(['level']);
    for (const [index, note] of [
      [1, /Patched value.*14/], [3, /Steady open.*19/], [4, /Fixed.*52/],
      [5, /Patched value.*25/], [6, /Off.*0/],
    ] as const) {
      const { attrs, notes } = channelInputs(f, index);
      expect(attrs).toEqual([]);
      expect(notes.join(' ')).toMatch(note);
    }
    expect(channelInputs({ ...f, dmxChannel: 511 }, 0).notes).toEqual(['Unverified channel mapping.']);
    expect(channelInputs(f, 7).attrs).toEqual([]);
  });
});

describe('CAD channel programming history', () => {
  it('distinguishes a protected wheel from a preview pattern even when the replacement is muted', () => {
    const s = createShow('blank');
    const f = catalog('rivale-65');
    f.enabled = false;
    s.fixtures = [f];
    const detent = goboSlots(f, 'fixedGobo')[2];
    s.cues[0].callNumber = 1.5;
    s.cues[0].tracking = { [f.id]: {
      fixedGobo: { owner: 'operator', kind: 'move', value: detent.value, protected: true },
    } };
    const before = structuredClone(s);
    const [patch, wheel] = cadChannelSource(s, { index: 1 }, 0, 34);
    expect(patch.label).toBe('Patch');
    expect(patch.lines.join(' ')).toMatch(/Muted/);
    expect(wheel.label).toMatch(/Fixed gobo.*Tracked target/);
    expect(wheel.lines[0]).toContain(detent.label);
    expect(wheel.lines[0]).toMatch(/Cue 1.5.*Operator.*Protected/);
    expect(cadChannelSource(s, { index: 1 }, -1, 34)).toEqual([]);
    expect(cadChannelSource(s, { index: 1, slot: 5 }, 0, 34)).toEqual([{ label: 'No corresponding cue', lines: [] }]);
    expect(s).toEqual(before);
  });

  it('shows separate protection, parent fallback and next instruction on a GLP rail', () => {
    const s = createShow('blank');
    const rail = catalog('x4-bar-20-89');
    s.fixtures = [rail];
    const byHand = { id: rail.id, owner: 'operator' as const };
    s.cues = editTrackingBatch(s.cues, [
      { ...byHand, index: 0, attr: 'level', operation: 'track', value: 0.37 },
      { ...byHand, index: 0, attr: 'cell:20:level', operation: 'track', value: 0.85 },
      { ...byHand, index: 0, attr: 'cell:20:color', operation: 'track', value: '#ffee00' },
      { ...byHand, index: 1, attr: 'cell:20:level', operation: 'release', protect: false },
      { ...byHand, index: 3, attr: 'level', operation: 'track', value: 0.6 },
      { ...byHand, index: 4, attr: 'cell:20:level', operation: 'track', value: 0.9 },
    ]);
    const [level, color] = cadChannelSource(s, { index: 2 }, 0, 85);
    expect(level.label).toMatch(/Cell 20 level.*Fixture tracking/);
    expect(level.lines[0]).toMatch(/Cue 2.*Release.*Operator/);
    expect(level.lines[1]).toMatch(/Fixture level.*Cue 1.*37%.*Protected/);
    expect(level.lines[2]).toMatch(/Next instruction.*Cue 4.*Level/);
    expect(color.lines[0]).toMatch(/Cue 1.*#FFEE00.*Protected/);
    expect(cadChannelSource(s, { index: 2 }, 0, 88)).toEqual([level, color]);
    expect(channelInputs(rail, 3).notes.join(' ')).toContain('Shared output');
  });

  it('traces cooked presets only on the assigned emitter and skips recipes on tracking playbacks', () => {
    const s = createShow('strip120');
    s.desk = emptyDesk();
    s.desk.groups = [{ n: 2, name: 'Edge', points: selectGrid(s.fixtures, '1.2') }];
    s.desk.presets = [{ n: 3, name: 'Copper', scope:'universal', attr:'color', steps:[stepValue('#ff9900')], bpm:120, master:0 }];
    s.cues[0].recipes = [{ group:2, preset:3, part:1, spread:defaultSpread, timed:false }];
    const x = makeExecutor(2,[s.cues[0]]);
    x.trackingPriority = 0;
    s.executors = [x];
    expect(cadChannelSource(s, { index:0 }, 0,3)[0]).toEqual({
      label:'Recipe · Preset 3 · Copper', lines:['Cell 2 · color · Group 2 · Part 1'],
    });
    expect(cadChannelSource(s, { index:0 }, 0,0)[0].label).not.toContain('Recipe');
    expect(cadChannelSource(s, { index:0, slot:2 }, 0,3)[0].label).not.toContain('Recipe');
  });

  it('uses the playback layer mix without claiming tracking copied from the main cue', () => {
    const s = createShow('blank');
    const f = head();
    s.fixtures = [f];
    const x = makeExecutor(3, s.cues);
    x.steps[0].tracking = { [f.id]: { level: { kind: 'move', owner: 'operator', value: 0.8 } } };
    x.steps[0].layers = [
      makeLayer({ name: 'Hand-built copper', target: 'truss', level: 0.42 }),
      makeLayer({ name: 'Other fixtures', mask: ['elsewhere'] }),
    ];
    s.executors = [x];
    const [level, color] = cadChannelSource(s, { index: 0, slot: 3 }, 0, 5);
    expect(level.label).toMatch(/Level.*Layer mix/);
    expect(level.lines).toEqual([expect.stringMatching(/Hand-built copper.*42%/)]);
    expect(color.lines).toEqual([expect.stringContaining('Hand-built copper')]);
    expect(x.steps[0].tracking[f.id].level?.value).toBe(0.8);
    x.trackingPriority = 0;
    const [claimed, fallback] = cadChannelSource(s, { index: 0, slot: 3 }, 0, 5);
    expect(claimed.lines).toEqual([expect.stringMatching(/Step 1.*80%.*Operator/)]);
    expect(fallback.label).toMatch(/Unclaimed/);
    expect(fallback.lines).toEqual(['No claim · step layers inactive']);
  });

  it('keeps isolated playback origin, Assert and later block separate from the main cue', () => {
    const s = createShow('blank');
    const f = head();
    s.fixtures = [f];
    s.cues[0].tracking = { [f.id]: { pan: { kind: 'move', owner: 'operator', value: 75 } } };
    const x = makeExecutor(6, s.cues);
    x.trackingPriority = 0;
    x.steps[0].tracking = { [f.id]: { pan: { kind: 'move', owner: 'operator', value: -12 } } };
    x.steps[1].assert = 'all';
    x.steps[2].tracking = { [f.id]: { pan: { kind: 'block', owner: 'assistant', value: -12 } } };
    x.steps[4].tracking = { [f.id]: { pan: { kind: 'move', owner: 'assistant', value: null } } };
    s.executors = [x];
    const [held] = cadChannelSource(s, { index: 3, slot: 6 }, 0, 1);
    expect(held.label).toMatch(/Pan.*Playback target/);
    expect(held.lines).toEqual([
      expect.stringMatching(/Playback 6.*Step 3.*-12.*Block.*Assistant/),
      expect.stringMatching(/Reclaimed at Playback 6.*Step 2/),
      expect.stringMatching(/Playback claim.*Step 1/),
      expect.stringMatching(/Next instruction.*Step 5.*Pan/),
    ]);
    const [released] = cadChannelSource(s, { index: 5, slot: 6 }, 0, 0);
    expect(released.label).toMatch(/Unclaimed/);
    expect(released.lines[0]).toMatch(/Step 5.*Release/);
    expect(released.lines).toContain('No claim · step layers inactive');
    expect(cadChannelSource(s, { index: 3 }, 0, 1)[0].lines[0]).toMatch(/Cue 1.*75.*Operator/);
  });
});
