/** Isolated 400-unit reconciliation and rehearsal. No output transport.
 * The driver answers two style requests using the actual sanitized Director
 * context. The drawing, programming, audition and undo remain inside Studio. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { XMLSerializer } from '@xmldom/xmldom';
import { strToU8 } from 'fflate';
import { projectWallFrame } from '../src/walls/projectFrame';
import { attributeSource } from '../src/studio/attributeSource';
import { cadChannel } from '../src/studio/cadChannels';
import { reviewPairs } from '../src/studio/cadPairing';
import {
  activeFixtureIds, chooseProductionCues, prepareProduction, productionContext, readScoreStyle, virtualReplacements,
} from '../src/studio/cadProduction';
import { readCadReview, saveCadReview } from '../src/studio/cadReviewFile';
import { cadTimeline } from '../src/studio/cadTimeline';
import { reviseWall } from '../src/studio/cadWallSource';
import { hang } from '../src/studio/hanging';
import { History, ReviewStorageError } from '../src/studio/history';
import { serializeAutosave } from '../src/studio/fixtureStorage';
import { validateShow, type Show } from '../src/studio/model';
import { children, lightingLayerId, readScene, stableUuid } from '../src/studio/mvr';
import { replaceScene } from '../src/studio/mvrArchive';
import { applyCadRevision, defaultCad } from '../src/studio/mvrCad';
import { compareMvr } from '../src/studio/mvrCompare';
import { inspectMvr } from '../src/studio/mvrScene';
import { recordingMap } from '../src/studio/nightfallRecording';
import { productionNightfall } from '../src/studio/nightfallRig';
import { tracePlayer } from '../src/studio/outputTrace';
import { checkPlaybackOutput, outputFrame, playbackCore } from '../src/studio/playbackClock';
import { packPlayer, unpackPlayer } from '../src/studio/playerPackage';
import { PlayerRenderer } from '../src/studio/playerRenderer';
import { scenicPieceId } from '../src/studio/portablePlot';
import { fieldKept, fieldSource } from '../src/studio/programFields';
import { bindWall, projectWall } from '../src/studio/projectWall';
import { serializeTourShow } from '../src/studio/tourShow';
import { editTrackingBatch } from '../src/studio/tracking';
import { wallSource } from '../src/studio/wallCommands';
import { archive, drawing, drawingBase } from './nightfall_drawing';

const { values } = parseArgs({ options: {
  out: { type: 'string' }, director: { type: 'boolean' }, full: { type:'boolean' },
} });
const input = values.director ? createInterface({ input: process.stdin, terminal: false }) : undefined;
const replies = input?.[Symbol.asyncIterator]();
const briefs = [
  'Cold industrial techno, metallic white with hard angular cuts and mechanical movement.',
  'Despite the pounding kick, stay close to a warm and intimate acoustic duet.',
];
const selected: string[] = [];
function save(name: string, data: string | Uint8Array) {
  if (values.out) writeFileSync(join(values.out, name), data, { flag: 'wx' });
}

async function suggest(rig: Show, expected: string) {
  const context = productionContext(rig);
  assert(context.includes('Music [seconds,scene,energy,bass]'));
  assert(!context.includes('night-amphitheatre-') && !context.includes('Solo mark'));
  const text = serializeTourShow(rig);
  let response: unknown;
  if (replies) {
    console.log(JSON.stringify({ task: 'plan', context, brief: briefs[selected.length] }));
    const next = await replies.next();
    assert(!next.done, 'Director did not answer');
    response = JSON.parse(next.value);
  } else response = { commands: ['rescore ' + expected] };
  const style = readScoreStyle(response);
  assert.equal(style, expected, 'Unexpected direction for the fixed brief');
  assert(serializeTourShow(rig) === text, 'A suggestion edited the show');
  selected.push(style);
  return style;
}

function program(source: Show) {
  const h = new History(structuredClone(source), 'rehearsal');
  const s = h.show, head = s.fixtures[0], rail = s.fixtures[320];
  head.mvr!.focusPoint!.world[9] = 150;
  s.cues[0].focus[head.id] = {pan: 12, tilt: 6};
  s.cues[1].fade = 1.25;
  const wall = structuredClone(wallSource(s)!);
  Object.assign(wall.scenes[1], { pinned: true, transition: 'dip' });
  s.wallScore = bindWall(s, wall);
  const edit = { id: rail.id, owner: 'operator', index: 0, operation: 'track' } as const;
  s.cues = editTrackingBatch(s.cues, [
    { ...edit, attr: 'cell:2:color', value: '#00ff00' },
    { ...edit, attr: 'cell:2:level', value: 1 },
    { ...edit, attr: 'cell:2:color', value: '#0000ff', operation: 'only', index: 1 },
    { ...edit, attr: 'cell:2:level', value: .6, operation: 'only', index: 1 },
  ]);
  h.commit('operator');
  assert(h.saved);
  return h.show;
}

function checkProgram(s: Show, mode: string) {
  const head = s.fixtures[0], rail = s.fixtures[320];
  assert.equal(head.personality?.catalog, mode);
  assert.deepEqual(s.cues[0].focus[head.id], {pan: 12, tilt: 6});
  assert.equal(s.cues[1].fade, 1.25);
  for (const [i, field] of [[0, 'focus'], [1, 'fade']] as const) {
    assert.equal(fieldSource(s.cues[i], field), 'operator');
    assert(fieldKept(s.cues[i], field));
  }
  assert.equal(projectWall(s)!.scenes[1].pinned, true);
  assert.equal(projectWall(s)!.scenes[1].transition, 'dip');
  for (const [i, kind, color, level] of [[1, 'move', '#0000ff', .6], [2, 'restore', '#00ff00', 1]] as const) {
    for (const [field, value] of [['cell:2:color', color], ['cell:2:level', level]] as const) {
      const source = attributeSource(s, i, rail, field);
      assert(source.protected && source.effective?.owner === 'operator');
      assert.equal(source.effective.index, i);
      assert.equal(source.effective.kind, kind);
      assert.equal(source.effective.value, value);
    }
  }
  const gobo = attributeSource(s, 1, head, 'fixedGobo');
  assert.equal(gobo.effective?.owner, 'operator');
  assert.equal(gobo.effective?.kind, 'move');
  assert.equal(gobo.effective?.value, mode + ':2');
  assert.equal(gobo.effective?.index, 0);
}

async function run() {
  // Keep every CLI edit out of Node's optional disk store. Chrome tests
  // exercise the actual browser workspace, recovery journal and reload.
  let stored: string | null = null;
  let denied = false;
  Object.defineProperty(globalThis, 'localStorage', { configurable:true, value:{
    length:1,
    key: () => 'rehearsal',
    getItem: () => stored,
    setItem(key: string, value: string) {
      assert.equal(key, 'rehearsal');
      if (denied) throw new DOMException('Simulated storage denial', 'SecurityError');
      stored = value;
    },
  } });
  const source = drawingBase(productionNightfall(false, 'redrocks'));
  const original = archive(source), incoming = drawing(source);
  save('base.mvr', original);
  save('incoming.mvr', incoming);
  const edits = program(source);
  const pre = prepareProduction(edits, new Map(), await suggest(edits, 'chrome'));
  assert(pre.changed.size && pre.pickups.length);
  const before = serializeTourShow(pre.show);
  save('local.show.json', before);
  const local = validateShow(JSON.parse(before));
  checkProgram(local, 'rivale-65');
  stored = serializeAutosave(local);
  denied = true;
  const journal: string[] = [];
  const history = new History(local, 'rehearsal', (_text, _show, action) => journal.push(action));
  assert(serializeTourShow(local) === before, 'Local file changed on reopen');
  const base = await inspectMvr(original, local.venue, local);
  const revised = await inspectMvr(incoming, local.venue, local);
  const wrong = await inspectMvr(drawing(source, true), local.venue, local);
  for (const plot of [base, revised, wrong]) assert.deepEqual(plot.fixtureErrors, []);
  const pairing = { picks: new Map([[0, 0]]), retain: false, retire: new Set([399]) };
  const unresolved = reviewPairs(local, wrong, { picks: new Map(), retain: false }).exceptions[0];
  assert.equal(unresolved.incoming, 0);
  assert.deepEqual(unresolved.candidates, []);
  assert.throws(() => reviewPairs(local, wrong, pairing), /verified/);
  const options = { ...defaultCad, base, pairing, plotFocus: true, hang: true, reaim: true };
  const conflict = applyCadRevision(local, revised, options);
  assert.equal(conflict.unresolved, 1);
  assert(conflict.differences.some(d => d.row === 0 && d.field === 'plotFocus' && d.branch === 'conflict'));
  const settings = { ...options, decisions: new Map([['0/plotFocus', 'returned' as const]]) };
  const resolved = applyCadRevision(local, revised, settings);
  assert.equal(resolved.changed, 2);
  assert.equal(resolved.unresolved, 0);
  const active = activeFixtureIds(local);
  const changes = resolved.requiredModes;
  assert.deepEqual([...changes], [[source.fixtures[0].id, 'rivale-42']]);
  const candidate = prepareProduction(resolved.show, changes, '', undefined, active);
  const auditions = virtualReplacements(active, candidate.show, candidate.auditionIds);
  const style = await suggest(auditions, 'velvet');
  const proposal = { style, choices: new Map(), originalLooks: new Set([local.cues[11].id]), wall: {mode: 'keep' as const} };
  await assert.rejects(saveCadReview(local, revised, options, proposal), /conflicts/);
  const file = await saveCadReview(local, revised, settings, proposal);
  save('production.cad.json', file);
  const stale = structuredClone(local);
  stale.cues[1].fade = 1.5;
  await assert.rejects(readCadReview(file, stale, revised, base), /exact Studio show/);
  const map = recordingMap();
  const missing = { ...map, hits: undefined, study: undefined };
  await assert.rejects(readCadReview(file, local, revised, base, missing), /music analysis/);
  const restored = await readCadReview(file, local, revised, base, map);
  const revision = applyCadRevision(local, revised, { ...restored, base });
  assert.equal(revision.unresolved, 0);
  assert(revision.impact.rows.some(r => r.slot === undefined && r.index === 0 && r.skipped > 0),
    'The protected aim must be listed for operator review after moving its mount');
  const draft = restored.production!;
  const modes = new Map([...revision.requiredModes, ...draft.choices]);
  const score = prepareProduction(revision.show, modes, draft.style, map, active, draft.sections, draft.adaptations);
  assert(score.changed.size > 0 && score.pickups.length > 0);
  const kept = new Set([...score.changed].filter(i => draft.originalLooks.has(score.show.cues[i].id)));
  assert.deepEqual([...kept], [11]);
  const result = reviseWall(local, chooseProductionCues(score, kept), draft.wall);
  const approved = result.show;
  const changedLooks = approved.cues.filter((c, i) => !isDeepStrictEqual(c, score.equipment.cues[i])).length;
  assert.equal(changedLooks, 31);
  assert.deepEqual(approved.cues[11], score.equipment.cues[11]);
  assert.notDeepEqual(approved.cues[11], score.show.cues[11]);
  assert.equal(approved.fixtures.length, 399);
  assert(!approved.fixtures.some(f => f.id === source.fixtures[399].id));
  assert.equal(approved.set!.length, 21);
  const head = approved.fixtures[0];
  assert.equal(head.mvr!.focusPoint!.world[9], 450);
  assert(approved.set![8].hung?.includes(head.id) && !approved.set![0].hung?.includes(head.id));
  assert.deepEqual(approved.fixtures.filter(f => !f.enabled).map(f => f.id), [head.id]);
  const worldDx = (head.x - source.fixtures[0].x) * approved.venue.width * 1000;
  assert(Math.abs(worldDx - 250) < .001);
  assert.equal(score.universes, 101);
  assert.equal(score.channels, 40393);
  assert.equal(result.report?.locked, 128);
  assert.equal(result.report.changed, 0);
  assert.deepEqual(projectWall(approved), projectWall(edits));
  checkProgram(approved, 'rivale-42');

  const preview = virtualReplacements(active, approved, score.auditionIds);
  const samples = compare(local, preview);
  assert.equal(head.enabled, false);
  assert(serializeTourShow(history.show) === before, 'Review mutated local programming');
  assert.throws(() => history.applyReviewed(approved), ReviewStorageError);
  assert.equal(serializeTourShow(history.show), before);
  assert.equal(stored, serializeAutosave(local));
  assert(!history.undoable && !history.redoable && !journal.length);
  denied = false;
  history.applyReviewed(approved);
  const after = serializeTourShow(history.show);
  assert.equal(after, serializeTourShow(approved));
  assert.equal(stored, serializeAutosave(approved));
  history.applyReviewed(approved);
  assert.deepEqual(journal, ['edit']);
  history.move(false);
  assert(!history.undoable && serializeTourShow(history.show) === before, 'Undo changed programming');
  history.move(true);
  assert(serializeTourShow(history.show) === after, 'Redo changed programming');
  assert.deepEqual(journal, ['edit', 'undo', 'redo']);
  assert.equal(stored, serializeAutosave(approved));
  const reopened = validateShow(JSON.parse(after));
  checkProgram(reopened, 'rivale-42');
  assert.deepEqual(reopened.cues[11], score.equipment.cues[11]);
  assert.equal(reopened.fixtures[0].enabled, false);
  save('approved.show.json', after);
  const playback = await comparePlayback(reopened);
  const muted = tracePlayer(reopened, { audio:'measured', sensitivity:1 }, 0);
  const virtual = tracePlayer(preview, { audio:'measured', sensitivity:1 }, 0);
  for (const ms of [0, 25]) {
    const delivered = muted.read(ms), auditioned = virtual.read(ms);
    assert.equal(muted.patch.rows[0].channels, 42);
    assert.equal(muted.patch.rows[0].spans[0].offset, 10);
    assert.equal(auditioned[10+23], 24);
    assert(delivered.subarray(10, 10+42).every(v => !v), 'A muted replacement emitted control data');
    assert(delivered.subarray(10+65, 10+130).some(Boolean), 'The neighbor should still be active');
  }
  const exported = archive(reopened);
  save('approved.mvr', exported);
  for (const plot of [incoming, exported]) {
    const study = await inspectMvr(plot, reopened.venue, reopened);
    if (plot === exported) {
      const rig = study.rig!;
      assert(rig.cadBase && rig.deliveredPlot && rig.hangRevision);
      assert.equal(rig.currentPlot, rig.deliveredPlot);
      assert.equal(rig.deliveredHangs?.[stableUuid(head.id)], scenicPieceId(reopened.set![8].id));
    }
    const repeat = applyCadRevision(reopened, study, { ...defaultCad, hang: true, plotFocus: true });
    assert.equal(repeat.changed, 0);
    assert.equal(repeat.unresolved, 0);
    assert.equal(repeat.show, reopened);
  }
  const publicHang = await checkPublicHang(reopened, exported);
  assert.equal(serializeTourShow(reopened), after, 'Support review mutated the approved show');
  const summary = {
    scope: 'Synthetic CAD and isolated software playback. No native editor, physical output or human signoff.',
    requests: replies ? 'external test driver' : 'fixed commands', selected, fixtures: approved.fixtures.length,
    universes: score.universes, channels: score.channels, proposedCues: score.changed.size, keptAt: approved.cues[11].time,
    approvedSha256: createHash('sha256').update(after).digest('hex'),
    changedLooks, playback, publicHang, journal,
    aimReview: {skipped: revision.impact.skipped, adjusted: revision.impact.adjusted},
    pickups: score.pickups.length, lockedCabinets: result.report.locked, dxMm: worldDx,
    ...samples,
  };
  save('rehearsal.json', JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary));
}

// A flat file with no evidence of ownership also produces zero edits. Strip
// Studio's manifest and force a disagreement that only a public parent can resolve.
async function checkPublicHang(show: Show, exported: Uint8Array) {
  const scene = readScene(exported);
  const metadata = children(scene, 'UserData');
  assert.equal(metadata.length, 1);
  scene.removeChild(metadata[0]);
  const bytes = replaceScene(exported, strToU8(new XMLSerializer().serializeToString(scene)));
  const study = await inspectMvr(bytes, show.venue, show);
  assert.deepEqual(study.fixtureErrors, []);
  assert.deepEqual(study.sceneryErrors, []);
  const rig = study.rig!;
  assert(rig.cadMatch && !rig.deliveredHangs && !rig.hangRevision);
  assert(rig.fixtures.every(f => !f.enabled));
  const id = show.fixtures[0].id, uuid = stableUuid(id);
  const row = rig.fixtures.findIndex(f => f.id === uuid);
  assert(row >= 0);
  const tour = scenicPieceId(show.set![8].id), clamp = stableUuid('Nightfall touring clamp');
  assert.deepEqual(rig.cadParents?.[row].map(p => [p.kind, p.uuid]), [
    ['Layer', lightingLayerId], ['Truss', tour], ['GroupObject', clamp],
  ], 'Approved MVR must retain the public touring truss and clamp without Studio metadata');
  const options = { ...defaultCad, hang: true, plotFocus: true };
  const same = applyCadRevision(show, study, options);
  assert.equal(same.changed, 0);
  assert.equal(same.unresolved, 0);
  assert.equal(same.show, show);

  const wrong = hang(hang(show, 8, [id], 'detach'), 0, [id], 'link');
  const report = compareMvr(wrong, bytes);
  assert.equal(report.totals.uuid, show.fixtures.length);
  assert.equal(report.totals.changed, 1);
  const unit = report.rows.find(r => r.returned?.uuid === uuid)!;
  assert.deepEqual(unit.changes, ['Support']);
  assert.equal(unit.studio?.support?.uuid, scenicPieceId(show.set![0].id));
  assert.equal(unit.returned?.support?.uuid, tour);
  assert(unit.returned?.support?.verified);
  const pending = applyCadRevision(wrong, study, options);
  assert.equal(pending.unresolved, 1);
  assert.equal(pending.show, wrong);
  const correction = { id, from: 0, to: 8 };
  assert.deepEqual(pending.differences.filter(d => d.unresolved).map(d => d.support), [correction]);
  const accepted = applyCadRevision(wrong, study, {
    ...options, decisions: new Map([['0/hang', 'returned' as const]]),
  });
  assert.equal(accepted.unresolved, 0);
  assert.equal(accepted.changed, 1);
  assert.deepEqual(accepted.hangEdits, [correction]);
  assert.deepEqual(accepted.show.set, show.set);
  assert.equal(accepted.show.fixtures[0].enabled, false);
  return { uuid, tour, clamp, matched: report.totals.uuid, supportChanges: report.totals.changed };
}

// Render the approved file, never the temporarily enabled audition. The
// playback worker should refuse to arm it. The offline renderers can still
// compare every byte on the global 40 Hz grid through both cue transitions.
async function comparePlayback(show: Show) {
  const settings = { mode:'timeline' as const, sensitivity:1, show };
  const worker = playbackCore({ ...settings, rate:40, audio:'clock', measured:true });
  assert.throws(() => checkPlaybackOutput(worker, 40, worker.patch.layoutKey), /muted moving/);
  const trace = tracePlayer(show, {audio:'measured', sensitivity:1}, 0);
  // The portable player validates the spectrum dimensions before resolving
  // the same bundled track by identity. This contains no real audio.
  const bins = new Uint8Array(256 * Math.ceil(show.duration * 40));
  const player = await unpackPlayer((await packPlayer({ ...settings, audio:'recording' }, bins)).bytes);
  const portable = new PlayerRenderer(player.plan, player.bins);
  worker.command('go', 0);
  const hash = createHash('sha256');
  let wire: Uint8Array<ArrayBuffer> | undefined;
  const frames = values.full ? Math.ceil(show.duration * 40) : 641;
  const cues = new Set<number>();
  for (let tick = 0; tick < frames; tick++) {
    const ms = tick * 25;
    const sample = portable.sample(ms, tick === 0 ? {action:'go'} : undefined);
    assert.equal(sample.error, undefined);
    cues.add(sample.status.cue);
    wire = outputFrame(worker, ms, wire);
    assert.equal(Buffer.compare(trace.read(ms), wire), 0, 'CAD and worker differ at tick ' + tick);
    assert.equal(Buffer.compare(sample.packet, wire), 0, 'Player and worker differ at tick ' + tick);
    assert.equal(sample.status.cue, worker.status().cue);
    assert.equal(sample.status.cue, trace.player.status().cue);
    assert(Math.abs(sample.status.time - ms / 1000) < 1e-8 && !sample.status.blackout);
    assert(wire.subarray(10,52).every(v => !v), 'Muted fixture emitted data at tick ' + tick);
    hash.update(wire);
  }
  assert.equal(cues.size, values.full ? show.cues.length : 3);
  return { frames, cues:cues.size, throughSeconds:(frames - 1) / 40, sha256:hash.digest('hex') };
}

function compare(local: Show, preview: Show) {
  for (const i of [0,320]) assert.equal(local.fixtures[i].id, preview.fixtures[i].id);
  assert.equal(preview.fixtures[320].personality?.catalog, 'x4-bar-20-89');
  const music = {audio: 'measured' as const, sensitivity: 1};
  const fade = cadTimeline(local, preview, 1, music, 0, true);
  const checkpoints: unknown[] = [];
  const positions = {from:new Set<number>(), to:new Set<number>()};
  const expected = [
    [[0,217,0], [217,217,0,255,0,0]],
    [[0,215,5], [215,215,0,255,6,0]],
    [[0,0,130], [130,130,0,0,255,0]],
  ];
  function compareCell(sample: typeof fade.current, packet: ReturnType<typeof fade.channels>) {
    const rgb = (view: typeof sample.before) => [...view.rgb.get(local.fixtures[320].id)!.slice(3, 6)];
    const left = rgb(sample.before), right = rgb(sample.after);
    assert.deepEqual(left, right);
    const cells = readCell(packet);
    // X4 Bar master coarse/fine and zone 2 RGBW. Check decoded output
    // against the preview, even when other zones drive the master.
    for (const bytes of [cells.from, cells.to]) {
      const master = (bytes[0] * 256 + bytes[1]) / 65535;
      left.forEach((v, i) => assert(Math.abs((bytes[i+2] + bytes[5]) * master - v) <= 1));
    }
    return {at:packet.at, left, right, ...cells};
  }
  for (let tick = 0; tick <= 50; tick++) {
    const sample = tick ? fade.next() : fade.current;
    const packet = fade.channels();
    assert(Math.abs(packet.at - local.cues[1].time - tick / 40) < 1e-8);
    const a = cadChannel(packet, 34), b = cadChannel(packet, 23);
    assert.deepEqual([a.universe, a.channel, a.beforeOwner, a.beforeSlot, a.from], [1,35,0,34,24]);
    assert.deepEqual([b.universe, b.channel, b.afterOwner, b.afterSlot, b.to], [1,24,0,23,24]);
    for (const [side, frame] of [['from', sample.motorBefore], ['to', sample.motorAfter]] as const) {
      const pose = frame.aim.get(local.fixtures[0].id)!;
      const axis = (slot: number) => cadChannel(packet, slot)[side] * 256 + cadChannel(packet, slot + 1)[side];
      const pan = axis(0) * 540 / 65535 - 270, tilt = axis(2) * 270 / 65535 - 135;
      assert(Math.abs(pose.pan - pan) <= 270 / 65535 + 1e-6);
      assert(Math.abs(pose.tilt - tilt) <= 135 / 65535 + 1e-6);
      positions[side].add(axis(0));
    }
    const point = compareCell(sample, packet);
    if (tick % 25 === 0) {
      const [color, bytes] = expected[tick / 25];
      assert.deepEqual(point.left, color);
      assert.deepEqual(point.from, bytes);
      assert.deepEqual(point.to, bytes);
      checkpoints.push(point);
    }
  }
  const wall = cadTimeline(local, preview, 2, music, 0, true);
  for (let i = 0; i <= 30; i++) {
    const sample = i ? wall.next() : wall.current;
    assert(Math.abs(sample.at - local.cues[2].time - i / 40) < 1e-8);
    const frame = projectWallFrame(local, projectWall(local)!, sample.at);
    assert.deepEqual(frame, projectWallFrame(preview, projectWall(preview)!, sample.at));
    assert.equal(frame.name, 'Rise');
    assert(Math.abs(frame.gain - 88 * Math.min(1, i / 20)) < 1e-8);
    const point = compareCell(sample, wall.channels());
    if (i === 30) {
      assert.deepEqual(point.left, [0,217,0]);
      checkpoints.push(point);
    }
  }
  assert(positions.from.size > 1 && positions.to.size > 1);
  const panValues = [positions.from.size, positions.to.size];
  const marked = cadTimeline(local, preview, 1, music, .035, true);
  const stepped = marked.next();
  const located = cadTimeline(local, preview, 1, music, stepped.fraction, true);
  assert.equal(located.current.at, stepped.at);
  const resumed = marked.channels();
  assert.deepEqual(located.channels(), resumed, 'Channel values changed when reopening the comparison mark');
  for (const key of ['before','after','motorBefore','motorAfter'] as const)
    assert.deepEqual(located.current[key], stepped[key], 'Drift in ' + key + ' at a fractional mark');
  return { fadeFrames:51, history:fade.current.historyFrames, panValues, wallFrames:31, checkpoints,
    fractionalSeek: { at: stepped.at, bytes: resumed.data.byteLength } };
}

function readCell(packet: ReturnType<ReturnType<typeof cadTimeline>['channels']>) {
  const row = [];
  for (let j = 0; j < packet.count; j++) {
    const c = cadChannel(packet, j);
    if (c.universe === 26 && [4,5,14,15,16,17].includes(c.channel)) {
      assert.deepEqual([c.beforeOwner,c.afterOwner,c.beforeSlot,c.afterSlot,c.reassigned],
        [320,320,c.channel-1,c.channel-1,false]);
      row.push(c);
    }
    if (row.length === 6) break;
  }
  assert.equal(row.length, 6);
  return { from:row.map(c=>c.from), to:row.map(c=>c.to) };
}

run().catch(e => {
  console.error(e instanceof Error ? e.stack?.slice(0, 1600) : 'Rehearsal failed');
  process.exitCode = 1;
}).finally(() => input?.close());
