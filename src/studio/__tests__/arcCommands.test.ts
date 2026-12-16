import { describe, expect, it } from 'vitest';
import { visibleColors } from '../arcColor';
import { arcColors, neutralArc } from '../arcLook';
import { makeExecutor } from '../executorDesign';
import { linkLayer, makeEntry } from '../library';
import { createShow } from '../presets';
import { createSetItem, emptySet } from '../setlist';
import { buildSetPlan } from '../setlistPlan';
import { buildPlan, needsConfirmation, planContext } from '../showPlan';

const here = { cue: 0, layer: 0, fixture: -1 };

function show() {
  const s = createShow('arena');
  const sections = ['Opening', 'Drop', 'Drop', 'Breakdown', 'Drop', 'Groove', 'Climax'];
  s.cues.forEach((c, i) => {
    c.name = sections[i];
    c.notes = '';
    c.layers[0].name = 'Lead';
    c.layers[0].effect = 'solid';
    c.layers[0].colors = ['#302020', '#102020', '#802020'];
    c.arc = { ...neutralArc(), palette: 'ember', shape: 'breathe', reason: 'Private song notes' };
  });
  return s;
}

describe('Song arc in Show assistant', () => {
  it('uses one drop passage, skips protected cues and previews the first affected cue', () => {
    const s = show();
    s.cues[1].arc!.locked = true;
    const original = structuredClone(s);
    const draft = buildPlan(s, here, 'cue first-drop arc glacier strike level 96 motion 85 width 72');
    expect(s).toEqual(original);
    expect(draft.steps[0].detail).toContain('skipped 1 locked cue');
    expect(draft.position.cue).toBe(2);
    expect(draft.changes.map((c) => c.cue)).toEqual([2]);
    expect(draft.show.cues[2].arc).toEqual({
      palette: 'glacier',
      shape: 'strike',
      level: 96,
      motion: 85,
      width: 72,
    });
    expect(draft.changes[0].fields.map((f) => f.after)).toEqual([
      'Glacier',
      'Strike',
      '96%',
      '85%',
      '72%',
      '—',
    ]);
    expect(draft.show.cues[1]).toEqual(s.cues[1]);
    expect(buildPlan(s, here, 'cue second-drop arc level 20').changes.map((c) => c.cue)).toEqual([4]);
    expect(buildPlan(s, here, 'cue last-drop arc level 35').changes.map((c) => c.cue)).toEqual([6]);
    expect(buildPlan(s, here, 'cue drop arc level 60').changes.map((c) => c.cue)).toEqual([2, 4]);
  });

  it('requires explicit unlocking, confines reset to the range and preserves kept colors', () => {
    const s = show();
    const locked = buildPlan(s, here, 'cue 2-3 arc lock\ncue 2 layer 1 keep color');
    expect(locked.changes[0].fields).toContainEqual({
      label: 'Song arc · Locked',
      before: 'Off',
      after: 'On',
    });
    expect(() => buildPlan(locked.show, here, 'cue 2 arc reset')).toThrow(/locked/);
    const reset = buildPlan(locked.show, here, 'cue 2 arc unlock\ncue 2-3 arc reset');
    expect(reset.show.cues[1].arc).toBeUndefined();
    expect(reset.show.cues[1].layers[0].keepColor).toBe(true);
    expect(reset.show.cues[2]).toEqual(locked.show.cues[2]);
    expect(reset.show.cues[3]).toEqual(s.cues[3]);
    expect(() => buildPlan(s, here, 'cue 2 arc lock\ncue 2 arc glacier')).toThrow(/locked/);
  });

  it.each(['glacier. all rose', 'width 101', 'lock and prism', 'motion', 'shape bogus', 'glacier ember'])(
    'rejects invalid directions atomically (%s)',
    (direction) => {
      const s = show();
      const orig = structuredClone(s);
      expect(() => buildPlan(s, here, 'cue 1 arc rose\ncue 2 arc ' + direction)).toThrow(/Step 2/);
      expect(s).toEqual(orig);
    },
  );

  it.each(['#302020 #102020 #802020', 'teal amber', 'effect rainbow', 'rainbow', 'complementary'])(
    'makes deliberate color edits visible (%s)',
    (command) => {
      const s = show();
      s.cues[0].arc!.locked = true;
      const plan = buildPlan(s, here, 'cue current layer current ' + command);
      const cue = plan.show.cues[0],
        layer = cue.layers[0];
      expect(cue.arc).toEqual(s.cues[0].arc);
      expect(plan.changes[0].fields).toContainEqual({
        label: '1 · Lead / Color source',
        before: 'Follow arc',
        after: 'Keep layer color',
      });
      expect(visibleColors(cue, layer)).toEqual(layer.colors);
      expect(planContext(plan.show, here)).toContain(
        'Current arc ember breathe level 100 motion 100 width 100 locked',
      );
      expect(planContext(plan.show, here)).toContain('keep color');
      expect(planContext(plan.show, here)).not.toContain('Private song notes');
      const follow = buildPlan(plan.show, here, 'cue "Opening" layer "Lead" follow arc');
      const back = follow.show.cues[0];
      expect(back.layers[0].keepColor).toBeUndefined();
      expect(back.layers[0].colors).toEqual(layer.colors);
      expect(visibleColors(back, back.layers[0])).toEqual(arcColors('ember'));
    },
  );

  it('leaves non-color edits and Source unpinned and keeps color on newly painted layers', () => {
    const s = show();
    delete s.cues[1].arc;
    const plan = buildPlan(
      s,
      here,
      'cue 1 layer 1 level 42%\ncue 2 layer 1 teal\ncue 3 add layer all Bloom\ncue 3 layer "Bloom" amber',
    );
    expect(plan.show.cues.map((c) => !!c.layers[0].keepColor)).toEqual([
      false,
      false,
      true,
      false,
      false,
      false,
      false,
    ]);
    const pin = buildPlan(s, here, 'cue 2 layer 1 keep color\ncue 2 arc jade');
    expect(pin.show.cues[1].layers[0].keepColor).toBe(true);
  });

  it('allows color routing on linked layers without breaking the shared palette', () => {
    const s = show(),
      l = s.cues[0].layers[0];
    const entry = makeEntry(s, 'color', 'North Sea', l);
    s.library = [entry];
    linkLayer(l, entry);
    const plan = buildPlan(s, here, 'cue 1 layer 1 keep color');
    expect(plan.show.cues[0].layers[0].links).toEqual(l.links);
    const edit = buildPlan(plan.show, here, 'cue 1 layer 1 pink');
    expect(edit.show.cues[0].layers[0].links?.color).toBeUndefined();
    expect(edit.steps[0].detail).toContain('detach 1 palette link');
  });

  it('isolates stored playback snapshots and previews their exact changed step', () => {
    const s = show();
    s.executors = [makeExecutor(1, s.cues.slice(0, 2))];
    const draft = buildPlan(
      s,
      here,
      'executor 1 step 2 arc glacier echo\nexecutor 1 step 2 layer lead keep color',
    );
    expect(draft.show.cues).toEqual(s.cues);
    expect(draft.changes).toMatchObject([{ type: 'executor', executor: 1, executorStep: 2 }]);
    expect(draft.changes[0].fields.some((f) => f.label === 'Step 2 / Song arc · Palette')).toBe(true);
    const steps = draft.show.executors![0].steps;
    expect(steps[1].layers[0].keepColor).toBe(true);
    expect(steps[1].arc?.palette).toBe('glacier');
    const lock = buildPlan(draft.show, here, 'executor 1 step all arc lock');
    expect(lock.show.executors![0].steps.every((c) => c.arc?.locked)).toBe(true);
  });

  it('reveals the rescore palette and preserves protected cues and custom envelopes', () => {
    const s = show();
    s.cues[0].arc!.locked = true;
    s.cues[1].layers[0].keepColor = true;
    s.cues[1].arc!.motion = 73;
    const plan = buildPlan(s, here, 'rescore nocturne');
    expect(needsConfirmation(s, plan)).toBe(true);
    expect(plan.steps[0].detail).toMatch(/Source.+Kept 1 layer color.+1 locked cue/);
    expect(plan.show.cues[0]).toEqual(s.cues[0]);
    expect(plan.show.cues[1].arc).toEqual({ ...neutralArc(), shape: 'breathe', motion: 73 });
    const pinned = plan.show.cues[1].layers.find(l => l.id === s.cues[1].layers[0].id)!;
    expect(pinned.keepColor).toBe(true);
    expect(visibleColors(plan.show.cues[1], pinned)).toEqual(s.cues[1].layers[0].colors);
    expect(plan.show.cues.slice(1).every(c => c.layers.every(l =>
      visibleColors(c, l).join() === l.colors.join()))).toBe(true);
    expect(() => buildPlan(s, here, 'cue all arc lock\nrescore prism')).toThrow(/locked/);
  });
});

describe('Set list arc proposals', () => {
  it('skips missing passages and locked songs, reporting only changed moments', () => {
    const base = emptySet();
    base.items = Array.from({ length: 3 }, () => createSetItem(show(), 'demo'));
    for (const c of base.items[0].show.cues) c.arc!.locked = true;
    base.items[1].show.cues[1].arc!.locked = true;
    for (const c of base.items[2].show.cues) c.name = 'Groove';
    const orig = structuredClone(base);
    const draft = buildSetPlan(base, 'song all cue first-drop arc moon rise width 75');
    expect(base).toEqual(orig);
    expect(draft.steps[0]).toContain('no first-drop in 3');
    expect(draft.steps[0]).toContain('skipped 3 locked cues');
    expect(draft.steps[0]).toContain('fully locked in 1');
    expect(draft.moments).toEqual([{ song: base.items[1].id, cue: 2 }]);
    expect(draft.list.items[1].show.cues[2].arc?.palette).toBe('moon');
    expect(() => buildSetPlan(base, 'song 1 cue all arc reset')).toThrow(/locked/);
  });

  it('makes set list color edits visible and tracks pin-only changes', () => {
    const base = emptySet();
    base.items = [createSetItem(show(), 'demo')];
    const edit = buildSetPlan(base, 'song 1 cue 1 layer lead color cyan\nsong 1 cue 2 layer 1 keep color');
    expect(edit.steps[0]).toContain('Keep layer color');
    expect(edit.moments.map((m) => m.cue)).toEqual([0, 1]);
    const follow = buildSetPlan(edit.list, 'song 1 cue 1-2 layer "Lead" follow arc');
    expect(follow.moments.map((m) => m.cue)).toEqual([0, 1]);
    expect(follow.list.items[0].show.cues[0].layers[0].keepColor).toBeUndefined();
    for (const action of [
      'current arc glacier',
      '1 arc reset remove',
      '1 layer 1 follow arc remove',
      '1 arc glacier. all jade',
    ]) {
      expect(() => buildSetPlan(base, 'song all cue ' + action)).toThrow();
    }
  });
});
