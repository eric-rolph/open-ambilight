import { localRequest } from './director';
import type { Cue, Layer } from './model';
import { validateRevision, type Revision } from './revision';

const updateLauncher = 'Restart the updated Windows launcher to use local model edits.';

/** Send a single example of the selected controls. Scope and application stay in the editor. */
export async function suggestRevision(
  prompt: string,
  context: { cue: Cue; layer: Layer; count: number },
  signal: AbortSignal,
): Promise<Revision> {
  signal.throwIfAborted();
  const brief = prompt.trim();
  if (!brief || brief.length > 1600) throw Error('Describe the edit in 1 to 1,600 characters.');
  const { cue, layer, count } = context;
  if (!Number.isInteger(count) || count < 1 || count > 512 * 24)
    throw Error('Choose the layers to edit first.');

  const {
    colors,
    movement,
    effect,
    signal: input,
    blend,
    level,
    speed,
    travel,
    phase,
    spread,
    amount,
    zoom,
    gobo,
  } = layer;
  const current = {
    colors,
    movement,
    effect,
    signal: input,
    blend,
    level,
    speed,
    travel,
    phase,
    spread,
    amount,
    zoom,
    gobo,
    fade: cue.fade,
  };
  let result: unknown;
  try {
    result = await localRequest('direct', { task: 'revision', brief, count, current }, signal);
  } catch (error) {
    signal.throwIfAborted();
    // Pre-edit launchers expect a full track request. Never retry as a score.
    if (error instanceof Error && error.message === 'Use up to 512 characters for track.')
      throw Error(updateLauncher);
    if (error instanceof TypeError || error instanceof SyntaxError)
      throw Error('Could not reach the local Director. Restart the Windows launcher and check LM Studio.');
    throw error;
  }
  signal.throwIfAborted();
  if (!result || typeof result !== 'object' || !('revision' in result)) throw Error(updateLauncher);
  return validateRevision(result.revision);
}
