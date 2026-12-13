export const maxSteps = 24;
export const maxCommand = 240;

export function planSteps(text: string) {
  if (/[\u007f\u0085\u2028\u2029]/.test(text)) throw Error('Use a line break between steps.');
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 1 || lines.length > maxSteps) throw Error('Use 1–24 steps, one per line.');
  for (const line of lines) {
    if (line.length > maxCommand || /[\x00-\x1f]/.test(line))
      throw Error('Keep each command on one line of up to 240 characters.');
  }
  return lines;
}
