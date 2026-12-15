import { arcPalettes } from './arcLook';
import { arcOf, sectionOf } from './arcPlan';
import type { Cue, Show } from './model';
import { isPixelTarget, patterns, pixelDefaults, pixelKind, pixelKinds, pixelLooks, pixelOn, pixelRanges,
  pixelTargets, setPixelTrack, validatePixelLook, type PixelLook, type PixelTarget } from './pixelLook';
import { roles } from './stageGroups';
import { maxCommand, maxSteps, planSteps } from './planSteps';

export function pixelSurfaces(show: Show) {
  const counts = Object.fromEntries(pixelTargets.map(t => [t, 0])) as Record<PixelTarget,number>;
  for (const f of show.fixtures) {
    if (!f.enabled || (f.kind !== 'strip' && f.kind !== 'matrix')) continue;
    counts[f.kind] += f.ledCount;
    counts[`${f.kind}-${f.group}`] += f.ledCount;
  }
  return counts;
}

export function scoredPixels(cue: Cue, target: PixelTarget, next?: Cue): PixelLook {
  const arc = arcOf(cue);
  const section = sectionOf(cue);
  const look = (pattern: PixelLook['pattern'], level: number, pace: number, detail: number, response: number): PixelLook =>
    ({ target, pattern, palette: 'source', level, speed: Math.max(-200, Math.min(200, Math.round(arc.motion * pace))),
      detail, response });
  // Leave headroom for stage lights and space before a release. The musical
  // direction is a starting point for both the model and the manual controls.
  switch (section) {
    case 'intro': return look('silk', 46, .32, 2, 20);
    case 'breakdown': return look('ripple', 38, -.28, 3, 24);
    case 'suspense': return look('silk', 6, 0, 1, 0);
    case 'build': return next && sectionOf(next) === 'build'
      ? look('blades', 58, .64, 3, 44) : look('blades', 72, 1, 6, 66);
    case 'drop': return look(arc.shape === 'echo' ? 'ripple' : 'chevrons', 84, 1, 4, 75);
    case 'finale': return look('orbit', 89, 1, 5, 82);
    case 'outro': return next ? look('silk', 42, .36, 2, 16) : look('silk', 14, .15, 1, 8);
    default:
      if (arc.shape === 'strike' || arc.shape === 'swell') return look('facets', 66, .72, 5, 68);
      return look('ripple', 64, .58, 4, 48);
  }
}

// A partial command preserves the other properties of each individual cue.
export function readPixels(words: string, prior: PixelLook) {
  const value = { ...prior };
  const tokens = words.toLowerCase().trim().split(/\s+/);
  const fields = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const part = tokens[i];
    let key: keyof PixelLook;
    if (isPixelTarget(part)) {
      key = 'target';
      value.target = part;
    } else if (Object.hasOwn(patterns, part)) {
      key = 'pattern';
      value.pattern = part as PixelLook['pattern'];
    } else if (Object.hasOwn(arcPalettes, part)) {
      key = 'palette';
      value.palette = part as PixelLook['palette'];
    } else if (Object.hasOwn(pixelRanges, part) && /^-?\d+%?$/.test(tokens[i + 1])) {
      key = part as keyof typeof pixelRanges;
      value[key] = parseInt(tokens[++i]);
    } else throw Error('Try “cue 7 pixels matrix chevrons glacier level 80 speed 50”.');
    if (fields.has(key)) throw Error('Set pixel ' + key + ' only once per step.');
    fields.add(key);
  }
  validatePixelLook(value);
  return value;
}
// Complete the arrangement from the cue's actual lead track. Write concrete
// settings so later edits never silently change another surface.
export function ensembleTracks(cue: Cue, next: Cue | undefined, available: ReturnType<typeof pixelSurfaces>) {
  const result: PixelLook[] = [];
  const lead = pixelLooks(cue).find(p => available[p.target]) ??
    scoredPixels(cue, available.matrix ? 'matrix' : 'strip', next);
  for (const kind of pixelKinds) {
    if (!available[kind] || pixelOn(cue, kind)) continue;
    const zones = roles.map(g => `${kind}-${g}` as const).filter(t => available[t]);
    const separate = zones.length > 1 || zones.some(t => pixelOn(cue,t));
    const targets = kind === 'strip' && separate ? zones : [kind];
    if (targets.length === 1 && zones.every(t => pixelOn(cue,t))) continue;
    for (const target of targets) {
      if (pixelOn(cue,target)) continue;
      if (target === lead.target || (!available.matrix && !cue.pixels && !result.length)) {
        result.push({...lead, target});
        continue;
      }
      const ambient = target.endsWith('-ambient') || target.endsWith('-floor');
      const still = Math.abs(lead.speed) < 30 || lead.level <= 12;
      const pattern = ambient ? (still ? 'silk' : 'ripple')
        : still ? 'silk' : lead.pattern === 'facets' || lead.pattern === 'blades' ? 'chevrons' : 'facets';
      result.push({
        ...lead, target, pattern, level: Math.round(lead.level * (ambient ? .42 : .72)),
        speed: Math.round(lead.speed * (ambient ? .25 : -.5)),
        detail: Math.max(1, lead.detail - (ambient ? 2 : 1)),
        response: Math.round(lead.response * (ambient ? .45 : .9)),
      });
    }
  }
  return result;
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
    if (spec === 'ensemble') {
      const added = ensembleTracks(cue,show.cues[i+1],available);
      if (!added.length) continue;
      for (const look of added) setPixelTrack(cue,look.target,look);
    } else {
      const explicit = spec.split(/\s+/).find(isPixelTarget);
      if (!explicit && cue.pixelTracks)
        throw Error('Choose a pixel surface, for example “pixels matrix level 60” or “pixels strip-rim clear”.');
      const target = explicit ?? cue.pixels?.target ?? (available.matrix ? 'matrix' : 'strip');
      const old = pixelOn(cue,target);
      const inherited = pixelOn(cue,pixelKind(target));
      const clear = spec === 'clear' || spec === target + ' clear';
      const image = spec === 'link ' + target ? old ?? scoredPixels(cue,target,show.cues[i+1])
        : clear ? undefined : readPixels(spec, { ...(old ?? inherited ?? pixelDefaults), target });
      if (image && !available[image.target]) throw Error('No enabled ' + image.target + ' surface on this rig.');
      if (JSON.stringify(old) === JSON.stringify(image)) continue;
      setPixelTrack(cue,target,image);
    }
    if (first < 0) first = i;
    changed++;
  }
  if (locked === selected.length) throw Error('All targeted cues are locked.');
  return { title: 'Pixel surface', detail: changed + ' changed · ' + words + (locked ? ' · skipped ' + locked + ' locked' : ''),
    cueIndex: first < 0 ? selected[0] : first };
}

/** Append one short link per contiguous passage. Existing wall work
 * stays independent unless the operator specifically edits its controls. */
export function linkPixels(ids: number[], target: PixelTarget | 'ensemble', previous: string) {
  const ranges: number[][] = [];
  for (const i of ids) {
    const last = ranges.at(-1);
    if (last && last[1] === i) last[1]++;
    else ranges.push([i + 1, i + 1]);
  }
  const command = target === 'ensemble' ? target : 'link ' + target;
  const steps = ranges.map(([a,b]) => 'cue ' + a + (a !== b ? '-' + b : '') + ' pixels ' + command);
  return planSteps([previous, ...steps].join('\n')).join('\n');
}

export function pixelSteps(show: Show, ids: number[], changes: (i: number) => PixelLook | undefined,
  previous = '', refineLast = false, surface?: PixelTarget) {
  const steps = previous.trim() ? planSteps(previous) : [];
  // Repeated slider changes on one cue are one editable instruction.
  // Restrict replacement to the last automatically generated pixel step.
  let replace = false;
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
    const target = p?.target ?? surface ?? cue.pixels?.target;
    if (!target) continue;
    if (surface && target !== surface) throw Error('The edit targeted another surface.');
    const current = pixelOn(cue,target);
    if (p && current && Object.keys(p).every(k => p[k as keyof PixelLook] === current[k as keyof PixelLook])) continue;
    replace = refineLast && ids.length === 1 && !!steps.at(-1)?.startsWith('cue ' + (i+1) + ' pixels ' + target + ' ');
    const before = replace && p ? undefined : current;
    const command = p ? [
      p.target, p.pattern !== before?.pattern && p.pattern,
      p.palette !== before?.palette && p.palette,
      ...Object.keys(pixelRanges).map(field => {
        const key = field as keyof typeof pixelRanges;
        return p[key] !== before?.[key] && key + ' ' + p[key];
      }),
    ].filter(Boolean).join(' ') : before ? target + ' clear' : '';
    if (!command) continue;
    changed++;
    const last = groups.at(-1);
    if (last && last.b === i - 1 && last.command === command) last.b = i;
    else groups.push({ a: i, b: i, command });
  }
  if (!changed) throw Error(locked === ids.length ? 'All targeted cues are locked.' : 'No change to the pixel surface.');
  if (replace) steps.pop();
  const line = (g: typeof groups[number]) =>
    'cue ' + (g.a + 1) + (g.b === g.a ? '' : '-' + (g.b + 1)) + ' pixels ' + g.command;
  // Short drafts stay readable. On long passages choose the fewest legal
  // lines, including runs with repeated cues, leaving room for revisions.
  const lines = groups.map(line);
  if (steps.length + lines.length > maxSteps / 2) {
    const cost = new Array<number>(ids.length + 1).fill(0);
    const path: { end: number; step: string }[] = [];
    const rows = groups.flatMap(g => Array.from({length:g.b-g.a+1}, (_,i) =>
      ({n:g.a+i, end:g.b, command:g.command})));
    for (let i = rows.length - 1; i >= 0; i--) {
      const { n: a, end, command } = rows[i];
      const last = i + end - a;
      // A constant range costs one line regardless of length.
      path[i] = { end: last + 1, step: line({a, b: end, command}) };
      cost[i] = cost[last + 1] + 1;
      let joined = '';
      for (let j = i; j < rows.length && rows[j].n === a + j - i; j++) {
        joined += (i === j ? '' : ' | ') + rows[j].command;
        const step = line({a, b: rows[j].n, command: joined});
        if (step.length > maxCommand) break;
        if (cost[j+1] + 1 < cost[i]) {
          path[i] = { end: j + 1, step };
          cost[i] = cost[j+1] + 1;
        }
      }
    }
    lines.length = 0;
    for (let i = 0; i < rows.length; i = path[i].end) lines.push(path[i].step);
  }
  if (steps.length + lines.length > maxSteps) throw Error('Choose a smaller passage to fit the 24-step draft.');
  return { first: groups[0].a, text: planSteps([...steps, ...lines].join('\n')).join('\n'), changed, locked };
}
