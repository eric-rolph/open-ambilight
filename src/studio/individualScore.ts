import type { Show } from './model';
import { editIndividuals } from './individualTime';
import { scoreWindows } from './individualScoreWindows';
import { detailLanes, type DetailLane } from './transition';

/** Score one attribute in one undoable edit. Never recompose any cue. */
export function scoreIndividual(s: Show, indices: number[], selection: number[], lane: DetailLane): Show {
  if (!detailLanes.includes(lane)) throw Error('Choose a timing attribute to score.');
  const numbers = new Map(s.cues.map((cue, i) => [cue, i]));
  const window = scoreWindows(s, selection, lane);
  return editIndividuals(s, indices, selection, lane, (_, cue, ordinal) =>
    window(cue, numbers.get(cue)!, ordinal),
  );
}
