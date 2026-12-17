import { expect, it } from 'vitest';
import { draft, recut } from '../../walls/director';
import { cmx, insert, removeCut, retime, saveList } from '../../walls/edl';
import { writeTimeline } from '../../walls/interchange';
import { nightMap, transitionAt, wallFrame, type Scene, type Score } from '../../walls/score';
import { nightfallRecordingShow, recordingHash, recordingLength as duration } from '../nightfallRecording';
import { createShow } from '../presets';
import { bindWall } from '../projectWall';
import { rates } from '../timecode';
import {
  changedShots,
  directWall,
  editShot,
  guardWall,
  initialWall,
  readWallFile,
  removeShot,
  splitShot,
  wallMusic,
} from '../wallEdit';

const original = () => initialWall(nightMap);
const night = () => nightfallRecordingShow('arena');
const gain = (cuts: Scene[], t: number) => wallFrame(cuts, t, [], duration).gain;

it('represents three distinct edges, including a full attack after a fade to black', () => {
  const { scenes } = original();
  expect(scenes.map(transitionAt)).toEqual(['cut', 'dip', 'hit', 'hit', 'dip', 'dip', 'hit', 'hit', 'dip']);
  const [previous, next] = scenes;
  for (const transition of ['dip', 'hit', 'cut'] as const) {
    const cuts = [previous, { ...next, transition }];
    expect(gain(cuts, next.time - 0.25)).toBeCloseTo(previous.gain * (transition === 'cut' ? 1 : 0.5));
    expect(gain(cuts, next.time)).toBe(transition === 'dip' ? 0 : next.gain);
    expect(gain(cuts, next.time + 0.25)).toBeCloseTo(next.gain * (transition === 'dip' ? 0.5 : 1));
  }
});

it('preserves both sides of every untouched legacy boundary under split, join and live record', () => {
  const before = original();
  const old = before.scenes;
  for (const s of old.slice(2)) s.pinned = true;
  const snapshot = structuredClone(before);
  const split = splitShot(before, 6, duration);
  expect(split.scenes[2].transition).toBe('dip');
  expect(split.scenes[4].transition).toBe('hit');
  expect(split.scenes[8].transition).toBe('hit');
  expect(changedShots(before, split, duration)).toEqual({ changed: new Set([0, 1]), removed: 0 });
  const back = removeShot(editShot(split, 1, { pinned: false }, duration), 1, duration);
  expect(changedShots(before, back, duration)).toEqual({ changed: new Set(), removed: 0 });
  expect(() => guardWall(before, back, duration)).not.toThrow();
  expect(() => guardWall(back, before, duration)).toThrow(/pinned/);
  const joined = removeShot(before, 1, duration);
  expect(joined.scenes[1].transition).toBe('hit');
  expect(joined.scenes[3].transition).toBe('dip');
  expect(changedShots(before, joined, duration)).toEqual({ changed: new Set([0]), removed: 1 });
  const take = insert(old, 4, duration, old[3]);
  for (const scenes of [split.scenes, joined.scenes, take]) {
    for (const { time } of old.slice(2)) {
      for (const delta of [-0.49, -0.25, -0.01, 0, 0.01, 0.25, 0.49]) {
        // Joining extends Dusk, replacing the shot before Open water.
        if (time === old[2].time && delta < 0 && scenes === joined.scenes) continue;
        expect(gain(scenes, time + delta)).toBeCloseTo(gain(old, time + delta), 9);
      }
    }
  }
  expect(before).toStrictEqual(snapshot);
});

it('protects both edges of pins from splice, retime, replacement take and look edits', () => {
  const before = original();
  const cuts = before.scenes;
  cuts[1].pinned = true;
  const snapshot = structuredClone(before);
  for (const forbidden of [
    () => splitShot(before, 21, duration),
    () => removeShot(before, 1, duration),
    () => removeCut(cuts, 2, true),
    () => editShot(before, 2, { look: 1 }, duration),
    () => editShot(before, 2, { transition: 'cut' }, duration),
    () => editShot(before, 2, { time: 31 }, duration),
    () => retime(cuts, 2, 31, duration),
    () => insert(cuts, cuts[2].time, duration, cuts[5]),
    () => guardWall(before, { ...before, scenes: [cuts[0], ...cuts.slice(2)] }, duration),
  ])
    expect(forbidden).toThrow(/pinned/);
  expect(before).toStrictEqual(snapshot);
  const adjusted = editShot(before, 1, { gain: 35 }, duration);
  expect(adjusted.scenes[1]).toMatchObject({ gain: 35, pinned: true });
  expect(editShot(before, 2, { transition: 'dip' }, duration).scenes[2].pinned).toBe(true);
  const unlocked = editShot(before, 1, { pinned: false }, duration);
  expect(removeShot(unlocked, 1, duration).scenes).toHaveLength(cuts.length - 1);
  expect(() => removeShot(unlocked, 0, duration)).toThrow(/opening/);
  expect(() => splitShot(before, 0.099, duration)).toThrow(/0.1/);
  expect(splitShot(before, cuts[1].time - 0.1, duration).scenes).toHaveLength(cuts.length + 1);
});

it('checks flash values and shared settings across imports independent of JSON key order', () => {
  const before = original();
  before.scenes[3].pinned = true;
  before.events = [{ time: 12, strength: 0.4, kind: 2 }];
  const after: Score = { ...before, events: [{ kind: 2, time: 12, strength: 0.4 }] };
  expect(() => guardWall(before, after, duration)).not.toThrow();
  for (const delta of [{ time: 11 }, { strength: 0.3 }, { kind: 3 }]) {
    const events = [{ ...after.events![0], ...delta }];
    expect(() => guardWall(before, { ...after, events }, duration)).toThrow(/pinned/);
  }
  for (const change of [{ mesh: true }, { mix: 1 }, { mask: 2 }, { blend: 1 }, { fit: 2 }, { events: [] }])
    expect(() => guardWall(before, { ...after, ...change }, duration)).toThrow(/pinned/);
  expect(() => guardWall({ ...before, events: undefined }, { ...after, events: [] }, duration)).toThrow(
    /pinned/,
  );
});

it('protects releases and light-sensitive exits across timing passes and generated variants', () => {
  const before = original();
  const show = night();
  Object.assign(before.scenes[3], { pinned: true, gain: 56 });
  Object.assign(before.scenes[4], { look: 1, slot: 5, inPoint: 0.75, flash: 2, power: 65, laser: 'off' });
  const snapshot = structuredClone(before);
  for (const brief of ['cinema', 'club', 'concert'] as const) {
    for (const pace of ['fast', 'phrases', 'keep'] as const) {
      const scenes = draft(recut(before.scenes, nightMap, pace), nightMap, brief, 1);
      expect(() => guardWall(before, { ...before, scenes }, duration)).not.toThrow();
    }
    const after = directWall(show, before, nightMap, brief, 2, true);
    expect(after.scenes[3]).toStrictEqual(before.scenes[3]);
    expect(after.scenes[4]).toMatchObject({
      look: 1,
      slot: 5,
      inPoint: 0.75,
      flash: 2,
      power: 65,
      laser: 'off',
    });
    expect(changedShots(before, after, duration).changed.size).toBeGreaterThan(0);
    const retry = directWall(show, before, nightMap, brief, 4, false, 4);
    expect(retry.scenes.filter((_, i) => i !== 4)).toEqual(before.scenes.filter((_, i) => i !== 4));
  }
  expect(before).toStrictEqual(snapshot);
});

it('opens native and OTIO scores with preserved hit timing and imports legacy Nightfall', async () => {
  const show = night();
  const before = original();
  expect(wallMusic(show)).toBe(nightMap);
  const legacy = await readWallFile(new File([JSON.stringify(before)], 'legacy.json'), show, '30');
  expect(legacy.score).toEqual(before);
  const score = splitShot(before, 6, duration);
  for (const file of [
    new File([saveList(score, recordingHash, duration)], 'take.walls.json'),
    new File([writeTimeline(score, recordingHash, duration, '29.97df')], 'take.OTIO'),
    new File([writeTimeline(score, recordingHash, duration, '25')], 'timeline.json'),
  ]) {
    const read = await readWallFile(file, show, '30');
    expect(read.score).toEqual(score);
    expect(bindWall(show, read.score).score.scenes[4].transition).toBe('hit');
    expect(() => guardWall(score, read.score, duration)).not.toThrow();
    await expect(readWallFile(file, { ...show, beatSha256: '1'.repeat(64) }, '30')).rejects.toThrow(
      /matching/,
    );
    await expect(readWallFile(file, { ...show, duration: duration - 1 }, '30')).rejects.toThrow(/matching/);
  }
});

it('uses each embedded EDL clock and the operator clock when there is no rate hint', async () => {
  const show = night();
  for (const rate of rates) {
    const list = cmx(original().scenes, duration, rate);
    const file = new File([list], 'wall.EDL');
    const imported = await readWallFile(file, show, '30');
    expect(imported.note).toContain('EDL rate ' + rate);
    expect(cmx(imported.score.scenes, duration, rate)).toBe(list);
    expect(imported.score.scenes.every((s) => s.pinned && s.transition === 'cut')).toBe(true);
    const plain = new File([list.replace(/^\* OA RATE .+$/m, '')], 'plain.edl');
    const manual = await readWallFile(plain, show, rate);
    expect(manual.score).toEqual(imported.score);
  }
});

it('rejects an invalid file, malformed timing, unlinked projects and mid-read relinks', async () => {
  const show = night();
  const malformed = original();
  const invalid = new File(['{!!!'], 'invalid.json');
  await expect(readWallFile(invalid, show, '30')).rejects.toThrow(/JSON/);
  await expect(readWallFile(new File([], 'empty.json'), show, '30')).rejects.toThrow(/nonempty/);
  await expect(readWallFile(invalid, { ...show, beatSha256: 'bad' }, '30')).rejects.toThrow(/Link/);
  const bad = JSON.parse(saveList(malformed, recordingHash, duration));
  bad.scenes[0].transition = 'flash';
  await expect(readWallFile(new File([JSON.stringify(bad)], 'bad.json'), show, '30')).rejects.toThrow(
    /cut 1/,
  );
  const pending = readWallFile(new File([cmx(malformed.scenes, duration)], 'wall.edl'), show, '30');
  show.beatSha256 = 'e'.repeat(64);
  await expect(pending).rejects.toThrow(/changed/);
  const custom = createShow('strip120');
  const initial = initialWall(wallMusic(custom));
  expect(initial.events).toEqual([]);
  expect(initial.scenes.every((s) => s.laser === 'score' && !s.flash && !s.power)).toBe(true);
});
