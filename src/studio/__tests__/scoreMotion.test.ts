import { afterEach, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { markStudy } from '../markStudy';
import { planMarks } from '../marks';
import type { Show } from '../model';
import { recordingAnalysis } from '../nightfallRecording';
import { pixelDefaults } from '../pixelLook';
import { createShow, fixture, makeLayer } from '../presets';
import type { ScoreRequest, ScoreResponse } from '../scoreMotion.worker';
import { renderScoreSample, scoreSampler } from '../scoreSample';
import { createStackDemo } from '../stackRecipes';

function show() {
  const s = createShow('blank');
  s.duration = 12;
  s.master = s.levels.truss = 1;
  s.fixtures = [
    fixture('moving_head', 'truss', .2, .3, .4, { id: 'head' }),
    fixture('strip', 'truss', .2, .3, .4, { id: 'rail', dmxChannel: 9 }),
    fixture('matrix', 'truss', .2, .3, .4, { id: 'wall', dmxUniverse: 2 }),
  ];
  s.cues = [0, 4.037, 8].map((time, i) => ({
    time, id: 'cue' + i, name: 'Cue ' + i, focus: {}, notes: '', fade: .5,
    layers: [makeLayer({
      target: 'all', effect: 'concert', phaser: i ? 'moving_lasers' : 'firework_bursts',
      movement: 'hold', signal: 'off', level: 1,
    })],
  }));
  s.cues[0].tracking = { head: { pan: { kind: 'move', value: 90, owner: 'operator' } } };
  s.cues[1].pixels = { ...pixelDefaults, pattern: 'chevrons' };
  s.cues[2].tracking = { rail: { 'cell:4:color': { kind: 'move', value: '#ff00ff', owner: 'assistant' } } };
  return s;
}

function fresh(s: Show, t: number, audio = recordingAnalysis(t, 1)) {
  const engine = new ShowEngine();
  engine.prepare(s.fixtures);
  return renderScoreSample(engine, s, t, audio).frame;
}

it('resets moving-in-black marks for arbitrary seeks and repeated ticks through a fade', () => {
  const s = markStudy(createStackDemo());
  s.outputAimPreview = true;
  const move = planMarks(s).find(m => m.status === 'ready')!;
  const arrival = s.cues[move.target].time;
  const sample = scoreSampler(s);
  const crossing = (move.start + move.end) / 2;
  for (const t of [0, crossing, move.end, arrival + .2, crossing, move.start, arrival, crossing]) {
    expect(sample(t, recordingAnalysis(t, 1))).toEqual(fresh(s, t));
  }
});

afterEach(() => vi.unstubAllGlobals());

it('prepares each side once and forgets effects and wall history without sharing sampled buffers', async () => {
  const responses: ScoreResponse[] = [];
  const self = { onmessage: undefined as ((e: { data: ScoreRequest }) => void) | undefined,
    postMessage: (data: ScoreResponse) => responses.push(structuredClone(data)) };
  vi.stubGlobal('self', self);
  await import('../scoreMotion.worker');
  const left = show(), right = structuredClone(left);
  right.cues[1].pixels = undefined;
  right.cues[2].pixels = { ...pixelDefaults, pattern: 'ripple' };
  const hit = { ...EMPTY_AUDIO_ANALYSIS, active: true, kickOnset: 1, overall: .9, bass: .85 };
  const times = [1, 1.025, 1.05, 4.037, 4.18, 5, 5.05, 8.5, 6, 9, 0, 1];
  const samples = times.map((time, i) => ({ time, audio: i % 3 === 1 ? EMPTY_AUDIO_ANALYSIS : hit }));
  const prepare = vi.spyOn(ShowEngine.prototype, 'prepare');
  try {
    samples.forEach((data, i) => self.onmessage!({ data: i === 0 ? { ...data, setup: { left, right } } : data }));
    expect(prepare).toHaveBeenCalledTimes(2);
  } finally {
    prepare.mockRestore();
  }
  expect(responses).toEqual(samples.map(({ time, audio }) => ({
    time, before: fresh(left, time, audio), after: fresh(right, time, audio),
  })));
  expect(responses[5]).toMatchObject({ before: { matrixImage: true }, after: { matrixImage: false } });
  expect(responses[9]).toMatchObject({ before: { matrixImage: false }, after: { matrixImage: true } });
  self.onmessage!({ data: { ...samples[0], time: left.duration } });
  self.onmessage!({ data: samples[0] });
  expect(responses.slice(-2)).toEqual([{ error: expect.any(String) }, { error: expect.any(String) }]);
});
