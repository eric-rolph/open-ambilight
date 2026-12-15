import type { Show } from './model';
import { equipment } from './equipment';
import {
  attributes,
  describeMove,
  editTracking,
  instruction,
  traceFixture,
  type Attribute,
  type Operation,
} from './tracking';

const command =
  /^cue\s+(current|[1-9]\d*)\s+fixture\s+(selected|[1-9]\d*)\s+(level|color)\s+(?:(\d{1,3}(?:\.\d{1,3})?%|#[\da-f]{6})\s+(track|only)|(block|release|clear))$/i;
export function trackingCommand(show: Show, line: string, current: number, selected?: number) {
  const match = command.exec(line);
  if (!match) return;
  const index = match[1].toLowerCase() === 'current' ? current : +match[1] - 1;
  const fixtureIndex = match[2].toLowerCase() === 'selected' ? (selected ?? 0) - 1 : +match[2] - 1;
  const fixture = show.fixtures[fixtureIndex];
  if (!fixture || !show.cues[index]) throw Error('Select an existing cue and fixture by number.');
  const id = fixture.id,
    attr = match[3].toLowerCase() as Attribute;
  const operation = (match[5] ?? match[6]).toLowerCase() as Operation;
  if (attr === 'color' && (operation === 'track' || operation === 'only') && !equipment(fixture).controls.color)
    throw Error('Fixture '+(fixtureIndex+1)+' has no full color mapping. Use level or choose another fixture.');
  const value = match[4]?.endsWith('%') ? parseFloat(match[4]) / 100 : match[4];
  const cues = editTracking(show.cues, { id, index, attr, operation, owner: 'assistant', value });
  const last = cues.findIndex((cue, i) => i > index && instruction(cue, id, attr));
  const end = last === -1 ? cues.length : last;
  const range = end === index + 1 ? 'Cue ' + (index + 1) : 'Cues ' + (index + 1) + '–' + end;
  const move = instruction(cues[index], id, attr);
  show.cues = cues;
  return {
    title: 'Fixture tracking',
    detail: range + ' · Fixture ' + (fixtureIndex + 1) + ' · ' + attr + ' · ' + describeMove(move),
    cueIndex: index,
    fixtureIndex,
  };
}

export function trackingContext(show: Show, index: number, fixture: number) {
  const id = show.fixtures[fixture]?.id;
  if (!id) return [];
  return attributes.flatMap((attr) => {
    const source = traceFixture(show.cues, id, attr)[index];
    return source
      ? [
          'Fixture ' +
            (fixture + 1) +
            ' ' +
            attr +
            ' from cue ' +
            (source.index + 1) +
            ' · ' +
            describeMove(source),
        ]
      : [];
  });
}

// Structural commands can truncate a protected region without touching the
// source cue. Compare the actual start and next move for each protected span.
function protectedSpans(show: Show) {
  const ends = new Map<string, number>();
  const result = new Map<string, string>();
  for (let i = show.cues.length - 1; i >= 0; i--) {
    const cue = show.cues[i];
    if (!cue.tracking) continue;
    for (const [id, row] of Object.entries(cue.tracking)) {
      for (const attr of attributes) {
        const move = row[attr];
        if (!move) continue;
        const lane = JSON.stringify([id, attr]);
        if (move.protected) {
          result.set(
            JSON.stringify([cue.id, id, attr]),
            JSON.stringify([cue.time, ends.get(lane) ?? show.duration, move.value, move.kind, move.owner]),
          );
        }
        ends.set(lane, cue.time);
      }
    }
  }
  return result;
}
export function guardProtectedTracking(before: Show, after: Show) {
  if (!before.cues.some((c) => c.tracking)) return;
  const target = protectedSpans(after);
  for (const [key, signature] of protectedSpans(before)) {
    if (target.get(key) === signature) continue;
    const [cue, id, attr] = JSON.parse(key);
    const i = before.cues.findIndex((c) => c.id === cue),
      f = before.fixtures.findIndex((unit) => unit.id === id);
    throw Error(
      `This would change the protected ${attr} or its duration on fixture ${f + 1}, cue ${i + 1}. Review it in Cues → Tracking.`,
    );
  }
}
