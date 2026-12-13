import type { Show } from './model';
import { filmStudy } from './referenceStudies';
import { compileStudy } from './referenceScore';
import { embedPassage } from './referencePassages';
import { alignMusic } from './referenceTiming';
import { dropMotion } from './referenceMotion';
import { colorSequence } from './referenceColor';
import { demoMap } from './score';
import { songEvents } from './referenceSong';

/** Start with the uncorrected passage. The example runs the real travel
 * check at startup, so the proposed timings always reflect the loaded rig. */
export function travelStudy(show: Show): Show {
  const original = filmStudy('cabin');
  const place = { start: 30, length: original.length };
  const beat = songEvents(demoMap(show.duration, show.bpm), show.duration).find((e) => e.kind === 'drop')!;
  const study = alignMusic(original, place, [{ ...beat, index: 3 }]);
  const all = study.frames.map((_, i) => i);
  const moves = dropMotion(study, place, all, 60 / show.bpm);
  for (const [i, d] of moves) study.frames[i].design = d;
  for (const row of colorSequence(study, 0, all.length - 1, 'drop', study.frames[0].colors))
    study.frames[row.index].colors = row.colors;
  const draft = compileStudy({ ...show, name: 'Nightfall · Motor rehearsal' }, study, place);
  return embedPassage(draft, study, place, 'cabin');
}
