import { applyCueCommand } from './cueCommands';
import { markLine } from './markCommands';
import { validateShow, type Show } from './model';
import { planSteps } from './showPlan';
import { recordEdits, type Author } from './programFields';
import { guardProgram } from './programming';

// The selector boundary must match cueCommands.selector exactly. A verb
// inside a quoted name or an operator note is data, never another command.
const allowed = /^cues?\s+(?:"[^"]+"|[^"\s]+)\s+(trigger|fade|timing|mark|rename|note)\s+.+$/i;

export function applyStackDraft(
  original: Show,
  active: number,
  text: string,
  author: Author = 'operator',
): { show: Show; index: number } {
  if (!Number.isInteger(active) || !original.cues[active]) throw Error('Select a cue in the stack.');
  const lines = planSteps(text);
  const show = structuredClone(original);
  let index = -1;
  for (const [i, raw] of lines.entries()) {
    try {
      const line = markLine(raw);
      const match = allowed.exec(line);
      if (!match || line.includes(';'))
        throw Error(
          'Use one cue trigger, fade, timing, mark, rename or note command per line in the stack editor.',
        );
      // "current" always means the cue selected when the draft was opened.
      const result = applyCueCommand(show, line, active, 0);
      if (result?.cueIndex === undefined) throw Error('Select a cue in the stack.');
      if (match[1].toLowerCase() === 'trigger' && result.cueIndex === 0 && show.cues[0].trigger)
        throw Error('Cue 1 requires manual GO. Set automatic triggers on cue 2 or later.');
      if (index < 0) index = result.cueIndex;
    } catch (error) {
      throw Error(
        'Step ' + (i + 1) + ' · ' + (error instanceof Error ? error.message : 'Check the cue edit.'),
      );
    }
  }
  recordEdits(original, show, author);
  if (author !== 'operator') guardProgram(original, show);
  return { show: validateShow(show), index };
}
