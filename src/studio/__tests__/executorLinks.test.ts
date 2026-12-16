import { describe, expect, it } from 'vitest';
import { bindSequence, makeExecutor, replacePage } from '../executorDesign';
import { resolveSequence, validateExecutors } from '../executors';
import { auditionExecutor, PlaybackRack } from '../executorRuntime';
import { PadGestures } from '../executorControls';
import { createShow } from '../presets';
import { validateShow } from '../model';
import { exportBundle, importBundle, parseBundle, playbacksCsv } from '../bundle';
import { buildPlan, planContext } from '../showPlan';

function rig() {
  const show = createShow('strip120');
  show.bpm = 120;
  const owner = { ...makeExecutor(11, show.cues.slice(0, 2)), beat: 4, attack: 0 };
  const local = { ...makeExecutor(2, [show.cues[0]]), mode: 'loop' as const, blend: 'add' as const,
    controls: { master: 7 }, attack: 0, level: 0.4 };
  const x = bindSequence(local, [owner, local], 11);
  const bank = show.executors = [x, owner];
  show.take = [{ executor: owner.id, action: 'go', at: 0 }, { executor: x.id, action: 'go', at: 0 }];
  return { show: validateShow(show), x, bank, owner };
}

describe('linked layer sequences', () => {
  it('plays independently, including after a seek or source edit', () => {
    const { show, x, bank, owner } = rig();
    const rack = new PlaybackRack();
    const [first, second] = rack.read(show, 0.75);
    expect(first).toMatchObject({ level: 1, cue: owner.steps[0], stepBeats: 4 });
    expect(second).toMatchObject({ level: 0.4, cue: owner.steps[1], blend: 'add', stepBeats: 1 });
    expect(rack.read(show, 0.23)[1].cue).toBe(owner.steps[0]);
    const edited = structuredClone(owner);
    edited.steps[1].name = 'Changed at source';
    expect(rack.read(replacePage(show, [edited]), 0.75)[1].cue.name).toBe('Changed at source');
    expect(auditionExecutor(resolveSequence(x, bank), 120, 0.75).cue).toBe(owner.steps[1]);
    expect(x.steps).toEqual([]);
  });
  it('aggregates overlapping gestures from distinct surface entries by playback ID', () => {
    const { x, bank } = rig();
    const events: string[] = [];
    const pads = new PadGestures((_, action) => events.push(action));
    pads.down('kbd', resolveSequence(x, bank), 'flash');
    pads.down('midi', resolveSequence(x, bank), 'flash');
    pads.up('kbd');
    pads.up('midi');
    expect(events).toEqual(['bump', 'release']);
  });
  it('detaches a private sequence, preserving the follower’s controls and recording', () => {
    const { x, bank, show, owner } = rig();
    const copy = bindSequence(x, bank, 0);
    expect(copy.sequenceSource).toBeUndefined();
    expect(copy.controls?.master).toBe(7);
    expect(copy.steps[0].id).not.toBe(owner.steps[0].id);
    copy.steps[0].layers[0].name = 'Local change';
    expect(owner.steps[0].layers[0].name).not.toBe('Local change');
    expect(replacePage(show, [copy]).take).toEqual(show.take);
    expect(x.sequenceSource).toBe(owner.id);
  });
  it('rejects ambiguous local edits, orphaned, tracked, chained and circular links', () => {
    const { x, owner, show } = rig();
    for (const executors of [
      [x], [owner, { ...x, steps: owner.steps }], [owner, { ...x, sequenceSource: x.id }],
      [owner, { ...x, sequenceSource: '' }], [x, { ...owner, trackingPriority: 1 }],
      [owner, { ...x, trackingPriority: 1 }], [x, { ...owner, steps: [], sequenceSource: x.id }],
      [owner, x, { ...x, id: 'chain', slot: 3, sequenceSource: x.id }],
    ]) expect(() => validateExecutors({ ...show, executors, take: [] })).toThrow(/sequence|linked/);
    expect(() => replacePage(show, [makeExecutor(11, [show.cues[0]])])).toThrow(/sequence/);
    expect(() => buildPlan(show, { cue: 0, layer: 0, fixture: 0 }, 'executor 2 step all fade 1'))
      .toThrow(/playback 11/);
  });
  it('remaps forward references and recordings when both slots collide on append', () => {
    const { show, owner } = rig();
    const bundle = parseBundle(exportBundle(show, 'playbacks'));
    const merged = importBundle(show, bundle, { mode: 'append' });
    const [, , follower, source] = merged.executors!;
    expect(source.id).not.toBe(owner.id);
    expect(follower.sequenceSource).toBe(source.id);
    expect(merged.take!.some((e) => e.executor === follower.id)).toBe(true);
    expect(playbacksCsv(show)).toContain('Sequence source slot');
    expect(playbacksCsv(show).trim().split('\n')).toHaveLength(5);
    expect(validateShow(merged)).toBe(merged);
  });
  it('shows shared step edits on both handles in assistant review', () => {
    const { show } = rig();
    const focus = { cue: 0, layer: 0, fixture: 0 };
    expect(planContext(show, focus)).toContain('linked to executor 11');
    const review = buildPlan(show, focus, 'executor 11 step 1 fade 3');
    expect(review.changes.map((item) => item.executor)).toEqual([2, 11]);
  });
});
