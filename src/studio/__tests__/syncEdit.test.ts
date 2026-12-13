import { describe, it, expect } from 'vitest';
import { createShow } from '../presets';
import { makeExecutor } from '../executorDesign';
import { makeFx } from '../fx';
import { validateShow } from '../model';
import { fps, formatCode, framesPerDay, parseCode, rates } from '../timecode';
import {
  draftSync,
  editSync,
  shiftCues,
  snapTime,
  syncBrief,
  syncTakeIndices,
  syncTargets,
  type SyncOptions,
} from '../syncEdit';

const opts: SyncOptions = { rate: '30', origin: 108000, ripple: false, linkTake: false, linkFx: false };
const linked: SyncOptions = { ...opts, linkTake: true, linkFx: true };
function show() {
  const s = createShow('strip120');
  s.cues[1].time = 4;
  s.cues[2].time = 8;
  s.bpm = 120;
  s.beatOffset = 0.1875;
  s.timecode = { rate: opts.rate, origin: opts.origin, markers: [{ name: 'Solo', at: 4, color: '#abcdef' }] };
  const x = makeExecutor(1, [s.cues[0]]);
  s.executors = [x];
  s.take = [3.75, 4, 4, 5, 8, 8.5, 105].map((at, i) => ({
    at,
    executor: x.id,
    action: i % 2 ? 'off' : 'go',
  }));
  s.effects = [3.5, 4, 6, 8, 105].map((at) => makeFx('confetti', at, 120, s.bpm, 1));
  return validateShow(s);
}

describe('Coordinated cue sync', () => {
  it('moves original start owners with independent FX and take links and keeps markers fixed', () => {
    const s = show();
    const before = structuredClone(s);
    for (const linkFx of [false, true])
      for (const linkTake of [false, true]) {
        const next = shiftCues(s, [0, 1, 1], 0.125, { ...opts, linkFx, linkTake });
        expect(next.cues[0]).toBe(s.cues[0]);
        expect(next.cues[1].time).toBe(4.125);
        expect(next.cues[1].layers).toBe(s.cues[1].layers);
        expect(next.cues[2]).toBe(s.cues[2]);
        expect(next.timecode).toBe(s.timecode);
        if (linkFx) {
          expect(next.effects!.map((x) => x.start)).toEqual([3.5, 4.125, 6.125, 8, 105]);
          expect(next.effects!.every((x) => x.duration === 1)).toBe(true);
        } else expect(next.effects).toBe(s.effects);
        if (linkTake) expect(next.take!.map((x) => x.at)).toEqual([3.75, 4.125, 4.125, 5.125, 8, 8.5, 105]);
        else expect(next.take).toBe(s.take);
        expect(validateShow(next)).toBe(next);
      }
    expect(s).toEqual(before);
    expect(shiftCues(s, [1], 0, linked)).toBe(s);
  });

  it('applies all lines atomically and ripples only after the last selected cue', () => {
    const s = show();
    const result = editSync(s, [1], 'shift 4 -2 beats\nshift selected 0.05 seconds', {
      ...linked,
      ripple: true,
    });
    expect(result.cues.map((c) => c.time)).toEqual([0, 4.05, 8, 44, 74, 89, 104]);
    expect(result.effects!.at(-1)?.start).toBe(104);
    expect(result.take!.at(-1)?.at).toBe(104);
    expect(result.duration).toBe(s.duration);
    // The first line alone crosses the old boundary. Both moves together are valid.
    const block = editSync(s, [], 'shift 2 5 seconds\nshift 3 5 seconds', linked);
    expect(block.cues[1].time).toBe(9);
    expect(block.cues[2].time).toBe(13);
    expect(block.take!.map((e) => e.at)).toEqual([3.75, 9, 9, 10, 13, 13.5, 105]);
  });

  it('crosses independent playbacks stably and preserves their owners across subsequent cue edits', () => {
    const s = show();
    const x = makeExecutor(2, [s.cues[1]]);
    s.executors!.push(x);
    s.take![0].executor = x.id;
    const early = shiftCues(s, [1], -0.75, linked);
    expect(syncTakeIndices(s, early)).toEqual([1, 2, 0, 3, 4, 5, 6]);
    expect(early.take!.map((e) => e.at)).toEqual([3.25, 3.25, 3.75, 4.25, 8, 8.5, 105]);
    expect(early.take!.slice(0, 2).map((e) => e.action)).toEqual(['off', 'go']);
    expect(syncTakeIndices(early, s)).toEqual([2, 0, 1, 3, 4, 5, 6]);
    expect(syncTakeIndices({ ...s, take: [] }, early)).toEqual(Array(7).fill(-1));
    // The untouched action at 3.75 and clip at 3.5 now appear after cue 2.
    // Neither should follow that cue back to the right.
    expect(shiftCues(early, [1], 0.75, linked)).toEqual(s);
    const late = shiftCues(s, [1], 2.5, linked);
    expect(late.effects![2].start).toBe(8.5);
    expect(shiftCues(late, [1], -2.5, linked)).toEqual(s);
  });

  it('rejects group conflicts atomically, while allowing simultaneous calls or distinct groups', () => {
    const s = show();
    const x = makeExecutor(2, [s.cues[1]]);
    s.executors!.push(x);
    s.take![0].executor = x.id;
    x.exclusive = s.executors![0].exclusive = 3;
    const before = structuredClone(s);
    expect(() => shiftCues(s, [1], -0.5, linked)).toThrow(/take event/);
    expect(s).toEqual(before);
    const tied = shiftCues(s, [1], -0.25, linked);
    expect(syncTakeIndices(s, tied)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const other = { ...s, executors: [s.executors![0], { ...x, exclusive: 2 }] };
    const shifted = shiftCues(other, [1], -0.5, linked);
    expect(syncTakeIndices(other, shifted)).toEqual([1, 2, 0, 3, 4, 5, 6]);
    // Failure in one branch never changes playback ownership in another.
    expect(shiftCues(shifted, [1], 0.5, linked)).toEqual(other);
  });

  it('reattaches only manually replaced or previously unlinked events by their new starts', () => {
    const s = show();
    const x = makeExecutor(2, [s.cues[1]]);
    s.executors!.push(x);
    s.take![0].executor = x.id;
    const advanced = shiftCues(s, [1], -0.75, linked);
    const manual = { ...advanced, take: advanced.take!.map((e, i) => (i === 2 ? { ...e, at: 3.875 } : e)) };
    const returned = shiftCues(manual, [1], 0.75, linked);
    expect(returned.take!.find((e) => e.executor === x.id)?.at).toBe(4.625);
    expect(returned.effects).toEqual(s.effects);
    const unlinked = shiftCues(advanced, [1], -0.25, { ...linked, linkTake: false });
    const relinked = shiftCues(unlinked, [1], 1, linked);
    expect(relinked.take!.find((e) => e.executor === x.id)?.at).toBe(4.75);
    expect(relinked.effects).toEqual(s.effects);
  });

  it('leaves the original intact if cue order, take order, or an effect would leave the show', () => {
    const s = show();
    s.effects!.at(-1)!.start = 119;
    s.take!.at(-1)!.at = 120;
    const original = structuredClone(s);
    expect(() => shiftCues(s, [1], -0.5, linked)).toThrow(/take event/);
    expect(() => shiftCues(s, [6], 1, { ...opts, linkFx: true })).toThrow(/FX/);
    expect(() => shiftCues(s, [6], 1, { ...opts, linkTake: true })).toThrow(/take event/);
    expect(shiftCues(s, [6], 1, opts).cues[6].time).toBe(106);
    for (const [ids, delta] of [
      [[1], -4],
      [[1], 4],
      [[6], 15],
      [[0], 1],
      [[1, 8], 1],
      [[1], Infinity],
      [[1], NaN],
    ] as [number[], number][]) {
      expect(() => shiftCues(s, ids, delta, linked)).toThrow();
    }
    expect(s).toEqual(original);
  });

  it.each(rates)('round trips labels across midnight at %s without rounding second values', (rate) => {
    const s = show();
    const options = { ...opts, rate, origin: framesPerDay(rate) - 30 };
    const label = formatCode(options.origin + 190, rate);
    const next = editSync(s, [2], 'move selected ' + label, options);
    expect(next.cues[2].time).toBe(190 / fps(rate));
    expect(editSync(s, [1], 'shift selected -2 frames', options).cues[1].time).toBe(4 - 2 / fps(rate));
    expect(snapTime(4.1385, 'frame', options, s)).toBe(Math.round(4.1385 * fps(rate)) / fps(rate));
  });
  it('checks skipped drop-frame labels and converts the first legal one', () => {
    const s = show(),
      rate = '29.97df';
    const o: SyncOptions = { ...opts, rate, origin: parseCode('00:00:55;00', rate) };
    expect(() => editSync(s, [2], 'move 3 00:01:00;01', o)).toThrow(/skip/);
    expect(editSync(s, [2], 'move 3 00:01:00;02', o).cues[2].time).toBe(150 / fps(rate));
  });
  it('uses the signed beat pickup and a supplied file-to-show tempo when present', () => {
    const s = show();
    expect(editSync(s, [1], 'snap selected beat', opts).cues[1].time).toBe(4.1875);
    const options = { ...opts, grid: { offset: 0.02, step: 1 } };
    expect(editSync(s, [1], 'snap selected beat', options).cues[1].time).toBe(4.02);
    expect(editSync(s, [1], 'shift selected 0.25 beats', options).cues[1].time).toBe(4.25);
    expect(snapTime(0.01, 'beat', { ...opts, grid: { offset: 0.4, step: 0.5 } }, s)).toBeCloseTo(-0.1);
    expect(() => snapTime(1, 'frame', { ...opts, origin: -1 }, s)).toThrow();
    expect(() => shiftCues(s, [1], 1, { ...opts, grid: { offset: 0, step: 0 } })).toThrow();
  });

  it('distinguishes peaks from exact musical sections, filters the anchor and never infers unknown sections', () => {
    const s = show();
    s.cues[1].name = 'Not tagged';
    s.cues[2].notes = 'Climax · private note';
    expect(syncTargets(s, [3, 0, 1, 1], 'selected')).toEqual([1, 3]);
    expect(syncTargets(s, [], 'all')).toEqual([1, 2, 3, 4, 5, 6]);
    expect(syncTargets(s, [], 'drop')).toEqual([3]);
    expect(syncTargets(s, [], 'climax')).toEqual([2, 6]);
    expect(syncTargets(s, [], 'peaks')).toEqual([2, 3, 6]);
    expect(() => syncTargets(s, [], 'groove')).toThrow();
    const brief = syncBrief(s, [2, 1, 0], opts);
    expect(brief.startsWith('Sync v1\n')).toBe(true);
    expect(JSON.parse(brief.slice(8))).toEqual({
      bpm: 120,
      duration: 120,
      ...opts,
      selected: [2, 3],
      roles: 'i-fdrbf',
    });
    expect(brief).not.toContain('private');
  });
});

describe('Editable synchronization requests', () => {
  it.each([
    ['Move the drop two frames earlier', 'shift drop -2 frames'],
    ['Delay the builds by half a beat', 'shift build 0.5 beats'],
    ['Shift cues 4 to 6 later by 120 ms', 'shift 4-6 120 ms'],
    ['Snap the drops to beats', 'snap drop beat'],
    ['Move cue 3 to 01:00:07:12', 'move 3 01:00:07:12'],
    ['Align the selected cues to the nearest frame', 'snap selected frame'],
    ['Advance the climaxes by 1.25 seconds', 'shift finale -1.25 seconds'],
    ['Move the peaks one frame earlier', 'shift peaks -1 frames'],
    ['Delay cue 2 by a quarter beat', 'shift 2 0.25 beats'],
    ['Shift selected -0.125 seconds', 'shift selected -0.125 seconds'],
  ])('drafts %s', (phrase, line) => {
    expect(draftSync(phrase)).toBe(line);
    expect(() => editSync(show(), [1], line, opts)).not.toThrow();
  });
  it('matches explicit times and preserves the input on unsupported, conflicting or partial steps', () => {
    const s = show();
    const original = structuredClone(s);
    const result = editSync(
      s,
      [2],
      draftSync('Move cue 3 to 01:00:07:12, delay cue 2 by 120 milliseconds'),
      linked,
    );
    expect(result.cues[2].time).toBe(7.4);
    expect(result.cues[1].time).toBe(4.12);
    for (const invalid of [
      'shift 1 1 frames',
      'move all 01:00:10:00',
      'shift 2 1.2 frames',
      'snap 1-3 beat',
      'snap 5-3 frame',
      'snap selected frame\nshift 3 1 seconds',
      'shift drop 1 ms\nsnap peaks beat',
      'shift 3 NaN seconds',
      'shift 2 1 ms extra',
      'shift 2 3 ms\n'.repeat(25),
      'move 3 01:00:70:03',
    ])
      expect(() => editSync(s, [2], invalid, opts), invalid).toThrow();
    for (const brief of [
      'delay cue 2 by -4 ms',
      'shift cues 4 to 6 by 2 frames',
      'move the verse 4 frames',
      'snap the group to a beat',
      'move the drop two frames earlier and enable output',
      'move all to 01:00:10:00',
      'snap cue 1 to beats',
      'move the drop 0.5 frames earlier',
      'delay builds by two frames later',
    ])
      expect(() => draftSync(brief), brief).toThrow();
    expect(s).toEqual(original);
  });
});
