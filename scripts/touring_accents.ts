/** Isolated transfer on a synthetic variant of Nightfall. No output or armed show file. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { cadChannel } from '../src/studio/cadChannels';
import { activeFixtureIds, prepareProduction, virtualReplacements } from '../src/studio/cadProduction';
import { cadTimeline } from '../src/studio/cadTimeline';
import { History } from '../src/studio/history';
import { validateShow } from '../src/studio/model';
import { type LabFault } from '../src/studio/labFaults';
import { productionNightfall } from '../src/studio/nightfallRig';
import { buildPatch } from '../src/studio/patch';
import { factory } from '../src/studio/patchCommands';
import { applyPersonality } from '../src/studio/personalities';
import { makeLayer } from '../src/studio/presets';
import { defaultFaults, runLab, type LabRequest } from '../src/studio/rigLab';
import { serializeTourShow } from '../src/studio/tourShow';

const { values } = parseArgs({ options: {
  out: { type: 'string' }, 'strict-timing': { type: 'boolean' },
  telemetry: { type: 'boolean' },
} });
const original = productionNightfall(false, 'redrocks');
// Seed two floor positions without wheel instructions. Leave the other
// 398 fixture addresses, all cue times and the public demo alone.
const flash = original.fixtures[169], spin = original.fixtures[171];
for (const [f, key] of [[flash, 'color-strike-m-30'], [spin, 'ayrton-cobra-39']] as const) {
  assert(!original.cues.some(c => c.tracking?.[f.id]));
  Object.assign(f, applyPersonality(f, factory.find(p => p.catalog === key)!, true));
}
assert.deepEqual([flash.dmxUniverse, flash.dmxChannel, spin.dmxUniverse, spin.dmxChannel], [22, 69, 22, 205]);
const solid = { effect: 'solid', signal: 'off', level: 1, colors: ['#ffffff', '#ffffff', '#ffffff'] } as const;
for (const i of [6, 7]) {
  const on = i === 6;
  original.cues[i].layers.unshift(
    makeLayer({ ...solid, colors: [...solid.colors], id: 'flash-' + i, name: 'Pulse', mask: [flash.id],
      strobe: on ? { mode: 'pulse', rate: 13, duty: .36, tube: .72 } : { mode: 'open', rate: 0, tube: 0 },
      program: { origin: 'assistant', fields: { strobe: 'operator' } } }),
    makeLayer({ ...solid, colors: [...solid.colors], id: 'spin-' + i, name: 'Spin', mask: [spin.id],
      panSpin: on ? .5 : 0, tiltSpin: on ? -.5 : 0,
      program: { origin: 'assistant', fields: { panSpin: 'operator', tiltSpin: 'operator' } } }),
  );
}
const local = validateShow(original);
const before = serializeTourShow(local);
const history = new History(local);
assert.throws(() => prepareProduction(local, new Map([[flash.id, 'jdc1-easy-11']]), ''), /strobe/i);
const draft = prepareProduction(local, new Map([[flash.id, 'jdc1-normal-23']]), 'velvet');
assert(draft.summary?.includes('Four stems'));
assert(draft.pickups.length > 0);
assert(draft.changed.size > 0);
const approved = draft.show;
const mode = (show: typeof local, id: string) => show.fixtures.find(f => f.id === id)!.personality!.catalog;
assert.equal(mode(local, flash.id), 'color-strike-m-30');
assert.equal(mode(approved, flash.id), 'jdc1-normal-23');
assert.equal(mode(approved, spin.id), 'ayrton-cobra-39');
assert.deepEqual(approved.fixtures.filter(f => !f.enabled).map(f => f.id), [flash.id]);
const preview = virtualReplacements(activeFixtureIds(local), approved, draft.auditionIds);
assert.equal(preview.fixtures.filter(f => f.enabled).length, 400);
for (const i of [6, 7]) for (const old of local.cues[i].layers.slice(0, 2)) {
  const next = approved.cues[i].layers.find(l => l.id === old.id)!;
  assert(next);
  for (const key of ['strobe', 'panSpin', 'tiltSpin'] as const) {
    if (old[key] === undefined) continue;
    assert.deepEqual(next[key], old[key]);
    assert.equal(next.program?.fields?.[key], 'operator');
  }
}

// Verify the transferred slots at the drop and after the next fade, including
// motor history from the start. Compare addresses independently of channel order.
function read(cue: number, offset: number, right = preview) {
  const fraction = offset / (local.cues[cue + 1].time - local.cues[cue].time);
  const timeline = cadTimeline(local, right, cue, { audio: 'measured', sensitivity: 1 }, fraction, true);
  const packet = timeline.channels();
  const bytes = new Map<number, ReturnType<typeof cadChannel>>();
  for (let j = 0; j < packet.count; j++) {
    const c = cadChannel(packet, j);
    if (c.universe === 22) bytes.set(c.channel, c);
  }
  assert(Math.abs(packet.at - local.cues[cue].time - offset) < 1e-8);
  return { time: packet.at, historyFrames: timeline.current.historyFrames,
    source: [74, 84, 81].map(n => bytes.get(n)!.from),
    replacement: [73, 72, 75].map(n => bytes.get(n)!.to),
    spinFrom: [210, 211, 212].map(n => bytes.get(n)!.from),
    spinTo: [210, 211, 212].map(n => bytes.get(n)!.to) };
}
const drop = read(6, 0);
assert.deepEqual(drop.source, [128, 92, 184]);
assert.deepEqual(drop.replacement, [132, 92, 184]);
assert.deepEqual(drop.spinFrom, [159, 225, 15]);
assert.deepEqual(drop.spinTo, drop.spinFrom);
const release = read(7, .75);
assert.deepEqual(release.source, [255, 0, 0]);
assert.deepEqual(release.replacement, release.source);
assert.deepEqual(release.spinFrom, [0, 0, 15]);
assert.deepEqual(release.spinTo, release.spinFrom);
assert.equal(serializeTourShow(history.show), before);
history.show = approved;
history.commit();
const after = serializeTourShow(history.show);
history.move(false);
assert.equal(history.undoable, false);
assert.equal(serializeTourShow(history.show), before);
history.move(true);
assert.equal(serializeTourShow(history.show), after);
const reopened = validateShow(JSON.parse(after));
assert.deepEqual(reopened.fixtures.filter(f => !f.enabled).map(f => f.id), [flash.id]);
const muted = read(6, 0, reopened);
assert.deepEqual(muted.replacement, [0, 0, 0]);
assert.deepEqual(muted.spinTo, drop.spinTo);

const patch = buildPatch(preview.fixtures);
const injection = (channel: number, value: number, at: number): LabFault => ({
  kind: 'channel', universe: 22, fixture: channel >= 205 ? 172 : 170,
  start: Math.ceil(at * 40), duration: 8, channel, value, delay: 1,
});
const injected = [
  injection(73, 120, drop.time), // Shift rate without releasing the shutter
  injection(75, 0, drop.time), // Lose only the white tube
  injection(210, 159, release.time), // Stale positive spin after Stop
];
const request: LabRequest = {
  input: { plan: { show: preview, mode: 'timeline', audio: 'clock', sensitivity: 1 }, measured: true, prepare: true },
  faults: [...defaultFaults(preview, patch), ...injected],
};
const report = values.telemetry
  ? await (await import('./touring_telemetry')).diagnoseLab(request)
  : runLab(request);
const { result: r } = report;
const transfer = { changedCues: draft.changed.size, pickups: draft.pickups.length, drop, release, muted };
const summary = { transfer, frames: r.frames, universes: r.universes, accents: r.accents,
  p99: r.p99Ms, over: r.overBudget, readyOver: r.timing.readyOver, worst: r.timing.slowest,
  telemetry: 'telemetry' in report ? report.telemetry : undefined,
  flags: report.flags, review: report.review };
console.log(JSON.stringify(summary));
if (values.out) writeFileSync(values.out, JSON.stringify({ ...report, transfer }, null, 2), { flag: 'wx' });
assert.equal(r.frames, 7309);
assert.equal(r.signal, 'Nightfall measured');
assert.equal(r.universes, 101);
assert.equal(r.accents.samples, 6 * r.frames);
assert.equal(r.accents.blackouts, 6 * 32);
assert(r.accents.active >= 5 * 7 * 40);
assert.deepEqual(r.mismatches, []);
assert.deepEqual(report.flags, []);
assert.equal(report.failures.length, 8);
for (const f of report.failures) {
  assert(f.triggered && f.affected > 0 && f.rejoinedMs !== null);
  assert.equal(f.undecoded, 0);
}
const controls = ['Shutter rate', 'Hybrid tube', 'Pan spin'];
for (const [i, test] of report.failures.slice(-3).entries()) {
  assert.equal(test.affected, 1);
  assert.equal(test.changedSlots, 8);
  assert.equal(test.failureFrames, 8);
  assert.equal(test.rejoinedMs, (injected[i].start + 8) * 25);
  assert.deepEqual(test.accents, [{ control: controls[i], samples: 8 }]);
  assert.equal(test.examples[0].peakColorError, 0);
  assert.equal(test.examples[0].aimError, 0);
}
assert.equal(report.markerSource, 'Nightfall');
assert.equal(report.music.length, 8);
assert(!report.music.some(m => m.issue));
if (values['strict-timing']) assert.equal(r.overBudget, 0);
