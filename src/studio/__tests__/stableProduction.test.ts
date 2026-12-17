import { describe, expect, it } from 'vitest';
import { agentDraft } from '../agentDraft';
import { captureDirection, personalizeDirection } from '../artistAssistant';
import { createShow } from '../presets';
import { proposeProjection } from '../projection';
import { makeFx } from '../fx';
import { makeExecutor } from '../executorDesign';
import { validateShow } from '../model';

const seed = 'replayable-production';
const setup = [
  'palette color store Arctic',
  'palette last link cue 2 layer 1',
  'executor 1 stack 1-3',
  'executor 1 step 1 layer 1 duplicate',
  'set add truss Header',
  'set last link 1-3',
  'set last duplicate',
  'fx add confetti current 1',
  'fx last duplicate 3',
  'desk song 2',
];

describe('identity across production draft revisions', () => {
  it('appends artist directions to a complete production without replacing objects or take targets', () => {
    const show = createShow();
    const parent = agentDraft(show, { lines: setup }, seed),
      working = parent.plan.show;
    const edited = agentDraft(show, { lines: ['cue 1 arc echo jade level 86'] }, seed, parent);
    const correction = captureDirection(working, edited.plan.show, [1]);
    const proposal = personalizeDirection(
      working,
      correction.samples,
      [1],
      parent.draft.text,
      undefined,
      show,
    );
    const next = agentDraft(show, { lines: proposal.lines }, seed, parent).plan.show;
    proposal.verify(next);
    expect(next.cues[0].arc?.palette).toBe('jade');
    expect(next.executors).toEqual(working.executors);
    expect(next.take).toEqual(working.take);
    expect(next.take!.length).toBeGreaterThan(0);
    for (const action of next.take!) expect(next.executors!.some((e) => e.id === action.executor)).toBe(true);
    expect(next.set).toEqual(working.set);
    expect(next.set![0].hung).toEqual(show.fixtures.slice(0, 3).map((f) => f.id));
    expect(next.effects).toEqual(working.effects);
    expect(next.cues[1].layers[0].links?.color).toBe(next.library![0].id);
    expect(next.executors![0].steps[1].layers[0].links?.color).toBe(next.library![0].id);
    next.effects![0].color = '#abcdef';
    expect(() => proposal.verify(next)).toThrow(/differs/);
  });

  it('keeps original and linked IDs even when existing steps gain layers and other slots are replaced', () => {
    const show = createShow();
    const owner = makeExecutor(3, [show.cues[0]]);
    const linked = { ...makeExecutor(4, [show.cues[1]]), steps: [], sequenceSource: owner.id };
    const old = makeExecutor(2, [show.cues[0]]);
    show.executors = [old, owner, linked];
    show.take = [
      { at: 0, action: 'go', executor: old.id },
      { at: 1, action: 'go', executor: linked.id },
    ];
    validateShow(show);
    const lines = ['executor 2 cue 1', 'executor 3 step 1 layer 1 duplicate', 'desk festival 3'];
    const first = agentDraft(show, { lines }, seed);
    const a = first.plan.show,
      b = agentDraft(show, { lines: ['master 42%'] }, seed, first).plan.show;
    expect(b.executors).toEqual(a.executors);
    expect(b.executors![0].id).not.toBe(old.id);
    expect(b.executors![1].id).toBe(owner.id);
    expect(b.executors![2]).toEqual(linked);
    expect(b.take).toEqual([show.take[1]]);
    const step = b.executors![1].steps[0];
    expect(step.id).toBe(owner.steps[0].id);
    expect(step.layers[0].id).toBe(owner.steps[0].layers[0].id);
    expect(step.layers[1].id).not.toBe(step.layers[0].id);
  });

  it('leaves room for another edit with the same command and seed on a revised source', () => {
    const lines = ['cue 1 layer 1 duplicate', 'executor 2 cue 1'];
    const a = agentDraft(createShow(), { lines }, seed).plan.show;
    const b = agentDraft(a, { lines }, seed).plan.show;
    expect(b.cues[0].layers[2].id).toBe(a.cues[0].layers[1].id);
    expect(b.cues[0].layers[1].id).not.toBe(a.cues[0].layers[1].id);
    expect(b.executors![0].id).not.toBe(a.executors![0].id);
  });

  it('preserves the original projection selection and never binds a duplicate clip to it', () => {
    const show = createShow();
    const original = makeFx('laser', 0, show.duration, show.bpm, 3);
    show.effects = [original];
    show.projection = proposeProjection(show, 'line', 'star', original.count);
    show.projection.clipIds = [original.id];
    const draft = agentDraft(show, { lines: ['fx 1 duplicate 4'] }, seed);
    const after = agentDraft(show, { lines: ['set add box Deck'] }, seed, draft).plan.show;
    expect(after.effects).toEqual(draft.plan.show.effects);
    expect(after.effects![0]).toEqual(original);
    expect(after.effects![1].id).not.toBe(original.id);
    expect(after.projection).toEqual(show.projection);
    show.projection.clipIds = [after.effects![1].id];
    const retry = agentDraft(show, { lines: ['fx 1 duplicate 4'] }, seed).plan.show;
    expect(retry.effects![1].id).not.toBe(show.projection.clipIds[0]);
  });

  it('keeps score and palette IDs stable through follow-ups and distinct across revisions and replacement', () => {
    const s = createShow();
    const lines = ['palette color store Arctic', 'palette 1 duplicate Glacier', 'fx score club'];
    const parent = agentDraft(s, { lines }, seed),
      a = parent.plan.show;
    const b = agentDraft(s, { lines: ['cue 1 arc rose'] }, seed, parent).plan.show;
    const other = agentDraft(s, { lines }, seed + '-other').plan.show;
    expect(b.library).toEqual(a.library);
    expect(b.effects).toEqual(a.effects);
    expect(a.library![1].id).not.toBe(a.library![0].id);
    expect(other.library![0].id).not.toBe(a.library![0].id);
    expect(other.effects![0].id).not.toBe(a.effects![0].id);
    const replaced = agentDraft(s, { lines: ['fx score club'] }, seed, parent).plan.show;
    const ids = new Set(a.effects!.map((c) => c.id));
    expect(replaced.effects!.every((c) => !ids.has(c.id))).toBe(true);
  });
});
