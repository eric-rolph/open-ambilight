import { localRequest } from './director';
import type { Transfer } from './tourData';
import type { TourOption } from './tourOptions';

export async function recommendTour(
  brief: string,
  options: TourOption[],
  transfer: Transfer,
  signal: AbortSignal,
) {
  if (!brief.trim() || brief.length > 1000) throw Error('Enter a lighting goal of up to 1,000 characters.');
  // Send only aggregate measurements. A reply is an index into this frozen
  // comparison, never free-form commands, fixture IDs, addresses or a show.
  const rows = options.map(({ title: _, commands, ...metrics }) => ({
    ...metrics,
    mode: commands.match(/^match (\w+)/m)?.[1] ?? transfer.rules.mode,
    donor: commands.match(/fill \w+ from (\w+)/)?.[1] ?? '',
  }));
  const response = await localRequest(
    'direct',
    { task: 'plan', brief: brief.trim(), context: 'Tour choices v1\n' + JSON.stringify(rows) },
    signal,
  );
  signal.throwIfAborted();
  const commands = response?.commands;
  const match =
    Array.isArray(commands) &&
    commands.length === 1 &&
    typeof commands[0] === 'string' &&
    /^option ([1-8])$/.exec(commands[0]);
  if (!match || !options[Number(match[1]) - 1]) throw Error('The model did not select a measured mapping.');
  return Number(match[1]) - 1;
}

export const priorities = {
  changes: 'Fewest flagged looks',
  error: 'Closest pixel levels',
  quiet: 'Protect quiet moments',
  motion: 'Keep moving heads',
  types: 'Fewest type changes',
  assigned: 'Most assignments',
  unused: 'Fewest dark fixtures',
};
export type Key = keyof typeof priorities;
export function rankTours(options: TourOption[], key: Key) {
  const sign = key === 'motion' || key === 'assigned' ? -1 : 1;
  return options
    .map((o, i) => ({ o, i }))
    .sort(
      ({ o: a }, { o: b }) =>
        a.lost - b.lost ||
        sign * (a[key] - b[key]) ||
        a.changes - b.changes ||
        b.motion - a.motion ||
        a.error - b.error ||
        b.assigned - a.assigned,
    );
}
