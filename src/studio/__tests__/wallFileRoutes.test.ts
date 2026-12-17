import { it, expect } from 'vitest';
import { cmx, saveList } from '../../walls/edl';
import { writeTimeline } from '../../walls/interchange';
import { nightMap } from '../../walls/score';
import { inspectExchange } from '../fileExchange';
import { nightfallRecordingShow, recordingHash, recordingLength } from '../nightfallRecording';
import { exportOtio } from '../otio';
import { initialWall } from '../wallEdit';

it('distinguishes the video track from an effects handoff when opening files in Studio', async () => {
  const show = nightfallRecordingShow();
  const wall = initialWall(nightMap);
  const otio = writeTimeline(wall, recordingHash, recordingLength, '30');
  const inspect = (text: string, name: string) => inspectExchange(show, new File([text], name));
  expect(await inspect(exportOtio(show), 'previews.otio')).toBe('packages');
  expect(await inspect(otio, 'wall.otio')).toBe('wallTrack');
  expect(await inspect(otio, 'timeline.json')).toBe('wallTrack');
  expect(await inspect(saveList(wall, recordingHash, recordingLength), 'track.walls.json')).toBe('wallTrack');
  expect(await inspect(cmx(wall.scenes, recordingLength, '30'), 'show.EDL')).toBe('wallTrack');
  const external = JSON.parse(otio);
  delete external.metadata;
  expect(await inspect(JSON.stringify(external), 'cuts.otio')).toBe('wallTrack');
  await expect(inspect('{invalid', 'broken.otio')).rejects.toThrow();
});
