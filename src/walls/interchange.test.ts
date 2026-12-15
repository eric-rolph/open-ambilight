import { describe, expect, it } from 'vitest';
import { recordingHash as hash, recordingLength as length } from '../studio/nightfallRecording';
import { fps, rates } from '../studio/timecode';
import { cmx, cmxRate } from './edl';
import { writeTimeline, readTimeline, conformEdl } from './interchange';
import { arrange, flashes, type Score } from './score';

const full = (): Score => ({
  format: 'open-ambilight/walls-1',
  mask: 2,
  mix: 82,
  blend: 3,
  fit: 1,
  mesh: true,
  events: flashes,
  scenes: arrange().map((c, i) => ({
    ...c,
    slot: i % 7,
    transition: i % 2 ? 'cut' : 'dip',
    pinned: i % 2 === 0,
    laser: i % 2 ? 'braid' : 'off',
    inPoint: i * 10.632,
  })),
});
const timeline = () => JSON.parse(writeTimeline(full(), hash, length));
const open = (root: any) => readTimeline(JSON.stringify(root), hash, length);
const video = (t: any) => t.tracks.children[0];
function plain() {
  const t = timeline();
  t.metadata = {};
  t.global_start_time.value = 30 * 3600;
  for (const [i, clip] of video(t).children.entries()) {
    clip.metadata = {};
    clip.media_references.DEFAULT_MEDIA = {
      OTIO_SCHEMA: 'ExternalReference.1',
      target_url: 'https://private.invalid/sub/venue-' + (i % 3) + '.mov?ticket=sensitive',
      available_range: {
        OTIO_SCHEMA: 'TimeRange.1',
        start_time: { OTIO_SCHEMA: 'RationalTime.1', value: 90000, rate: 25 },
        duration: { OTIO_SCHEMA: 'RationalTime.1', value: 5000, rate: 25 },
      },
    };
    clip.source_range.start_time.value += 108000;
  }
  return t;
}
describe('Wall video interchange', () => {
  for (const r of rates)
    it('preserves exact score and independent frame-rounded cuts at ' + r, () => {
      const score = full();
      const t = writeTimeline(score, hash, length, r);
      expect(readTimeline(t, hash, length).score).toEqual(score);
      const list = cmx(score.scenes, length, r);
      expect(cmxRate(list)).toBe(r);
      const result = conformEdl(list, hash, length, r);
      expect(cmx(result.score.scenes, length, r)).toEqual(list);
      for (const [i, c] of result.score.scenes.entries()) {
        expect(Math.abs(c.time - score.scenes[i].time)).toBeLessThanOrEqual(0.50001 / fps(r));
        expect(Math.abs(c.inPoint! - score.scenes[i].inPoint!)).toBeLessThanOrEqual(0.50001 / fps(r));
        expect(c.flash).toBe(0);
        expect(c.pinned).toBe(true);
      }
    });
  it('reassembles a 512-cut wall score without subframe drift', () => {
    const score = full();
    const base = score.scenes;
    score.scenes = Array.from({ length: 512 }, (_, i) => ({
      ...base[i % base.length],
      time: (i * length) / 512,
    }));
    const result = readTimeline(writeTimeline(score, hash, length, '23.976'), hash, length);
    expect(result.score).toEqual(score);
  });
  it('keeps automatic flash timing distinct from an empty event list and respects editorial black', () => {
    const score = full();
    delete score.events;
    expect(readTimeline(writeTimeline(score, hash, length), hash, length).score).toEqual(score);
    const bl = '001 BL V C 00:00:00:00 00:00:05:00 00:00:00:00 00:00:05:00';
    expect(conformEdl(bl, hash, 5, '25').score.scenes[0]).toMatchObject({ gain: 0, flash: 0, laser: 'off' });
    expect(() => conformEdl(bl.replace(' BL ', ' SLOT0007 '), hash, 5, '25')).toThrow(/slot/);
  });
  it('uses editorial duration, name and source trim, even after a split', () => {
    const t = timeline(),
      clips = video(t).children;
    const second = structuredClone(clips[0]);
    second.source_range.duration.value -= 25;
    second.source_range.start_time.value += 25;
    second.name = 'New clip';
    clips[0].source_range.duration.value = 25;
    clips.splice(1, 0, second);
    const result = open(t);
    expect(result.score.scenes[1]).toMatchObject({ name: 'New clip', time: 25 / 30, inPoint: 25 / 30 });
    expect(result.score.scenes.slice(2)).toEqual(full().scenes.slice(1));
  });
  it('rebases timecoded media, detects shared sources and keeps URLs out of scores', () => {
    const t = plain(),
      clip = video(t).children[0];
    clip.OTIO_SCHEMA = 'Clip.1';
    clip.media_reference = clip.media_references.DEFAULT_MEDIA;
    delete clip.media_references;
    t.tracks.children.push({ OTIO_SCHEMA: 'Track.1', kind: 'Audio', children: [] });
    const result = open(t);
    expect(result.audio).toBe(1);
    expect(result.origin).toBe(3600);
    expect(result.slots).toHaveLength(3);
    expect(result.score.scenes.map((c) => c.slot)).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3]);
    expect(result.score.scenes[1].inPoint).toBeCloseTo(10.632, 8);
    expect(JSON.stringify(result)).not.toMatch(/private|sensitive/);
    expect(result.score.events).toEqual([]);
  });
  it('checks native metadata against music and rejects partial transfers and destructive approximations', () => {
    for (const edit of [
      (root: any) => delete root.metadata,
      (root: any) => delete video(root).children[0].metadata,
      (root: any) => (video(root).children[0].metadata['org.openambilight.walls'].scene.look = 34),
      (root: any) => video(root).children[0].source_range.duration.value++,
      (root: any) => (video(root).children[0].source_range.duration.rate = 0),
      (root: any) => (video(root).children[0].OTIO_SCHEMA = 'Gap.1'),
      (root: any) => (video(root).children[0].OTIO_SCHEMA = 'Transition.1'),
      (root: any) => (video(root).enabled = false),
      (root: any) => video(root).children[0].effects.push({ OTIO_SCHEMA: 'LinearTimeWarp.1' }),
      (root: any) => root.tracks.children.push(video(root)),
    ]) {
      const t = timeline();
      edit(t);
      expect(() => open(t)).toThrow();
    }
    const t = plain();
    for (const [i, c] of video(t).children.entries())
      c.media_references.DEFAULT_MEDIA.target_url = 'file:///source' + i;
    expect(() => open(t)).toThrow(/six/);
    expect(() => readTimeline(writeTimeline(full(), hash, length), 'bad', length)).toThrow(/matching/);
  });
  it('preserves ordinary CMX edit timing and source identity with a one-hour origin', () => {
    const list = [
      'TITLE: V1',
      'FCM: NON-DROP FRAME',
      '001 AX V C 00:00:02:04 00:00:07:04 01:00:00:00 01:00:05:00',
      '* FROM CLIP NAME: Rock.wav.mov',
      '* FROM FILE: C:/private/media.mov',
      '002 CAM-B V C 00:00:01:01 00:00:03:01 01:00:05:00 01:00:07:00',
      '003 AX V C 00:00:00:00 00:00:02:00 01:00:07:00 01:00:09:00',
      '* FROM FILE: C:/private/media.mov',
    ].join('\r\n');
    const result = conformEdl(list, hash, 9, '25');
    expect(result.origin).toBe(3600);
    expect(result.score.scenes.map((s) => s.slot)).toEqual([1, 2, 1]);
    expect(result.score.scenes[0].inPoint).toBe(2.16);
    expect(result.score.scenes[2].time).toBe(7);
    expect(JSON.stringify(result)).not.toContain('private');
    for (const edit of ['V D', 'A C', 'V W'])
      expect(() => conformEdl(list.replace('V C', edit), hash, 9, '25')).toThrow();
  });
});
