import { expect, it, vi } from 'vitest';
import { createShow, fixture, makeLayer } from '../presets';
import { makeExecutor } from '../executorDesign';
import { makeFx } from '../fx';
import { productionNightfall } from '../nightfallRig';
import { recordingAnalysis } from '../nightfallRecording';
import { PlayerCore } from '../playerCore';
import { playerSignal } from '../playerRenderer';
import { encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { vl3600 } from '../vl3600';
import { readFseq } from '../fseq';
import { createFseqSampler, fseqSize, renderFseq, renderFseqWorker, type FseqRequest } from '../fseqRender';
import type { Cue, Show } from '../model';

function rig() {
  const s = createShow('blank');
  s.duration = 3;
  s.master = s.levels.center = 1;
  s.fixtures = [fixture('strip', 'center', 0.3, 0.3, 0.4, { id: 'front', ledCount: 120, profile: 'rgb' })];
  s.cues = ['#ff0000', '#0000ff'].map((color, i): Cue => ({
    id: 'c' + i,
    time: i,
    fade: i,
    name: 'Cue ' + i,
    notes: '',
    focus: {},
    layers: [makeLayer({ effect: 'solid', level: 1, signal: 'off', colors: [color, color, color] })],
  }));
  return s;
}

function request(show = rig()): FseqRequest {
  return { show, start: 0, end: show.duration, stepMs: 25, audio: 'clock', sensitivity: 1 };
}

// Decode an OAD packet directory independently of the renderer and the patch span table.
function linear(packet: Uint8Array, width: number) {
  const result = new Uint8Array(width);
  const view = new DataView(packet.buffer, packet.byteOffset, packet.length);
  for (let i = 0; i < view.getUint16(4); i++) {
    const record = 8 + 514 * i,
      off = (view.getUint16(record) - 1) * 512;
    result.set(packet.subarray(record + 2, record + 2 + Math.min(512, width - off)), off);
  }
  return result;
}

it('renders a compact 120-pixel timeline with master, group fader and cue fade', () => {
  const s = rig();
  s.master = 0.8;
  s.levels.center = 0.5;
  const progress: number[] = [];
  const file = renderFseq(request(s), (fraction) => progress.push(fraction));
  expect(file.length).toBe(32 + 360 * 120);
  const f = readFseq(file);
  expect(f).toMatchObject({ channels: 360, frames: 120, stepMs: 25 });
  expect([...f.frame(0).slice(0, 3)]).toEqual([102, 0, 0]);
  expect([...f.frame(60).slice(0, 3)]).toEqual([51, 0, 51]);
  expect([...f.frame(119).slice(-3)]).toEqual([0, 0, 102]);
  expect(progress[0]).toBe(0);
  expect(progress.at(-1)).toBe(1);
  expect(progress.every((p, i) => !i || p > progress[i - 1])).toBe(true);
  // File IDs are independent. The entire frame payload must repeat.
  expect(renderFseq(request(s)).subarray(32)).toEqual(file.subarray(32));
});

it('retains absolute universe gaps, split-pixel padding, four-byte alignment and muted allocations', () => {
  const s = rig();
  s.fixtures[0].dmxUniverse = 3;
  s.fixtures[0].dmxChannel = 508;
  s.fixtures.push(
    fixture('moving_head', 'center', 0.4, 0.6, 0.5, {
      id: 'muted',
      profile: 'head',
      enabled: false,
      dmxUniverse: 1,
      dmxChannel: 1,
    }),
  );
  const q = { ...request(s), end: 0.1 };
  const size = fseqSize(s, 0, 0.1, 25);
  expect(size).toMatchObject({ channels: 1896, frames: 4, universes: [1, 3, 4], enabled: 1, warmup: 0 });
  const file = renderFseq(q);
  expect(file.length).toBe(size.bytes);
  const frame = readFseq(file).frame(0);
  expect(frame.subarray(0, 1531).every((n) => n === 0)).toBe(true);
  expect([...frame.subarray(1531, 1539)]).toEqual([255, 0, 0, 0, 0, 255, 0, 0]);
  expect([...frame.slice(-6)]).toEqual([255, 0, 0, 0, 0, 0]);
});

it('renders the actual 400-fixture Red Rocks profile patch from Nightfall audio with no FX tracks', () => {
  const s = productionNightfall(false, 'redrocks');
  const size = fseqSize(s, 0, s.duration, 25);
  expect(size).toMatchObject({ channels: 51584, frames: 7309, bytes: 377027488, enabled: 400 });
  expect(size.universes.length).toBe(101);
  const q: FseqRequest = { ...request(s), audio: 'measured', end: 0.175 };
  const file = renderFseq(q);
  const f = readFseq(file);
  const player = new PlayerCore(s, 'timeline', (t) => recordingAnalysis(t, 1));
  player.command('go', 0);
  for (let i = 0; i < f.frames; i++) {
    const frame = player.tick(i * 25);
    const packet = encodeDmx(player.patch, frame.rgb, false, frame.aim);
    const expected = linear(packet, f.channels);
    expect(f.frame(i).every((value, k) => value === expected[k])).toBe(true);
  }
  const omitted = renderFseq({ ...q, show: { ...s, effects: undefined } });
  expect(file.subarray(32).every((value, i) => value === omitted[32 + i])).toBe(true);
  expect(s.effects?.length).toBeGreaterThan(0);
});

it.each([20, 25, 40, 50, 100])(
  'replays true motion, fades and executor take across forward and reverse seeks at %d ms',
  (stepMs) => {
    const s = rig();
    s.fixtures = [
      applyPersonality(fixture('moving_head', 'center', 0.4, 0.2, 0.1, { id: 'front' }), vl3600(true), true),
    ];
    s.cues[0].focus.front = { pan: -100, tilt: 12 };
    s.cues[1].focus.front = { pan: 60, tilt: -15 };
    const e = makeExecutor(1, [s.cues[1]]);
    s.executors = [e];
    s.take = [
      { at: 1.3, action: 'go', executor: e.id },
      { at: 1.8, action: 'off', executor: e.id },
    ];
    const q = { ...request(s), stepMs };
    const f = readFseq(renderFseq(q));
    const span = { ...q, start: 1.2, end: 2.205 };
    const short = readFseq(renderFseq(span));
    const sampler = createFseqSampler(span);
    const old = sampler(2);
    old.fill(255);
    for (const i of [3, 0, 0, 2, 7, 1, short.frames - 1]) {
      const expected = f.frame(i + 1200 / stepMs);
      expect(short.frame(i)).toEqual(expected);
      expect(sampler(i)).toEqual(expected);
    }
    s.master = 0;
    expect(sampler(1)).toEqual(short.frame(1));
    for (const i of [-1, 0.5, NaN, short.frames]) expect(() => sampler(i)).toThrow(/frame/);
  },
);

it('matches player spectra and demo synth audio, without consuming the source analysis', () => {
  const s = rig();
  s.cues[0].layers[0].signal = 'bass';
  s.cues[0].layers[0].amount = 1;
  const bins = Uint8Array.from({ length: 3 * 40 * 256 }, (_, i) => ((i >> 8) % 8 < 3 ? 240 : 40)),
    retained = bins.slice();
  for (const audio of ['recording', 'nightfall'] as const) {
    const q = { ...request(s), audio, bins, sensitivity: 1.5, start: 0.205, end: 0.405 };
    const file = readFseq(renderFseq(q));
    const p = new PlayerCore(s, 'timeline', playerSignal({ ...q, mode: 'timeline' }, bins));
    p.command('go', 0);
    for (let t = 0; t < 205; t += 25) p.tick(t);
    for (let i = 0; i < file.frames; i++) {
      const frame = p.tick(205 + i * 25);
      expect(file.frame(i)).toEqual(linear(encodeDmx(p.patch, frame.rgb, false, frame.aim), file.channels));
    }
    expect(file.frames).toBe(8);
  }
  expect(bins).toEqual(retained);
});

it('never serializes simulated special effects or arbitrary nonzero fixed custom controls', () => {
  const s = rig();
  const baseline = renderFseq(request(s));
  s.effects = (['laser', 'flame', 'fog'] as const).map((kind) => makeFx(kind, 0, 3, 120));
  expect(renderFseq(request(s)).subarray(32)).toEqual(baseline.subarray(32));
  s.fixtures = [
    applyPersonality(
      fixture('spot', 'center'),
      {
        manufacturer: 'Workshop',
        name: 'Review',
        mode: 'Custom',
        cells: 1,
        panRange: 180,
        tiltRange: 90,
        channels: [
          { name: 'Dim', role: 'dimmer' },
          { name: 'Custom', role: 'fixed', value: 255 },
        ],
      },
      true,
    ),
  ];
  expect(() => renderFseq(request(s))).toThrow(/fixed/);
});

it('rejects invalid inputs before allocating a large output or starting a cancelled worker', async () => {
  const q = request();
  for (const fields of [
    { start: -1 },
    { end: 4 },
    { start: 2, end: 2 },
    { end: NaN },
    { stepMs: 30 },
    { stepMs: 0 },
    { sensitivity: 9 },
    { audio: 'measured' as const },
    { audio: 'recording' as const, bins: new Uint8Array(256) },
  ])
    expect(() => renderFseq({ ...q, ...fields })).toThrow();
  const s = q.show;
  expect(() => fseqSize({ ...s, duration: 13000 }, 0, 13000, 25)).toThrow(/500,000 frames/);
  s.fixtures[0].dmxUniverse = 32768;
  expect(() => fseqSize(s, 0, 3, 25)).toThrow(/512 MiB/);
  expect(() => fseqSize(s, 0, 0.025, 25)).toThrow(/1,048,576/);
  s.fixtures[0].enabled = false;
  expect(() => renderFseq(q)).toThrow(/enabled/);
  s.fixtures[0].enabled = true;
  s.fixtures.push({ ...s.fixtures[0], id: 'other' });
  expect(() => renderFseq(q)).toThrow(/Overlap/);
  const abort = new AbortController();
  abort.abort();
  const progress = vi.fn();
  await expect(renderFseqWorker(request(), abort.signal, progress)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(progress).not.toHaveBeenCalled();
});
