/** Synthetic rig and playback assertions for check_ai_tracking.py. No output transport. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EMPTY_AUDIO_ANALYSIS } from '../src/driver/audioReactive';
import { paintConsole } from '../src/studio/consoleInput';
import { ShowEngine } from '../src/studio/engine';
import { makeExecutor } from '../src/studio/executorDesign';
import { PlaybackRack } from '../src/studio/executorRuntime';
import { validateShow } from '../src/studio/model';
import { autoPatch, buildPatch, encodeDmx } from '../src/studio/patch';
import { applyPersonality } from '../src/studio/personalities';
import { createShow, fixture } from '../src/studio/presets';
import { buildPlan, planContext } from '../src/studio/showPlan';
import { recordEdits, setKept, fieldSource } from '../src/studio/programFields';
import { reviewProgram } from '../src/studio/programming';
import { touringModes } from '../src/studio/touring';
import { editTracking, instruction, trackingAt } from '../src/studio/tracking';
import { receiveRig } from '../src/studio/virtualRig';

const head = applyPersonality(
  fixture('moving_head', 'truss'),
  touringModes().find((p) => p.catalog === 'rivale-42')!,
  true,
);
const strip = fixture('strip', 'rim', 0.5, 0.8, 0.2, { ledCount: 8 });
const source = createShow('arena');
source.fixtures = autoPatch([head, strip]);
source.master = source.levels.rim = source.levels.truss = 1;
source.executors = [{ ...makeExecutor(1, source.cues.slice(0, 2)), trackingPriority: 50 }];
source.cues = editTracking(source.cues, {
  index: 0, id: head.id, attr: 'pan', operation: 'track', value: 27, owner: 'operator', protect: false,
});
const show = validateShow(source);
const pos = { cue: 1, fixture: 0, layer: 0 };
const cellPos = { ...pos, fixture: 1 };

let stage = 'plan and save';
function verify(commands: Record<string, string[]>) {
  const { aim, pattern, level, color, playback, optics, fan, assertion } = commands;
  const draft = buildPlan(show, pos, [...aim, ...optics, ...pattern, ...level, ...color, ...playback,
    ...fan, ...assertion].join('\n'));
  const saved = validateShow(JSON.parse(JSON.stringify(draft.show)));
  const { cues } = saved;
  stage = 'cue tracking and restore';
  const read = (i: number) => trackingAt(cues, cues[i]);
  const spot = read(1)?.get(head.id);
  assert.deepEqual(spot, { pan: -15, tilt: 12, zoom: 18, gobo: 'dots', indexedGobo: 'rivale-42:2@reverse33', blade4b: 0.23, moduleturn: -0.25 });
  assert.equal(instruction(cues[1], head.id, 'pan')?.owner, 'assistant');
  assert.equal(instruction(cues[2], head.id, 'pan')?.kind, 'restore');
  assert.equal(instruction(cues[2], head.id, 'pan')?.owner, 'operator');
  assert.deepEqual(read(2)?.get(head.id), { ...spot, pan: 27 });
  assert.equal(read(3)?.get(head.id)?.gobo, undefined);
  const cells = read(2)?.get(strip.id)?.cells;
  assert.equal(cells?.size, 1);
  assert.equal(cells?.get(3)?.level, 0.4);
  const shade = cells?.get(3)?.color;
  assert.ok(shade);
  stage = 'requested blue';
  const [r, g, b] = shade.slice(1).match(/../g)!.map((n) => parseInt(n, 16));
  assert.ok(b > r && b > g, 'Requested blue must be blue-dominant');

  // Compare the rendered cue with a receiver decoding its in-memory DMX bytes.
  stage = 'virtual DMX round trip';
  const engine = new ShowEngine();
  engine.prepare(saved.fixtures);
  const main = {
    cue: cues[1], show: saved, time: cues[1].time + 5, mix: 1, blackout: false, audio: EMPTY_AUDIO_ANALYSIS,
  };
  const frame = engine.render(main);
  assert.equal(frame.aim.get(head.id)?.gobo, 'dots');
  const patch = buildPatch(saved.fixtures);
  const wire = encodeDmx(patch, frame.rgb, false, engine.outputAim);
  const rx = { protocol: 'Art-Net' as const, start: 0, records: new Map() };
  receiveRig(wire, patch, rx);
  const decoded = paintConsole({ rgb: new Map(), aim: new Map() }, rx, 0, patch, saved);
  const pose = decoded.aim.get(head.id)!;
  for (const axis of ['pan', 'tilt', 'zoom'] as const) {
    assert.ok(Math.abs(pose[axis]! - spot![axis]!) < 0.005, axis + ' missed the 16-bit target');
  }
  stage = 'physical wheel and blade readback';
  assert.equal(pose.indexedGobo, 'rivale-42:2@reverse33');
  assert.ok(Math.abs(pose.native!.blade4b! - 0.23) < 1/255);
  assert.ok(Math.abs(pose.native!.moduleturn! + 0.25) < 1/127);
  const pixel = [...decoded.rgb.get(strip.id)!.slice(6, 9)];
  assert.deepEqual(pixel, [r, g, b].map((channel) => Math.round(channel * 102 / b)));
  // A preview pattern must never move the physical gobo wheel.
  const wheel = head.personality!.channels.findIndex((channel) => channel.name === 'Fixed gobo');
  assert.ok(wheel >= 0);
  assert.equal(rx.records.get(1).slots[wheel], 0);

  // On GO only pan changes hands. Once released, the main cue must resume.
  stage = 'executor ownership';
  const rack = new PlaybackRack();
  const executor = saved.executors![0];
  assert.equal(instruction(executor.steps[0], head.id, 'pan')?.owner, 'assistant');
  const renderAt = (t: number) => engine.render({ ...main, executors: rack.advance(t, saved.bpm) });
  rack.change(executor, 'go', 0, saved.bpm);
  const active = renderAt(1);
  const goPan = active.aim.get(head.id)?.pan;
  assert.equal(goPan, 38);
  assert.equal(engine.outputAim.get(head.id)?.pan, 38);
  assert.equal(active.aim.get(head.id)?.tilt, 12);
  assert.equal(active.aim.get(head.id)?.zoom, 18);
  assert.equal(active.aim.get(head.id)?.gobo, 'dots');
  assert.deepEqual([...active.rgb.get(strip.id)!.slice(6, 9)], pixel);
  stage = 'emitter fan and selective ownership';
  const peaks = (f: typeof active) => [3,4,5].map(i => Math.max(...f.rgb.get(strip.id)!.slice(3*i,3*i+3)));
  const fanPeaks = peaks(active);
  assert.deepEqual(fanPeaks, [51,128,204]);
  assert.deepEqual(executor.steps[1].assert, { fixtures: { [strip.id]: ['cell:5:level'] } });
  const competing = { ...makeExecutor(2, cues.slice(0, 1)), trackingPriority: 50, attack: 0, release: 0 };
  competing.steps[0].tracking = { [strip.id]: { level: { kind: 'move', owner: 'operator', value: 1 } } };
  rack.change(competing, 'go', 1.2, saved.bpm);
  assert.deepEqual(peaks(renderAt(1.4)), [255,255,255]);
  rack.change(executor, 'go', 2, saved.bpm);
  const reclaimed = peaks(renderAt(5));
  assert.deepEqual(reclaimed, [255,128,255]);
  rack.change(competing, 'off', 5.1, saved.bpm);
  rack.change(executor, 'off', 5.2, saved.bpm);
  const offPan = renderAt(6).aim.get(head.id)?.pan;
  assert.equal(offPan, -15);
  assert.equal(engine.outputAim.get(head.id)?.pan, -15);

  // Re-evaluate the actual proposals after a human lock or a patch change.
  stage = 'lock and patch revalidation';
  const locked = editTracking(show.cues, {
    id: head.id, index: 0, attr: 'pan', operation: 'track', value: 27, owner: 'operator',
  });
  assert.throws(() => buildPlan({ ...show, cues: locked }, pos, aim.join('\n')), /protected pan/i);
  const smaller = { ...show, fixtures: autoPatch([head, { ...strip, ledCount: 2 }]) };
  assert.throws(() => buildPlan(smaller, cellPos, color.join('\n')), /cell.*patch/i);
  const fixedLens = fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id: head.id });
  const replacement = { ...show, fixtures: autoPatch([fixedLens, strip]) };
  assert.throws(() => buildPlan(replacement, pos, aim.join('\n')), /no zoom mapping/i);
  for(const move of optics) assert.throws(() => buildPlan(replacement,pos,move), /slot|framing|mapping/i);
  assert.equal(instruction(show.cues[1], head.id, 'pan'), undefined);
  stage = 'human layer versus carried provider override';
  const programmed = structuredClone(show);
  const layer = programmed.cues[2].layers[0];
  layer.target = 'truss';
  layer.zoom = 23;
  recordEdits(show, programmed, 'operator');
  assert.throws(() => buildPlan(programmed, pos, aim.join('\n')), /protected zoom/i);
  const rescore = buildPlan(programmed, pos, 'rescore prism').show;
  const kept = rescore.cues[2].layers.find(l=>l.id===layer.id)!;
  assert.equal(fieldSource(kept,'zoom'),'operator');
  assert.equal(kept.zoom,23);
  setKept(layer,'zoom',false);
  const accepted = buildPlan(programmed, pos, aim.join('\n')).show;
  const restoredOwner = instruction(accepted.cues[1], head.id, 'zoom')?.owner;
  assert.equal(restoredOwner,'assistant');
  const replay = buildPlan(saved,pos,'rescore prism').show;
  const review = reviewProgram(saved.cues,replay.cues,saved.duration,replay.duration);
  assert.ok(review.ok);
  assert.equal(review.tracking.carried,review.tracking.total);
  const trackedCues = replay.cues.filter(c=>c.tracking).length;
  const { pan, tilt, zoom } = pose;
  return {
    commands: draft.steps.length,
    programming: {zoomOwner:fieldSource(kept,'zoom'), zoom:kept.zoom, overrideRejected:true, restoredOwner, trackedCues},
    blue: shade,
    decoded: { pan, tilt, zoom, pixel, indexedGobo: pose.indexedGobo, blade4b:pose.native?.blade4b, moduleturn:pose.native?.moduleturn },
    executor: { goPan, offPan },
    emitters: { fanPeaks, reclaimed },
    rejected: ['protected pan', 'missing cell', 'unmapped zoom', 'unmapped optics'],
  };
}

if (process.argv[2] === 'context') {
  console.log(JSON.stringify({ head: planContext(show, pos), strip: planContext(show, cellPos) }));
} else {
  try {
    console.log(JSON.stringify(verify(JSON.parse(readFileSync(0, 'utf8')))));
  } catch {
    // Only report a fixed label. An assertion failure can contain the model response.
    console.log(JSON.stringify({ failed: stage }));
    process.exitCode = 1;
  }
}
