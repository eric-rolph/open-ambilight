import type { Show } from './model';
import { reviewMode, type ModeReview } from './modeReview';
import { rehearseMode, type ModeRehearsal } from './modeRehearsal';
import { modeStep, type ModeChoice } from './modeSelection';
import type { TraceMusicData } from './outputTrace';
import { check } from './replayInput';

export type ModeJob = ModeChoice & {
  kind: 'mode'; before: Show; time?: number; music?: TraceMusicData;
  fixture?: number; start?: number; count?: number;
};
export type ModeResult = {
  review: ModeReview; sample?: ModeRehearsal;
  line?: string; scope: string;
};

export function runMode(job: ModeJob, progress?: (done:number,total:number) => void): ModeResult {
  const { before, key, time, music, fixture, start, count } = job;
  const { indices, line } = modeStep(before, job);
  let muted: Show | undefined;
  const review = reviewMode(before,indices,key,proposal => { muted = proposal; });
  const result: ModeResult = {
    review,
    scope: 'Software comparison only. Keeps addresses. Changed fixtures are muted in the draft. ' +
      'Rehearsal alone uses their previous on/off states. Physical behavior and output are unverified.',
  };
  if (review.status !== 'ready') return result;
  result.line = line;
  if (time === undefined) return result;
  check(!!music, 'Choose a playback source before sampling channels.');
  check(!!muted, 'The replacement is no longer available.');
  result.sample = rehearseMode(before, muted, indices, time, music, { fixture, start, count, progress });
  return result;
}
