// Route explicit simulation requests locally, including when a model is
// connected. Free-form design directions continue through the timing planner.
export type MotorRequest = { fit: boolean; indices: number[]; axis?: 'zoom' };

export function motorRequest(
  text: string,
  count: number,
  current: number,
  selection: () => number[],
): MotorRequest | undefined {
  const words = text
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ');
  const match =
    /^(?:please )?(check|audit|rehearse|simulate|fit|fix|correct) (?:the )?(?:late )?(motor(?:s| timing| travel| moves)?|movers|moving heads|pan and tilt|late moves|(?:zoom|lens)(?: timing| travel| moves| arrivals| motors)?)(?: (?:in|on|for|across|throughout) (.+))?$/.exec(
      words,
    );
  if (!match) return;
  const where = match[3]?.replace(/^the /, '');
  let indices: number[];
  if (!where || /^(?:selected cues|selection)$/.test(where)) indices = selection();
  else if (/^(?:whole show|entire show|all cues|show)$/.test(where))
    indices = Array.from({ length: count }, (_, i) => i);
  else if (where === 'this cue' || where === 'current cue') indices = [current];
  else {
    const span = /^cues? (\d+)(?:\s*(?:to|through|[-–])\s*(\d+))?$/.exec(where);
    if (!span) throw Error('Choose this cue, the selected cues, a cue range or the whole show.');
    const a = Number(span[1]),
      b = Number(span[2] ?? span[1]);
    if (a < 1 || b < a || b > count) throw Error('Choose cues in order from 1 to ' + count + '.');
    indices = Array.from({ length: b - a + 1 }, (_, i) => a + i - 1);
  }
  indices = [...new Set(indices)].filter((i) => i > 0).sort((a, b) => a - b);
  if (!indices.length) throw Error('Select a cue after the opener to check its arrival.');
  return {
    fit: ['fit', 'fix', 'correct'].includes(match[1]),
    indices,
    ...(/^(zoom|lens)/.test(match[2]) ? { axis: 'zoom' as const } : {}),
  };
}
