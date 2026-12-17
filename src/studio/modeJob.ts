import type { Show } from './model';
import { reviewMode, type ModeReview } from './modeReview';
import { rehearseMode, type ModeRehearsal } from './modeRehearsal';
import { modeChoices, modeSelection, modeStep, type ModeChoice } from './modeSelection';
import type { TraceMusicData } from './outputTrace';
import { check } from './replayInput';

import { enforceLimits, type ModeLimits } from './modeLimits';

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
  enforceLimits(review,job);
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

export type ModeSearch = ModeLimits & {kind:'modeSearch'; before:Show; selection:string};
export function searchModes(job:ModeSearch,progress?:(done:number,total:number)=>void) {
  const {before,selection,maxSlots,keepFine}=job;
  const {indices}=modeSelection(before,selection);
  const list=modeChoices(before,selection);
  const options=list.options.map((o,i)=>{
    const r=reviewMode(before,indices,o.key);
    enforceLimits(r,job);
    progress?.(i+1,list.options.length);
    return {key:o.key,product:o.product,mode:o.mode,status:r.status,reason:r.reason,changed:r.changed,
      slots:r.afterChannels,fineLost:r.fineLost};
  });
  const allowed=options.filter(o=>o.status==='ready'||o.status==='unchanged')
    .sort((a,b)=>a.slots!-b.slots! || a.changed-b.changed || a.fineLost.length-b.fineLost.length);
  return {selection:list.selection,selected:list.selected,limits:{maxSlots,keepFine:!!keepFine},
    decision:!allowed.length?'decline':allowed[0].status==='unchanged'?'keep':'substitute',
    recommended:allowed[0]?.key??null,eligible:allowed.map(o=>o.key),options,
    scope:'Single factory mode for the whole selection. Fewest occupied slots, then fewest changes and fine losses. No repacking or output. Recheck the limits when proposing.'};
}
