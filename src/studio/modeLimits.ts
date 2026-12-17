import type { ModeReview } from './modeReview';
import { maxCommand } from './planSteps';
import { check } from './replayInput';

export type ModeLimits = { maxSlots?: number; keepFine?: boolean };
export type ModeChoice = ModeLimits & { selection: string; key: string };

export function modeLine({selection,key,maxSlots,keepFine}:ModeChoice) {
  check(maxSlots===undefined || Number.isSafeInteger(maxSlots)&&maxSlots>=1&&maxSlots<=16777216,
    'Choose a whole slot limit from 1 to 16777216.');
  const line='fixtures '+selection+' substitute '+key+
    (maxSlots===undefined?'':' slots '+maxSlots)+(keepFine?' fine':'');
  check(line.length<=maxCommand,'Use a shorter fixture selection.');
  return line;
}

export function parseModeLine(line?:string):ModeChoice|undefined {
  const m=/^fixtures\s+([\d, -]+|[a-z_]+)\s+substitute\s+([\w-]+)(?:\s+slots\s+([1-9]\d{0,7}))?(\s+fine)?$/i.exec(line??'');
  if (!m) return;
  const choice={selection:m[1].trim().toLowerCase(),key:m[2].toLowerCase(),maxSlots:m[3]?+m[3]:undefined,keepFine:!!m[4]};
  modeLine(choice);
  return choice;
}

// All selection groups contribute to fineLost before the bounded report is
// paged. A limit applies to the whole selection including unchanged units.
export function enforceLimits(review:ModeReview,{maxSlots,keepFine}:ModeLimits) {
  check(maxSlots===undefined||Number.isSafeInteger(maxSlots)&&maxSlots>0,'Choose a positive, whole slot limit.');
  if (review.status!=='ready'&&review.status!=='unchanged') return;
  const failures:string[]=[];
  if (maxSlots!==undefined && (review.afterChannels===null || review.afterChannels>maxSlots))
    failures.push('Selection needs '+review.afterChannels+' slots. Limit is '+maxSlots+'.');
  if (keepFine && review.fineLost.length)
    failures.push('Fine control required. Would reduce '+review.fineLost.join(', ')+'.');
  if (failures.length) {
    review.status='blocked';
    review.reason=failures.join(' ');
  }
}
