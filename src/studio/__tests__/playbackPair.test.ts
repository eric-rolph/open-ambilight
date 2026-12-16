import { afterEach, expect, it, vi } from 'vitest';
import { makeExecutor } from '../executorDesign';
import { explainOutput } from '../explainOutput';
import type { Cue, Show } from '../model';
import { loadPlaybackPair, replayTime } from '../playbackPair';
import { createShow, fixture, makeLayer } from '../presets';
import { replaySamples, type PairResponse, type PlaybackPair, type Replay } from '../replayFrames';

const clock = { audio: 'clock' as const, sensitivity: 1 };
function rig(head = false) {
  const s = createShow('blank');
  s.fixtures = [fixture(head ? 'moving_head' : 'strip', 'center', .5, .5, .5, { id: 'a' })];
  s.duration = 4;
  s.master = s.levels.center = 1;
  s.cues = [0, 1.037, 2].map((time, i): Cue => ({
    time, id: 'q' + i, name: 'Private marker', notes: '', fade: 0, focus: {},
    layers: [makeLayer({ effect: 'solid', target: 'all', movement: 'hold', signal: 'off', level: 1,
      colors: ['#ff0000', '#ff0000', '#ff0000'] })],
  }));
  return s;
}

function collect(left: Show, right: Show, times: number[], replay: Replay) {
  const samples: PlaybackPair[] = [];
  const progress = vi.fn();
  replaySamples(left, right, times, replay, p => samples.push(structuredClone(p)), progress);
  return { samples, progress };
}

it('samples recorded executor changes on only the side owning the take, including on direct seeks', () => {
  const left = rig();
  const e = { ...makeExecutor(4, [left.cues[0]]), trackingPriority: 50, attack: 0, release: 0 };
  e.steps[0].tracking = { a: { 'cell:5:color': { kind: 'move', value: '#00ff00', owner: 'operator' } } };
  left.executors = [e];
  left.master = .5;
  left.levels.center = .8;
  const right = structuredClone(left);
  right.take = [{ executor: e.id, at: 1.12, action: 'go' }];
  const music = { audio: 'recording' as const, bins: new Uint8Array(256 * 40 * 4).fill(110), sensitivity: .8 };
  const rgb = (frame: PlaybackPair['before']) => Array.from(frame.rgb.get('a')!.slice(12, 15));
  for (const start of [undefined, 0]) {
    const { samples, progress } = collect(left, right, [1.5, .5, 1.5], { start, music });
    expect(samples.map(p => p.time)).toEqual([.5, 1.5]);
    expect(rgb(samples[0].after)).toEqual([102, 0, 0]);
    const p = samples[1];
    expect(rgb(p.before)).toEqual([102, 0, 0]);
    expect(rgb(p.after)).toEqual([0, 102, 0]);
    const point = explainOutput(right, { fixture: 1, cell: 5, attr: 'color', time: p.time }, music, { start: start ?? p.time });
    expect(rgb(p.after)).toEqual(point.rgb);
    expect(p.afterCue).toBe(point.cue);
    expect(p.history).toEqual({ ...point.history, audio: 'recording', sensitivity: .8, beforeTake: false, afterTake: true });
    expect(JSON.stringify(p.history)).not.toMatch(/bins|Private marker/);
    const total = start === undefined ? 2 : 61;
    expect(progress).toHaveBeenNthCalledWith(1, 0, total);
    expect(progress).toHaveBeenLastCalledWith(total, total);
  }
});

it('lights both sides with the shared recording spectrum and preserves it for another replay', () => {
  const left = rig();
  Object.assign(left.cues[0].layers[0], { signal: 'overall', amount: 1 });
  const right = structuredClone(left);
  const read = (p: PlaybackPair) => [p.before, p.after].map(side => side.rgb.get('a')![0]);
  const play = (music: Replay['music']) => read(collect(left, right, [.5], { start: 0, music }).samples[0]);
  expect(play(clock)).toEqual([0, 0]);
  const music = { audio: 'recording' as const, bins: new Uint8Array(256 * 40 * 4).fill(100), sensitivity: 1 };
  const levels = play(music);
  expect(levels[0]).toBeGreaterThan(0);
  expect(levels[1]).toBe(levels[0]);
  expect(play(music)).toEqual(levels);
});

it('replays every prior motor tick from a cue between regular frames, matching the output inspector', () => {
  const left = rig(true);
  left.cues[1].fade = .1;
  left.cues[0].tracking = { a: { pan: { kind: 'move', value: -110, owner: 'assistant' } } };
  const right = structuredClone(left);
  right.cues[1].tracking = { a: { pan: { kind: 'move', value: 120, owner: 'assistant' } } };
  const start = 1.037, target = start + .225;
  const { samples: [before, p] } = collect(left, right, [target, start], { start, music: clock });
  const { samples: [seek] } = collect(left, right, [target], { music: clock });
  expect(before.after.aim.get('a')).not.toEqual(p.after.aim.get('a'));
  expect(p.after.aim.get('a')).not.toEqual(p.before.aim.get('a'));
  expect(p.after.aim.get('a')).not.toEqual(seek.after.aim.get('a'));
  const capture = vi.fn();
  explainOutput(right, { fixture: 1, attr: 'pan', time: target }, clock, { start, capture });
  expect(capture).toHaveBeenCalledWith(p.after);
  expect(p.history.frames).toBe(10);
  expect(seek.history.frames).toBe(1);
});

it('validates every timestamp and both audio inputs before playing or exposing a frame', () => {
  const s = rig(), shorter = structuredClone(s);
  shorter.duration = 3;
  const visit = vi.fn();
  for (const times of [[], [1, Infinity], [1, NaN], [-1], [1, 3], [0, .001], [0, 3 - 1e-8]]) {
    expect(() => replaySamples(s, shorter, times, { music: clock, start: 0 }, visit)).toThrow();
  }
  for (const start of [NaN, -1, 1.1])
    expect(() => replaySamples(s, s, [1], { start, music: clock }, visit)).toThrow();
  for (const music of [{ ...clock, sensitivity: 0 }, { ...clock, audio: 'measured' as const },
    { ...clock, audio: 'recording' as const, bins: new Uint8Array(4 * 40 * 256) }])
    expect(() => replaySamples(s, shorter, [1], { music }, visit)).toThrow();
  expect(visit).not.toHaveBeenCalled();
});

afterEach(() => vi.unstubAllGlobals());

it('loads the preview worker only on demand and releases it on completion, faults and cancellation', async () => {
  const terminate = vi.fn(), postMessage = vi.fn(), progress = vi.fn();
  let send: (data: PairResponse) => void;
  vi.stubGlobal('Worker', class {
    terminate = terminate;
    postMessage = postMessage;
    onmessage!: (e: { data: PairResponse }) => void;
    constructor() { send = data => this.onmessage({ data }); }
  });
  const s = rig(), cancel = new AbortController();
  const load = () => loadPlaybackPair(s, s, 1, { music: clock }, cancel.signal, progress);
  const job = load();
  send!({ progress: { done: 1, total: 1 } });
  const pair = collect(s, s, [1], { music: clock }).samples[0];
  send!({ pair });
  await expect(job).resolves.toEqual(pair);
  expect(progress).toHaveBeenCalledWith(1, 1);
  const error = load();
  send!({ error: 'Preview failed' });
  await expect(error).rejects.toThrow(/Preview failed/);
  const pending = load();
  cancel.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await expect(load()).rejects.toMatchObject({ name: 'AbortError' });
  expect(terminate).toHaveBeenCalledTimes(3);
  expect(postMessage).toHaveBeenCalledTimes(3);
});

it('keeps a cue or recorded action when moving to the show grid', () => {
  const go = 30.205045000000002;
  expect(replayTime(0, go, go, 38)).toBe(30.225);
  expect(replayTime(go, go, go, 38)).toBe(go);
  expect(replayTime(0, 30.199, 20, 30.2)).toBe(30.175);
  expect(replayTime(0, go, 20, 38, true)).toBe(30.225);
  expect(replayTime(0, go, 20, 30.21, true)).toBeUndefined();
  expect(replayTime(0, go, go, 30.21)).toBeUndefined();
});
