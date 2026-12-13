import { localRequest } from './director';
import { housePaths, type HousePath } from './aerial';
import type { Cue, Layer } from './model';
import { validateRevision, type Revision } from './revision';

const updateLauncher = 'Restart the updated Windows launcher to use AI edits.';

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
    iris,
    frost,
    framing,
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
    iris,
    frost,
    framing,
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
      throw Error(
        'Could not reach the local Director. Restart the Windows launcher and check AI connections.',
      );
    throw error;
  }
  signal.throwIfAborted();
  if (!result || typeof result !== 'object' || !('revision' in result)) throw Error(updateLauncher);
  const change = validateRevision(result.revision);
  // A model can confuse the ring pattern with the iris motor. Keep the
  // two controls independent even when a provider ignores the examples.
  if (change.gobo === 'iris' && !/\b(?:gobo|pattern|rings?)\b/i.test(brief))
    throw Error('The model suggested a ring pattern. Use iris with a percentage for beam diameter.');
  if (/\b(?:frame|framing|blades?|shutters?)\b/i.test(brief)) {
    if (change.movement === 'diamond' && !/\b(?:move|motion|movement|path)\b/i.test(brief))
      throw Error('The model suggested diamond motion. Use frame diamond to shape the beam.');
    if (change.gobo === 'open' && !/\b(?:gobo|pattern)\b/i.test(brief))
      throw Error('The model suggested clearing a gobo. Use frame open to withdraw the blades.');
  }
  // A model can abbreviate "opening fan" to "fan", which would turn a
  // preview formation into a motor command. Preserve unambiguous UI names.
  const words = ' ' + brief.toLowerCase().replace(/[^a-z0-9']+/g, ' ') + ' ';
  const named = (Object.keys(housePaths) as HousePath[]).filter((key) =>
    words.includes(' ' + housePaths[key].split(' · ')[1].toLowerCase() + ' '),
  );
  const ambiguous =
    /\b(no|not|never|don't|don t|without|except|avoid|remove|replace|instead|keep|from|leave|disable|stop|off|cancel|end|exclude|skip|preserve|unchanged|like|less)\b/.test(
      words,
    );
  if (named.length && (named.length > 1 || ambiguous) && change.movement)
    throw Error('The movement request is ambiguous. Request a single path in positive terms.');
  if (named.length === 1 && !ambiguous) {
    change.movement = named[0];
    if (named[0] === 'canopy' && change.effect === 'fan' && !words.includes(' fan effect '))
      delete change.effect;
  }
  return change;
}
