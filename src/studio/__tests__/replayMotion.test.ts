import { afterEach, expect, it, vi } from 'vitest';
import { markStudy } from '../markStudy';
import { planMarks } from '../marks';
import { createStackDemo } from '../stackRecipes';
import { makeExecutor } from '../executorDesign';
import type { Cue } from '../model';
import { tracePlayer } from '../outputTrace';
import { createShow, fixture, makeLayer } from '../presets';
import { replaySamples, type PlaybackPair } from '../replayFrames';
import { replayMotion, type MotionRequest, type MotionResponse } from '../replayMotion';

type Start = Extract<MotionRequest, { kind: 'start' }>;

function setup(mode: Start['mode']): Start {
  const left = createShow('blank');
  left.fixtures = [
    fixture('moving_head', 'center', .5, .5, .5, { id: 'head', name: 'Private head' }),
    fixture('strip', 'center', .5, .5, .5, { id: 'strip', dmxChannel: 9 }),
  ];
  left.duration = 3;
  left.beatSha256 = 'a'.repeat(64);
  left.beatOffset = 0;
  left.master = left.levels.center = 1;
  left.cues = [0, 1.025, 2].map((time, i): Cue => ({
    time, id: 'q' + i, name: 'Cue ' + i, notes: '', fade: .1, focus: {},
    layers: [makeLayer({ target: 'all', movement: 'hold', signal: 'off',
      effect: 'solid', colors: ['#ff0000', '#ff0000', '#ff0000'], level: 1 })],
  }));
  left.cues[0].tracking = { head: { pan: { kind: 'move', value: -110, owner: 'operator' } } };
  const right = structuredClone(left);
  right.cues[1].time = 1.037;
  right.cues[1].tracking = { head: { pan: { kind: 'move', value: 120, owner: 'assistant' } } };
  const e = { ...makeExecutor(4, [right.cues[0]]), trackingPriority: 50, attack: 0, release: 0 };
  e.steps[0].tracking = { strip: { 'cell:5:color': { kind: 'move', value: '#00ff00', owner: 'operator' } } };
  right.executors = [e];
  right.take = [{ executor: e.id, at: 1.12, action: 'go' }, { executor: e.id, at: 1.7, action: 'off' }];
  const music = { audio: 'recording' as const, sensitivity: .8, bins: new Uint8Array(256 * 40 * 3).fill(88) };
  return { kind: 'start', left, right, music, mode, time: 1, report: .937 };
}

afterEach(() => vi.unstubAllGlobals());

it.each(['take', 'cue', 'start', 'report'] as const)(
  '%s reproduces independent samples through a fade, recorded overrides, sparse ticks and loops', mode => {
    const request = setup(mode);
    const { left, right, music, report } = request;
    const sample = replayMotion(request);
    const times = mode === 'start' ? [1, 1.025, 1.1, 1.125, 1.25, 1.25, 1.1, 1.75, 2, 1.125] :
      mode === 'report' ? [1.012, 1.037, 1.112, 1.137, 1.262, 1.262, 1.112, 1.737, 2.012, 1.137] :
        [1, 1.037, 1.112, 1.137, 1.262, 1.262, 1.112, 1.737, 2, 1.137];
    for (const time of times) {
      const start = mode === 'start' ? 0 : mode === 'take' ? undefined : mode === 'report' ? report :
        time >= 2 ? 2 : time >= 1.037 ? 1.037 : 0;
      const actual = sample(time);
      let point: PlaybackPair;
      replaySamples(left, right, [time], { start, music }, pair => point = pair);
      expect(actual).toEqual(point!);
      const trace = tracePlayer(right, music, start ?? time);
      const player = trace.player;
      const steps = start === undefined ? 0 : Math.round((time - start) * 40);
      for (let i = 0; i <= steps; i++) player.tick(25 * i);
      expect(actual.after).toEqual(player.preview);
      expect(actual.wallMusic).toEqual(trace.analysis);
      expect(actual.history.frames).toBe(steps + 1);
      expect(actual.history.start).toBe(start ?? time);
      expect([...actual.before.rgb.get('strip')!.slice(12, 15)]).toEqual([255, 0, 0]);
      expect([...actual.after.rgb.get('strip')!.slice(12, 15)]).toEqual(
        time >= 1.12 && time < 1.7 ? [0, 255, 0] : [255, 0, 0]);
    }
  },
);

it('keeps generated, unlinked, retimed and mismatched spectra out of both walls', () => {
  const req = setup('take');
  for (const audio of ['clock', 'nightfall'] as const)
    expect(replayMotion({ ...req, music: { audio, sensitivity: 1 } })(1)).not.toHaveProperty('wallMusic');
  req.right.beatSha256 = 'b'.repeat(64);
  expect(replayMotion(req)(1)).not.toHaveProperty('wallMusic');
  req.right.beatSha256 = req.left.beatSha256;
  req.right.duration += .01;
  expect(replayMotion(req)(1)).not.toHaveProperty('wallMusic');
  req.right.duration = req.left.duration;
  req.left.beatSha256 = req.right.beatSha256 = undefined;
  expect(replayMotion(req)(1)).not.toHaveProperty('wallMusic');
});

it('rebuilds prepositioning, motion and concert effects without carrying previous seek history', () => {
  const show = markStudy(createStackDemo());
  const move = planMarks(show).find(m => m.status === 'ready')!;
  expect(move).toBeDefined();
  const right = structuredClone(show);
  right.outputAimPreview = true;
  for (const c of right.cues) {
    const layer = c.layers.find(l => l.target !== 'truss');
    if (layer) Object.assign(layer, { effect: 'concert', signal: 'overall', amount: .9 });
  }
  const music = {
    audio: 'recording' as const, sensitivity: 1.25,
    bins: Uint8Array.from({ length: Math.round(show.duration * 40) * 256 },
      (_, i) => (i * 73 + (i >>> 8) * 17) % 255),
  };
  const sample = replayMotion({ kind: 'start', left: show, right, music, mode: 'take', time: 0 });
  const cross = (move.start + move.end) / 2;
  const arrival = show.cues[move.target].time;
  const times = [move.start, cross, cross + .025, move.end, arrival, arrival + .175,
    move.start, arrival + .175, arrival - .025, cross, .125];
  for (const t of times) {
    const pair = sample(t);
    for (const [side, rig] of [['before', show], ['after', right]] as const) {
      const fresh = tracePlayer(rig, music, t).player;
      fresh.tick(0);
      expect(pair[side]).toEqual(fresh.preview);
    }
  }
  const head = show.fixtures[move.fixture].id;
  expect(sample(move.start).before.aim.get(head)).not.toEqual(sample(move.end).before.aim.get(head));
});

it('keeps player history between requests and advances every skipped motor tick exactly once', () => {
  const sample = replayMotion(setup('cue'));
  const tick = vi.fn();
  sample(1.037, tick);
  sample(1.262, tick);
  sample(1.262, tick);
  expect(tick).toHaveBeenCalledTimes(10);
  const back = sample(1.087, tick);
  expect(tick).toHaveBeenCalledTimes(13);
  expect(back.history.frames).toBe(3);
  expect(sample(2, tick).history.frames).toBe(1);
  expect(tick).toHaveBeenCalledTimes(14);
});

it('rejects bad anchors, incompatible recordings, off-grid ticks and samples outside the common span', () => {
  const start = setup('report');
  expect(() => replayMotion({ ...start, report: undefined })).toThrow(/report/);
  expect(() => replayMotion(start)(.5)).toThrow(/start/i);
  expect(() => replayMotion(start)(2.3)).toThrow(/40 Hz/);
  start.left.duration = 2;
  expect(() => replayMotion(start)).toThrow(/Recording analysis/);
  start.music = { audio: 'clock', sensitivity: 1 };
  for (const t of [NaN, -1, 2, Infinity]) expect(() => replayMotion(start)(t)).toThrow(/inside both/);
});

it('returns one cloned pair per request, withholds internal errors and clears a failed worker session', async () => {
  const replies: MotionResponse[] = [];
  const self = { onmessage: undefined as ((e: { data: MotionRequest }) => void) | undefined,
    postMessage: (data: MotionResponse) => replies.push(structuredClone(data)) };
  vi.stubGlobal('self', self);
  await import('../replayMotion.worker');
  const send = (data: MotionRequest) => self.onmessage!({ data });
  const request = setup('start');
  send(request);
  send({ kind: 'sample', time: 1.15 });
  expect(replies.filter(r => 'pair' in r)).toMatchObject([{ pair: { time: 1 } }, { pair: { time: 1.15 } }]);
  const [first, second] = replies.filter(r => 'pair' in r);
  expect(first.pair.after.rgb.get('strip')).not.toEqual(second.pair.after.rgb.get('strip'));
  send({ kind: 'sample', time: 1.037 });
  expect(replies.at(-1)).toMatchObject({ error: expect.stringMatching(/40 Hz/) });
  send({ kind: 'sample', time: 1.2 });
  expect(replies.at(-1)).toMatchObject({ error: expect.stringMatching(/Start a comparison/) });
  request.right.fixtures[1].dmxChannel = 1;
  send(request);
  expect(replies.at(-1)).toEqual({ error: 'Playback stopped. Check the patch and show settings.' });
});
