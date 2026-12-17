import { expect, it } from 'vitest';
import { makeExecutor } from '../executorDesign';
import { createShow, fixture, makeLayer } from '../presets';
import { cadChannel } from '../cadChannels';
import { frameChannelSample } from '../frameChannelSample';
import { replayCursor } from '../replayFrames';
import { tracePlayer } from '../outputTrace';
import { nightfallShowcase } from '../nightfallShowcase';
import { productionNightfall } from '../nightfallRig';
import { validateShow } from '../model';

const clock = { audio: 'clock' as const, sensitivity: 1 };
function rig(head = false) {
  const show = createShow('blank');
  show.fixtures = [fixture(head ? 'moving_head' : 'strip', 'truss', 0.4, 0.5, 0.2, { id: 'light' })];
  show.duration = 4;
  show.master = show.levels.truss = 1;
  show.cues = [0, 1.037].map((time, i) => ({
    id: 'cue' + i,
    time,
    fade: 0,
    name: 'Cue ' + i,
    notes: '',
    focus: {},
    layers: [
      makeLayer({
        effect: 'solid',
        movement: 'hold',
        signal: 'off',
        level: 1,
        colors: ['#ff0000', '#ff0000', '#ff0000'],
      }),
    ],
  }));
  return validateShow(show);
}

it('distinguishes a recorded playback from the score, including a cell-specific override', () => {
  const before = rig();
  const executor = { ...makeExecutor(4, [before.cues[0]]), trackingPriority: 50, attack: 0 };
  executor.steps[0].tracking = {
    light: { 'cell:5:color': { kind: 'move', value: '#00ff00', owner: 'operator' } },
  };
  before.executors = [executor];
  const after = structuredClone(before);
  after.take = [{ executor: executor.id, at: 1.12, action: 'go' }];
  const time = 1.5;
  const input = { before, after, source: before, time, music: clock };
  const original = structuredClone(input);
  const score = frameChannelSample(input);
  expect(cadChannel(score.packet, 12)).toMatchObject({ from: 255, to: 255 });
  const playback = replayCursor(before, after, clock)(time, 0).history;
  const player = frameChannelSample({ ...input, playback });
  expect(cadChannel(player.packet, 12)).toMatchObject({ from: 255, to: 0 });
  expect(cadChannel(player.packet, 13)).toMatchObject({ from: 0, to: 255 });
  expect(input).toEqual(original);
  for (const bad of [
    { start: 1 },
    { frames: 2 },
    { rate: 25 },
    { afterTake: false },
    { audio: 'nightfall' as const },
    { sensitivity: 2 },
  ]) {
    expect(() => frameChannelSample({ ...input, playback: { ...playback, ...bad } })).toThrow(/history/);
  }
});

it('keeps audience flyouts out of both DMX paths and advances motor history at off-grid GO times', () => {
  const before = rig(true);
  const after = structuredClone(before);
  after.cues[0].layers[0].movement = 'canopy';
  const input = { before, after, source: before, time: 0.5, music: clock };
  const history = replayCursor(before, after, clock)(0.5, 0).history;
  for (const playback of [undefined, history]) {
    const { packet } = frameChannelSample({ ...input, playback });
    expect(
      Array.from({ length: packet.count }, (_, i) => cadChannel(packet, i)).every((r) => !r.changed),
    ).toBe(true);
  }
  const start = 1.037;
  const time = start + 0.225;
  after.cues[0].tracking = { light: { pan: { kind: 'move', value: -110, owner: 'operator' } } };
  after.cues[1].tracking = { light: { pan: { kind: 'move', value: 120, owner: 'operator' } } };
  after.cues[1].fade = 0.1;
  before.cues[1].time = 2;
  const replay = replayCursor(before, after, clock);
  const point = frameChannelSample({ ...input, time, playback: replay(time).history });
  const running = frameChannelSample({ ...input, time, playback: replay(time, start).history });
  expect(running).toMatchObject({ beforeIndex: 0, afterIndex: 1 });
  expect(running.packet.data).not.toEqual(point.packet.data);
  const reference = tracePlayer(after, clock, start);
  for (let i = 0; i <= 9; i++) {
    const packet = reference.read(i * 25);
    if (i === 9) expect(cadChannel(running.packet, 0).to).toBe(new DataView(packet.buffer).getUint8(10));
  }
});

it('keeps the local recording isolated when a replacement has different music', () => {
  const before = rig();
  before.beatSha256 = 'a'.repeat(64);
  Object.assign(before.cues[0].layers[0], { signal: 'overall', amount: 1 });
  const after = structuredClone(before);
  const music = { audio: 'recording' as const, sensitivity: 1, bins: new Uint8Array(256 * 40 * 4).fill(100) };
  const input = { before, after, source: before, time: 0.5, music };
  const same = frameChannelSample(input);
  expect(cadChannel(same.packet, 0).from).toBeGreaterThan(0);
  after.beatSha256 = 'b'.repeat(64);
  const other = frameChannelSample(input);
  expect(cadChannel(other.packet, 0)).toMatchObject({ from: 0, to: 0 });
  expect(other.signal).toBe('Neutral input');
  expect(music.bins[0]).toBe(100);
  expect(() => frameChannelSample({ ...input, time: before.duration })).toThrow(/inside both/);
});

it('compares all 40,440 patched addresses of Touring and Showcase at the first drop', () => {
  const before = productionNightfall();
  const after = nightfallShowcase();
  const sample = frameChannelSample({
    before,
    after,
    source: before,
    time: 31,
    music: { audio: 'measured', sensitivity: 1 },
  });
  expect(sample).toMatchObject({ beforeIndex: 6, afterIndex: 6, signal: 'Nightfall analysis' });
  expect(sample.packet.count).toBe(40440);
  let changes = 0;
  for (let i = 0; i < sample.packet.count; i++) if (cadChannel(sample.packet, i).changed) changes++;
  expect(changes).toBeGreaterThan(0);
});
