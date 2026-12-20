import { expect, it } from 'vitest';
import { cadChannel } from '../cadChannels';
import { prepareProduction } from '../cadProduction';
import { cadTimeline } from '../cadTimeline';
import { makeExecutor } from '../executorDesign';
import { makeFx } from '../fx';
import { FxPlan } from '../gpu/fx';
import { compareLab } from '../labCompare';
import { recordingHash, recordingLength } from '../nightfallRecording';
import { tracePlayer } from '../outputTrace';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { PlayerRenderer } from '../playerRenderer';
import { outputFrame, playbackCore } from '../playbackClock';
import { createShow, fixture, makeLayer } from '../presets';
import { exampleInput, runLab } from '../rigLab';
import { editTrackingBatch } from '../tracking';
import { rehearseRig } from '../virtualRig';

const music = { audio: 'clock', sensitivity: 1 } as const;

function bassProbe() {
  const show = createShow('blank');
  show.duration = recordingLength;
  show.beatOffset = 0;
  show.beatSha256 = recordingHash;
  show.master = show.levels.center = 1;
  show.fixtures = [fixture('spot', 'center', .5, .5, .5, { id: 'solo' })];
  show.cues = [{...show.cues[0], time: 0, fade: 0, layers: [makeLayer({
    effect: 'solid', signal: 'bass', amount: 1, target: 'all', level: 1, colors: ['#ff0000', '#ff0000', '#ff0000'],
  })]}];
  return { ...music, mode: 'timeline' as const, show };
}

it.each(['clock', 'nightfall', 'recording'] as const)('respects an explicit %s plan on a linked Nightfall score', audio => {
  const plan = { ...bassProbe(), audio };
  const bins = new Uint8Array(audio === 'recording' ? 7309 * 256 : 0);
  const player = new PlayerRenderer(plan, bins);
  const worker = playbackCore({ ...plan, rate:40, bins });
  worker.command('go', 0);
  let wire: Uint8Array<ArrayBuffer> | undefined;
  const report = rehearseRig({ plan, bins }, undefined, (packet, tick) => {
    const other = player.sample(tick * 25, tick === 0 ? { action: 'go' } : undefined);
    if (other.error) throw Error(other.error);
    if (other.packet.length !== packet.length || packet.some((v, i) => v !== other.packet[i]))
      throw Error('The portable player and rig differ at tick ' + tick);
    wire = outputFrame(worker, tick * 25, wire);
    if (wire.length !== packet.length || packet.some((v, i) => v !== wire![i]))
      throw Error('The playback worker and rig differ at tick ' + tick);
  });
  expect(report.signal).toBe(audio === 'recording' ? 'Nightfall measured' : audio);
  expect(report.frames).toBe(7309);
  expect(report.maxLit).toBe(audio === 'clock' ? 0 : 1);
});

it('scores measured markers only on explicit Nightfall rehearsals and validates the offline source', () => {
  expect(exampleInput('extended').measured).toBe(true);
  expect(exampleInput('compact').measured).toBe(true);
  const plan = bassProbe();
  const silent = runLab({ input: { plan }, faults: [] });
  expect(silent.markerSource).toBe('None');
  expect(silent.music).toEqual([]);
  const measured = runLab({ input: { plan, measured: true, prepare: true }, faults: [] });
  expect(measured.markerSource).toBe('Nightfall');
  expect(measured.music.length).toBeGreaterThan(0);
  expect(measured.result.signal).toBe('Nightfall measured');
  expect(measured.result.maxLit).toBe(1);
  expect(compareLab(measured, silent).incompatible).toEqual(['signal']);
  const recording = { ...plan, audio: 'recording' as const };
  expect(() => playbackCore({ ...recording, rate:40 })).toThrow(/recording data/i);
  expect(() => playbackCore({ ...plan, rate:40, measured:true, audio:'nightfall' })).toThrow(/measured Nightfall/i);
  expect(() => rehearseRig({ plan: recording })).toThrow(/spectrum length/i);
  expect(() => rehearseRig({ plan: recording, bins: new Uint8Array(256) })).toThrow(/recording length/i);
  expect(() => rehearseRig({ plan: recording, measured: true })).toThrow(/measured Nightfall/i);
  expect(() => rehearseRig({ plan, measured: true, bins: new Uint8Array(256) })).toThrow(/measured Nightfall/i);
  plan.show.duration = 120;
  expect(() => playbackCore({ ...plan, rate:40, measured:true })).toThrow(/measured Nightfall/i);
  expect(() => rehearseRig({ plan, measured: true })).toThrow(/measured Nightfall/i);
  plan.show.duration = recordingLength;
  plan.show.beatSha256 = 'a'.repeat(64);
  expect(() => rehearseRig({ plan, measured: true })).toThrow(/measured Nightfall/i);
});

function production() {
  const s = createShow('blank');
  s.duration = 6;
  s.master = s.levels.truss = s.levels.rim = 1;
  s.equipmentPreview = true;
  s.fixtures = [
    { ...applyPersonality(fixture('moving_head', 'truss', .4, .3, .7, { id: 'head' }),
      factory.find(p => p.catalog === 'rivale-42')!, true), zoomRate: 32 },
    fixture('strip', 'rim', .5, .5, .5, { id: 'rail', ledCount: 4, dmxChannel: 510 }),
  ];
  s.cues = s.cues.slice(0, 3).map((c, i) => ({
    ...c, time: 2 * i, fade: i ? .75 : 0, projection: { enabled: i !== 1 },
  }));
  s.effects = [makeFx('laser', 0, 6, s.bpm, 6)];
  const at = { owner: 'operator', operation: 'track', protect: true } as const;
  s.cues = editTrackingBatch(s.cues, [
    { ...at, id: 'rail', index: 0, attr: 'cell:2:color', value: '#00ff00' },
    { ...at, id: 'rail', index: 0, attr: 'cell:2:level', value: 1 },
    { ...at, id: 'head', index: 0, attr: 'pan', value: -20 },
    { ...at, id: 'head', index: 1, attr: 'pan', value: 20,
      keys: [{ time: 0, value: 20 }, { time: 2, value: 45 }] },
    { ...at, id: 'head', index: 1, attr: 'zoom', value: 10,
      keys: [{ time: 0, value: 10 }, { time: 2, value: 40 }] },
  ]);
  const gesture = { ...makeExecutor(3, [s.cues[0]]), trackingPriority: 80, attack: 0, release: 0 };
  gesture.steps[0].tracking = {
    rail: { 'cell:2:color': { kind: 'move', value: '#0000ff', owner: 'operator' } },
    head: { pan: { kind: 'move', value: -60, owner: 'operator' },
      zoom: { kind: 'move', value: 32, owner: 'operator' } },
  };
  s.executors = [gesture];
  s.take = [
    { at: 2.13, executor: gesture.id, action: 'go' },
    { at: 3.21, executor: gesture.id, action: 'off' },
  ];
  const review = prepareProduction(s, new Map(), 'velvet');
  expect(review.changed.size).toBeGreaterThan(0);
  return { before: s, after: review.show };
}

it('matches the rescored CAD history and cell across a universe break during a recorded motor override', () => {
  const { before, after } = production();
  const cad = cadTimeline(before, after, 1, music, 0, true);
  const lab: Uint8Array[] = [];
  const report = rehearseRig({ plan: { ...music, mode: 'timeline', show: after }, prepare: true }, undefined,
    packet => lab.push(packet.slice()));
  expect(report.mismatches).toEqual([]);
  expect(report).toMatchObject({ darkErrors: 0, positionErrors: 0, frames: 240, universes: 2 });
  const positions = new Set<number>();
  const zooms = new Set<number>();
  let changes = 0;
  let priorZoom: number | undefined;
  for (let tick = 80; tick < 160; tick++) {
    const channels = cad.channels();
    expect(channels.at).toBeCloseTo(tick / 40);
    expect(channels.count).toBe(54);
    const wire = lab[tick];
    for (let i = 0; i < channels.count; i++) {
      const slot = cadChannel(channels, i);
      const byte = 10 + (slot.universe - 1) * 514 + slot.channel - 1;
      if (slot.to !== wire[byte]) throw Error('Mismatch at tick ' + tick + ' slot ' + i);
      if (slot.changed) changes++;
    }
    // The last pixel on U1 occupies 510–512. Cell 2 starts on U2 at offset 524.
    const held = tick >= 86 && tick <= 128;
    const expected = held ? [0, 0, 255] : [0, 255, 0];
    expect([...wire.slice(524, 527)]).toEqual(expected);
    expect([...cad.current.motorAfter.rgb.get('rail')!.slice(3, 6)]).toEqual(expected);
    // Rivale Standard V117 uses 16-bit pan on 1/2 and zoom on 10/11.
    const pan = (wire[10] * 256 + wire[11]) * 540 / 65535 - 270;
    const zoom = 4 + (wire[19] * 256 + wire[20]) * 48 / 65535;
    const pose = cad.current.motorAfter.aim.get('head')!;
    expect(Math.abs(pose.pan - pan)).toBeLessThan(270 / 65535 + 1e-6);
    expect(Math.abs(pose.zoom! - zoom)).toBeLessThan(24 / 65535 + 1e-6);
    if (priorZoom !== undefined) expect(Math.abs(zoom - priorZoom)).toBeLessThan(32 / 40 + 48 / 65535);
    priorZoom = zoom;
    positions.add(pan);
    zooms.add(zoom);
    if (tick === 125) {
      expect(pan).toBeCloseTo(-60, 0);
      expect(zoom).toBeCloseTo(32, 0);
    }
    if (tick === 159) {
      expect(pan).toBeGreaterThan(0);
      expect(zoom).toBeGreaterThan(32);
    }
    cad.next();
  }
  expect(changes).toBeGreaterThan(0);
  expect(positions.size).toBeGreaterThan(10);
  expect(zooms.size).toBeGreaterThan(10);
});

it('releases and reclaims the gesture on seeks without sending simulated lasers to the packet', () => {
  const { after } = production();
  const trace = tracePlayer(after, music, 0);
  const renderer = new PlayerRenderer({ ...music, mode: 'timeline', show: { ...after, effects: [] } }, new Uint8Array());
  const fx = new FxPlan();
  renderer.sample(0, { action: 'go' });
  trace.read(0);
  for (const [i, time] of [2.9, 1.8, 3.4, 2.5, 4.5].entries()) {
    const ms = (i + 1) * 25;
    trace.player.command('seek', ms, time);
    const expected = trace.read(ms);
    const { error, packet } = renderer.sample(ms, { action: 'seek', value: time });
    expect(error).toBeUndefined();
    expect(packet).toEqual(expected);
    expect([...packet.slice(524, 527)]).toEqual(time >= 2.13 && time < 3.21 ? [0, 0, 255] : [0, 255, 0]);
    fx.populate(after, trace.player.preview.fxTime!, false);
    expect(fx.counts[2] > 0).toBe(time < 2 || time >= 4);
  }
});
