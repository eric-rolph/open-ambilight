import { arcPalettes } from './arcLook';
import { arcOf, sectionOf } from './arcPlan';
import type { Cue, Show } from './model';
import { patterns, pixelDefaults, pixelRanges, validatePixelLook, type PixelLook, type PixelTarget } from './pixelLook';
import { maxCommand, maxSteps, planSteps } from './planSteps';

export function pixelSurfaces(show: Show) {
  const counts = { matrix: 0, strip: 0 };
  for (const f of show.fixtures)
    if (f.enabled && (f.kind === 'strip' || f.kind === 'matrix')) counts[f.kind] += f.ledCount;
  return counts;
}

export function scoredPixels(cue: Cue, target: PixelTarget): PixelLook {
  const arc = arcOf(cue);
  const section = sectionOf(cue);
  const still = section === 'breakdown' || section === 'outro' || section === 'intro';
  const pattern = section === 'finale' ? 'orbit' : section === 'build' ? 'blades' :
    section === 'drop' ? (arc.shape === 'echo' ? 'ripple' : 'chevrons') :
    still ? 'silk' : arc.shape === 'strike' ? 'facets' : 'ripple';
  return { target, pattern, palette: 'source', level: still ? 58 : 81,
    speed: Math.round(arc.motion * (still ? .42 : 1)), detail: still ? 3 : 5,
    response: still ? 28 : 62 };
}

// A partial command preserves the other properties of each individual cue.
export function readPixels(words: string, prior: PixelLook) {
  const value = { ...prior };
  const tokens = words.toLowerCase().trim().split(/\s+/);
  const fields = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const part = tokens[i];
    let key: keyof PixelLook;
    if (part === 'matrix' || part === 'strip') value[key = 'target'] = part;
    else if (Object.hasOwn(patterns, part)) value[key = 'pattern'] = part as PixelLook['pattern'];
    else if (Object.hasOwn(arcPalettes, part)) value[key = 'palette'] = part as PixelLook['palette'];
    else if (Object.hasOwn(pixelRanges, part) && /^-?\d+%?$/.test(tokens[i + 1])) {
      key = part as keyof typeof pixelRanges;
      value[key] = parseInt(tokens[++i]);
    } else throw Error('Try “cue 7 pixels matrix chevrons glacier level 80 speed 50”.');
    if (fields.has(key)) throw Error('Set pixel ' + key + ' only once per step.');
    fields.add(key);
  }
  validatePixelLook(value);
  return value;
}
export function pixelCommand(show: Show, selected: number[], words: string) {
  const choices = words.toLowerCase().split('|').map(x => x.trim());
  if (choices.length !== 1 && choices.length !== selected.length)
    throw Error('Give one pixel pattern per cue in the range.');
  const available = pixelSurfaces(show);
  let first = -1, changed = 0, locked = 0;
  for (const [n, i] of selected.entries()) {
    const cue = show.cues[i];
    if (cue.arc?.locked) { locked++; continue; }
    const spec = choices.length === 1 ? choices[0] : choices[n];
    const old = cue.pixels;
    const image = spec === 'clear' ? undefined : readPixels(spec, old ?? pixelDefaults);
    if (image && !available[image.target])
      throw Error('No enabled ' + (image.target === 'matrix' ? 'matrix tiles' : 'LED strips') + ' on this rig.');
    if (JSON.stringify(old) === JSON.stringify(image)) continue;
    if (image) cue.pixels = image;
    else delete cue.pixels;
    if (first < 0) first = i;
    changed++;
  }
  if (locked === selected.length) throw Error('All targeted cues are locked.');
  return { title: 'Pixel surface', detail: changed + ' changed · ' + words + (locked ? ' · skipped ' + locked + ' locked' : ''),
    cueIndex: first < 0 ? selected[0] : first };
}

export function pixelSteps(show: Show, ids: number[], changes: (i: number) => PixelLook | undefined, previous = '') {
  const groups: { a: number; b: number; command: string }[] = [];
  let changed = 0, locked = 0;
  const available = pixelSurfaces(show);
  for (const i of ids) {
    const cue = show.cues[i];
    if (cue.arc?.locked) { locked++; continue; }
    const p = changes(i);
    if (p) {
      validatePixelLook(p);
      if (!available[p.target]) throw Error('Choose a pixel surface on the current rig.');
    }
    const before = cue.pixels;
    const command = p ? [
      p.target !== before?.target && p.target, p.pattern !== before?.pattern && p.pattern,
      p.palette !== before?.palette && p.palette,
      ...Object.keys(pixelRanges).map(field => {
        const key = field as keyof typeof pixelRanges;
        return p[key] !== before?.[key] && key + ' ' + p[key];
      }),
    ].filter(Boolean).join(' ') : before ? 'clear' : '';
    if (!command) continue;
    changed++;
    const last = groups.at(-1);
    if (last && last.b === i - 1 && last.command === command) last.b = i;
    else groups.push({ a: i, b: i, command });
  }
  if (!changed) throw Error(locked === ids.length ? 'All targeted cues are locked.' : 'No change to the pixel surface.');
  const steps = previous.trim() ? planSteps(previous) : [];
  const line = (g: typeof groups[number]) =>
    'cue ' + (g.a + 1) + (g.b === g.a ? '' : '-' + (g.b + 1)) + ' pixels ' + g.command;
  for (let i = 0; i < groups.length && steps.length + groups.length > maxSteps; i++) {
    const row = groups[i];
    if (row.a !== row.b) continue;
    while (i + 1 < groups.length) {
      const next = groups[i + 1];
      if (next.a !== next.b || row.b + 1 !== next.a) break;
      const joined = { ...row, b: next.b, command: row.command + ' | ' + next.command };
      if (line(joined).length > maxCommand) break;
      Object.assign(row, joined);
      groups.splice(i + 1, 1);
    }
  }
  if (steps.length + groups.length > maxSteps) throw Error('Choose a smaller passage to fit the 24-step draft.');
  return { first: groups[0].a, text: planSteps([...steps, ...groups.map(line)].join('\n')).join('\n'), changed, locked };
}
