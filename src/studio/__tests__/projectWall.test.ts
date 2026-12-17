import { expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { clubEdit } from '../../walls/director';
import { cmx, loadList, readCmx, saveList } from '../../walls/edl';
import { readTimeline, writeTimeline } from '../../walls/interchange';
import { arrange, enterFade, exitFade, flashes, wallFrame, type Score } from '../../walls/score';
import { rehearsalBase } from '../assistantVersions';
import { bundleSummary, exportBundle, importBundle, parseBundle, productionZip, readBundle } from '../bundle';
import { serializeAutosave, serializeNative } from '../fixtureStorage';
import { History } from '../history';
import { fitToTrack, validateShow, type Show } from '../model';
import { applyCadRevision, defaultCad } from '../mvrCad';
import { inspectMvr } from '../mvrScene';
import { recordingHash, recordingLength } from '../nightfallRecording';
import { productionNightfall } from '../nightfallRig';
import { outputFrame, playbackCore } from '../playbackClock';
import { packPlayer, unpackPlayer } from '../playerPackage';
import { exportPortablePlot } from '../portablePlot';
import { createShow, fixture } from '../presets';
import { bindWall, projectWall } from '../projectWall';
import { emptyDesk } from '../recipeDesk';
import { compatibleRig, createSetItem, emptySet, parseSet, serializeSet } from '../setlist';
import { openStudioFile } from '../showFiles';

function cuts(): Score {
  const scenes = arrange().slice(0, 2);
  Object.assign(scenes[0], {
    time: 0, name: 'First take', reverse: true, pinned: true, generated: false,
    transition: 'cut', slot: 6, inPoint: 15.235, laser: 'braid',
  });
  Object.assign(scenes[1], { time: 1.644, transition: 'dip', laser: 'off' });
  return {
    format: 'open-ambilight/walls-1', mesh: true, mask: 2, blend: 3, fit: 2, mix: 87,
    scenes, events: [{ time: 0.2, kind: 7, strength: 0.875 }],
  };
}
function project() {
  const show = createShow('strip120');
  show.beatSha256 = '1'.repeat(64);
  show.beatOffset = 0;
  show.wallScore = bindWall(show, cuts());
  return show;
}
const reopen = (show: Show) => openStudioFile(new File([serializeNative(show)], 'take.show.json'));

it('shares exact edit timing with the generator, including the previous shot before a dip', () => {
  const original = arrange();
  expect(original.map((_, i) => enterFade(original, i, recordingLength)))
    .toEqual([0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0.5]);
  const [a, b] = cuts().scenes;
  const fade = enterFade([a, b], 1, 2);
  expect(fade).toBeCloseTo((2 - b.time) / 2);
  expect(wallFrame([a, b], b.time + fade / 2, [], 2).gain).toBeCloseTo(b.gain / 2);
  expect(wallFrame([a, b], b.time, [], 2, [0, 0, 0], b).gain).toBe(b.gain);
  for (const [change, seconds] of [
    [{ transition: 'cut' as const }, 0],
    [{ look: 1 }, 0.24],
    [{ look: 2 }, 0.5],
    [{ time: 0.15 }, 0.075],
  ] as const) {
    const next = { ...b, ...change };
    expect(exitFade(a, next)).toBe(seconds);
    const frame = wallFrame([a, next], next.time - (seconds / 2 || 0.01), []);
    expect(frame.gain).toBeCloseTo(a.gain * (seconds ? 0.5 : 1));
  }
});

it('invalidates stale AI drafts and keeps manual edits independent through native reload, autosave and undo', async () => {
  const show = project();
  const independent = cuts();
  show.wallScore = bindWall(show, independent);
  const saved = projectWall(show)!;
  expect(saved).not.toBe(independent);
  independent.scenes[0].slot = 3;
  independent.events![0].strength = 0.2;
  expect(saved).toEqual(cuts());
  const history = new History(show);
  const base = await rehearsalBase('editor', show);
  saved.scenes[1].transition = 'cut';
  history.commit('operator');
  expect(await rehearsalBase('editor', history.show)).not.toBe(base);
  const { show: reopened } = await reopen(history.show);
  expect(projectWall(reopened)).toStrictEqual(saved);
  expect(projectWall(validateShow(JSON.parse(serializeAutosave(history.show))))).toStrictEqual(saved);
  history.move(false);
  expect(projectWall(history.show)).toStrictEqual(cuts());
  expect(await rehearsalBase('editor', history.show)).toBe(base);
  history.move(true);
  expect(projectWall(history.show)).toStrictEqual(saved);
  history.show.wallScore!.score.scenes[1].gain = 500;
  expect(() => history.commit()).toThrow(/wall cut 2/);
  expect(projectWall(history.show)).toStrictEqual(saved);
});

it('only uses an exact recording and duration match, preserving offline edits through retiming and import', async () => {
  const show = project();
  const wall = structuredClone(show.wallScore!);
  const current = show.duration;
  show.beatSha256 = '2'.repeat(64);
  expect(projectWall(show)).toBeUndefined();
  delete show.beatSha256;
  expect(projectWall(show)).toBeUndefined();
  expect(() => bindWall(show, cuts())).toThrow(/fingerprint/);
  expect(() => bindWall({ ...show, beatSha256: 'local-only' }, cuts())).toThrow(/fingerprint/);
  show.beatSha256 = wall.music;
  fitToTrack(show, current + 0.00001);
  expect(projectWall(show)).toBeUndefined();
  expect((await reopen(show)).show.wallScore).toEqual(wall);
  const bundle = parseBundle(exportBundle(show, 'show'));
  expect(bundleSummary(bundle)).toContain('recording mismatch');
  const warnings: string[] = [];
  const returned = importBundle(createShow('blank'), bundle, { warnings });
  expect(warnings.join()).toMatch(/wall cuts remain offline/);
  expect(projectWall(returned)).toBeUndefined();
  expect(returned.wallScore).toEqual(wall);
  fitToTrack(returned, current);
  expect(projectWall(returned)).toEqual(cuts());
  expect(projectWall(importBundle(returned, parseBundle(exportBundle(show, 'rig'))))).toEqual(cuts());
  const appended = importBundle(returned, parseBundle(exportBundle(show, 'cues')), { mode: 'append', warnings });
  expect(projectWall(appended)).toBeUndefined();
  expect(appended.wallScore).toEqual(wall);
  expect(warnings.filter(w => w.includes('wall cuts'))).toHaveLength(2);
});

it('tolerates only decoder rounding on standalone import, with no cut or source retiming', () => {
  const { score, music, duration } = project().wallScore!;
  const json = JSON.parse(saveList(score, music, duration));
  const otio = writeTimeline(score, music, duration);
  for (const target of [duration - 1 / 44100, duration, duration + 1 / 32000]) {
    expect(loadList(json, music, target)).toEqual(score);
    expect(readTimeline(otio, music, target).score).toEqual(score);
  }
  expect(() => loadList(json, music, duration + 0.001)).toThrow(/matching/);
  expect(() => readTimeline(otio, music, duration + 0.001)).toThrow(/matching/);
  expect(() => loadList({ ...json, duration: null }, music, duration)).toThrow(/matching/);
  const edited = JSON.parse(otio);
  edited.tracks.children[0].children[0].source_range.duration.value += 30 / 32000;
  expect(() => readTimeline(JSON.stringify(edited), music, duration + 1 / 32000)).toThrow(/Timeline runs/);
  delete json.duration;
  expect(loadList(json, music, duration)).toEqual(score);
});

it('rejects invalid nested or unknown fields even on a dormant score, never carrying them in set lists or bundles', () => {
  const source = project();
  const outer = source.wallScore!;
  const { score } = outer;
  const [a, b] = score.scenes;
  const bad: unknown[] = [
    null, { ...outer, music: 'wrong' }, { ...outer, duration: Infinity }, { ...outer, duration: 1 },
    { ...outer, output: 'route' }, { ...outer, score: null },
    ...[
      { format: 'open-ambilight/walls-2' }, { scenes: [] }, { scenes: Array(513).fill(a) },
      { fit: null }, { blend: 4 }, { sourceUrl: 'untrusted' }, { mesh: 'true' }, { mix: -1 },
      { events: [{ ...score.events![0], slot: 4 }] }, { events: [{ time: 0, kind: 1, strength: 1 }] },
      { events: Array(2).fill(score.events![0]) }, { events: [{ ...score.events![0], time: outer.duration }] },
      ...[
        { address: 1 }, { laser: null }, { slot: null }, { transition: 'crossfade' },
        { name: 'bad\nclip' }, { speed: 201 }, { inPoint: null }, { pinned: 1 },
        { time: 0.05 }, { time: outer.duration }, { flare: 'red' }, { slot: 7 }, { look: 16 },
      ].map(change => ({ scenes: [a, { ...b, ...change }] })),
    ].map(change => ({ ...outer, score: { ...score, ...change } })),
  ];
  const bundle = JSON.parse(exportBundle(source, 'show'));
  const song = createSetItem(source);
  for (const entry of bad) {
    const wallScore = entry as Show['wallScore'];
    const show = { ...source, beatSha256: undefined, wallScore };
    expect(() => validateShow(show)).toThrow(/wall/);
    expect(() => parseBundle(JSON.stringify({ ...bundle, wallScore }))).toThrow(/wall/);
    expect(() => serializeSet({ ...emptySet(), items: [{ ...song, show }] })).toThrow(/wall/);
  }
  const imported = JSON.parse(saveList(score, outer.music));
  imported.scenes[0].privateData = 'never persist me';
  expect(loadList(imported, outer.music, outer.duration)).toEqual(score);
  expect(() => bindWall(source, { ...score, scenes: imported.scenes })).toThrow(/wall/);
});

it('restores Nightfall cuts, media trims and pins from production and editorial packages on the touring rig', async () => {
  const show = productionNightfall(false, 'redrocks');
  const score: Score = { ...cuts(), scenes: clubEdit(), events: flashes };
  Object.assign(score.scenes[3], { slot: 5, inPoint: 9.5444, pinned: true, transition: 'dip' });
  show.wallScore = bindWall(show, score);
  show.desk = emptyDesk();
  expect(projectWall(show)?.scenes).toHaveLength(62);
  const file = productionZip(show);
  const files = unzipSync(file);
  const text = (key: string) => strFromU8(files[key]);
  expect(text('README.txt')).toContain('62 wall cuts');
  expect(text('README.txt')).toContain('Media is not included');
  expect(text('modules/rig.json')).not.toContain('wallScore');
  expect(text('modules/cues.json')).not.toContain('wallScore');
  expect(projectWall(validateShow(JSON.parse(text('show.json'))))).toEqual(score);
  const restored = importBundle(createShow('blank'), await readBundle(new Blob([file])));
  expect(restored.fixtures.length).toBe(400);
  expect(projectWall(restored)).toEqual(score);
  const json = JSON.parse(text('video/wall.json'));
  expect(json.duration).toBe(recordingLength);
  expect(loadList(json, recordingHash, recordingLength)).toEqual(score);
  const otio = readTimeline(text('video/wall.otio'), recordingHash, recordingLength);
  expect(otio.score).toEqual(score);
  const edl = text('video/wall.edl');
  expect(cmx(readCmx(edl, recordingLength), recordingLength)).toBe(edl);
  const item = createSetItem(show);
  const next = parseSet(serializeSet({ ...emptySet(), items: [item] })).items[0].show;
  expect(projectWall(next)).toEqual(score);
  delete next.wallScore;
  expect(compatibleRig(show, next)).toBe(true);
}, 20000);

it('keeps the original edit when frame rounding prevents a separate EDL export', () => {
  const show = project();
  show.wallScore!.score.scenes[1].time = show.duration - 0.001;
  const files = unzipSync(productionZip(show));
  expect(strFromU8(files['README.txt'])).toContain('Omitted video/wall.edl');
  expect(files['video/wall.edl']).toBeUndefined();
  expect(JSON.parse(strFromU8(files['production.json'])).wallScore).toEqual(show.wallScore);
});

it('the headless player and worker carry the edit without writing it to the rig', async () => {
  const show = project();
  const input = { mode: 'timeline', audio: 'clock', sensitivity: 1, show } as const;
  const { plan } = await unpackPlayer((await packPlayer(input)).bytes);
  expect(projectWall(plan.show)).toEqual(cuts());
  const plain = structuredClone(plan);
  delete plain.show.wallScore;
  const [before, after] = [plain, plan].map(snapshot => playbackCore({ ...snapshot, rate: 40 }));
  before.command('go', 0);
  after.command('go', 0);
  let active = false;
  for (let t = 0; t <= 2500; t += 25) {
    const a = outputFrame(before, t);
    const b = outputFrame(after, t);
    // The packet header and universe IDs are nonzero even in blackout.
    if (a.subarray(10, 10 + 120 * 3).some(x => x > 0)) active = true;
    expect(a.length).toBe(b.length);
    expect(a.every((v, i) => b[i] === v)).toBe(true);
  }
  expect(active).toBe(true);
});

it('preserves a local wall edit through a three-way CAD revision without putting it into the plot', async () => {
  const local = project();
  local.fixtures = [fixture('moving_head', 'truss', 0.5, 0.15, 0.4, { id: 'key', name: 'Rig unit' })];
  local.cues = local.cues.slice(0, 1);
  local.cues[0].focus = { key: { pan: 0, tilt: 0 } };
  const bytes = exportPortablePlot(local.fixtures, local.venue);
  const base = await inspectMvr(bytes, local.venue, local);
  const files = unzipSync(bytes);
  const xml = 'GeneralSceneDescription.xml';
  const text = strFromU8(files[xml]);
  expect(text).not.toMatch(/wallScore|First take/);
  files[xml] = strToU8(text.replace('name="Rig unit"', 'name="CAD return"'));
  const incoming = await inspectMvr(zipSync(files), local.venue, local);
  local.wallScore!.score.scenes[1].transition = 'cut';
  const { show } = applyCadRevision(local, incoming, { ...defaultCad, base, name: true });
  expect(show.fixtures[0].name).toBe('CAD return');
  expect(show.wallScore).toEqual(local.wallScore);
  expect(projectWall((await reopen(show)).show)?.scenes[1].transition).toBe('cut');
});
