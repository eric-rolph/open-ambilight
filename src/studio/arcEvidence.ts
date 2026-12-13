import type { ArcEvidence } from './arcMusic';

export function explain(e: ArcEvidence, previous: number) {
  if (!e.energy && !e.bass && !e.air && !e.attacks && !e.tone) return 'No measurable signal in this passage.';
  const returnTo = e.repeat === undefined ? '' : 'A phrase from cue ' + (e.repeat + 1) + ' returns. ';
  if (e.bass >= 60 && e.energy - previous >= 26 && e.peak !== undefined)
    return returnTo + 'Bass surges after a quieter passage.';
  const trend = e.rise >= 12 ? 'Pressure builds. ' : e.rise <= -12 ? 'Energy falls away. ' : '';
  const texture =
    e.bass >= 63
      ? 'Low end leads'
      : e.air >= 48
        ? 'Bright upper frequencies'
        : e.tone >= 63
          ? 'Pitched notes carry the phrase'
          : e.attacks >= 55
            ? 'Fast, distinct attacks'
            : 'Midrange leads';
  const detail =
    e.attacks >= 55 && e.bass >= 63
      ? ' with tightly spaced hits'
      : e.tone >= 65 && e.bass >= 63
        ? ' with sustained notes'
        : e.attacks <= 12 && e.tone >= 45
          ? ' with space between hits'
          : '';
  return returnTo + trend + texture + detail + '.';
}
