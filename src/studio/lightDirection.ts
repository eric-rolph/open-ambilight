import { type Show } from './model';
import { percent, type Dimension } from './arcDesign';
import { arcPalettes, arcShapes, clearArcExplanation } from './arcLook';
import { arcOf, changeArc, sectionOf } from './arcPlan';
import { arcScope, directArc } from './arcWords';
import { maxCommand, maxSteps, planSteps } from './planSteps';

export type LightScope = { label: string; ids: number[] };
export type LightEdit = { scope: LightScope; words: string };
export const lightFields = { palette: 'Color', shape: 'Shape', level: 'Light', motion: 'Motion', width: 'Width' };
export type LightField = keyof typeof lightFields;

function passage(show: Show, i: number) {
  const part = sectionOf(show.cues[i]);
  if (part === 'other') return;
  let a = i, b = i;
  while (a > 0 && sectionOf(show.cues[a - 1]) === part) --a;
  while (b + 1 < show.cues.length && sectionOf(show.cues[b + 1]) === part) ++b;
  return { label: 'This ' + part, ids: Array.from({ length: b - a + 1 }, (_, j) => a + j) };
}

export function lightScopes(show: Show, index: number) {
  const ids = show.cues.map((_, i) => i);
  const choices: LightScope[] = [{ label: 'Cue ' + (index + 1) + ' · ' + show.cues[index].name, ids: [index] }];
  const here = passage(show, index);
  if (here && here.ids.length > 1) choices.push(here);
  for (const [label, section] of [
    ['First drop', 'first drop'], ['Last drop', 'last drop'], ['Drops & finales', 'drop'],
    ['Builds', 'build'], ['Breakdowns', 'breakdown'], ['Finale', 'finale'],
  ]) {
    const target = arcScope(show.cues, ids, section);
    if (target.length) choices.push({ label, ids: target });
  }
  choices.push({ label: 'Whole song', ids });
  return choices;
}

// A leading address can retarget a turn. An unaddressed follow-up always
// inherits its visible scope, never the entire show or a moving playhead.
export function readDirection(show: Show, index: number, scope: LightScope, prompt: string): LightEdit {
  if (prompt.length > 1600) throw Error('Keep your direction under 1,600 characters.');
  const text = prompt.trim().replace(/[–—]/g, '-').replace(/^(?:please\s+)?(?:(?:make|give|set|keep|change|turn|use)\s+)?/i, '');
  const address = /^(?:the\s+)?(this (?:cue|drop|build|breakdown|finale)|(?:whole|entire) (?:show|song)|all cues|cues? \d+(?:(?:-| (?:through|to) )\d+)?|(?:(?:first|second|last|final|all) )?(?:opening|intro|groove|drop|build|peak|break|breakdown|suspense|finale|outro)s?)\b/i.exec(text);
  if (!address) return { scope, words: text.replace(/^(?:it|that|those|them)\s+/i, '') };
  const name = address[1].toLowerCase();
  const all = show.cues.map((_, i) => i);
  let ids: number[];
  if (name === 'this cue') ids = [index];
  else if (name.startsWith('this ')) {
    const here = passage(show, index);
    if (here?.label.toLowerCase() !== name) throw Error('Choose a cue in that section or name a different section.');
    ids = here.ids;
  } else ids = arcScope(show.cues, all, /^(?:whole|entire) /.test(name) ? 'all' : name);
  if (!ids.length) throw Error('No matching cues. Choose a cue or section in this show.');
  return {
    scope: { label: name[0].toUpperCase() + name.slice(1), ids },
    words: text.slice(address[0].length).replace(/^[\s,:]+/, ''),
  };
}

const relative: Record<string, [Dimension, number]> = {
  brighter: ['level', 1], dimmer: ['level', -1], darker: ['level', -1],
  wider: ['width', 1], narrower: ['width', -1], tighter: ['width', -1],
  calmer: ['motion', -1], 'less motion': ['motion', -1], 'more motion': ['motion', 1],
};

export function directLighting(show: Show, { scope, words }: LightEdit) {
  const ids = scope.ids;
  const delta = new Map<Dimension, number>();
  function adjust(key: Dimension, amount: number) {
    if (Math.abs(amount) > 100 || !amount) throw Error('Choose an adjustment from 1 to 100 points.');
    if (delta.has(key)) throw Error('Adjust ' + key + ' once per direction.');
    delta.set(key, amount);
  }
  const rest = words.toLowerCase().trim().replace(/[.!?]$/, '')
    .replace(/\s+/g, ' ')
    .replace(/\b(brightness|intensity|light)\b/g, 'level')
    .replace(/\bmovement\b/g, 'motion')
    .replace(/(^|[\s,])([+-]\d+)%?\s+(level|motion|width)\b/g, (_, prefix, n, key) => {
      adjust(key, Number(n));
      return prefix;
    })
    .replace(/\b(?:a little |a bit )?(\d+%? )?(brighter|dimmer|darker|wider|narrower|tighter|calmer|less motion|more motion)\b/g,
      (_, amount: string | undefined, name: string) => {
        const [key, sign] = relative[name];
        adjust(key, (amount ? parseInt(amount) : 15) * sign);
        return ' ';
      })
    .replace(/\b(glacier|ice) blue\b/g, 'glacier')
    .replace(/\b(cool|cooler|icy)\b/g, 'glacier')
    .replace(/\b(warm|warmer)\b/g, 'gold')
    .replace(/\b(still|static)\b/g, 'motion 0')
    .replace(/\b(and|with|instead|to)\b|,/g, ' ').trim();
  if (!rest && !delta.size) throw Error('Try “Glacier at 85% light” or “Less motion”.');
  if (/[\r\n]|\.\s/.test(words.trim().replace(/\.$/, ''))) throw Error('Preview one direction at a time.');
  for (const key of delta.keys()) {
    if (new RegExp('\\b' + key + '\\b').test(rest) || (key === 'level' && /^\d+%?$/.test(rest)))
      throw Error('Choose a value or a relative adjustment for ' + key + '.');
  }
  // Prefix with selected so that the arc parser cannot choose a second target.
  const draft = rest ? directArc(show, ids, 'selected ' + rest) : show;
  return delta.size ? changeArc(draft, ids, a => {
    for (const [key, offset] of delta) {
      const next = percent(a[key] + offset);
      if (next !== a[key]) clearArcExplanation(a);
      a[key] = next;
    }
    return a;
  }) : draft;
}

// Compile the editable values only. Model explanations never become executable
// text. Adjacent equal edits share a step, preserving the 24-step plan limit.
export function lightSteps(before: Show, after: Show, scope: LightScope, previous = '',
  fields = Object.keys(lightFields) as LightField[], origin?: 'artist', reservedSteps=0) {
  const groups: { start: number; end: number; command: string }[] = [];
  const diffs = new Map<LightField, string[]>();
  let changed = 0, locked = 0;
  for (const i of scope.ids) {
    const a = arcOf(before.cues[i]), b = arcOf(after.cues[i]);
    if (a.locked) { locked++; continue; }
    const command = fields.filter(k => a[k] !== b[k]).map(k => {
      const diff = k === 'palette' ? arcPalettes[a.palette] + ' → ' + arcPalettes[b.palette]
        : k === 'shape' ? arcShapes[a.shape] + ' → ' + arcShapes[b.shape]
        : lightFields[k] + ' ' + a[k] + ' → ' + b[k] + '%';
      if (!diffs.has(k)) diffs.set(k, []);
      diffs.get(k)!.push(diff);
      return k === 'palette' || k === 'shape' ? b[k] : k + ' ' + b[k];
    }).join(' ');
    if (!command) continue;
    changed++;
    const last = groups.at(-1);
    if (last && last.end === i - 1 && last.command === command) last.end = i;
    else groups.push({ start: i, end: i, command });
  }
  if (!changed) throw Error(locked === scope.ids.length
    ? 'All targeted cues are locked. Choose an unlocked section.'
    : 'Those cues already have this look. Try another value.');
  const line = ({ start, end, command }: typeof groups[number]) =>
    'cue ' + (start + 1) + (start !== end ? '-' + (end + 1) : '') + (origin === 'artist' ? ' arc artist ' : ' arc ') + command;
  const prior = previous.trim() ? planSteps(previous) : [];
  // Pack adjacent singletons only when necessary. Never bridge a gap,
  // include a locked cue or rewrite an existing step.
  if (prior.length + groups.length + reservedSteps > maxSteps) {
    for (let i = 0; i < groups.length - 1; i++) {
      const current = groups[i];
      if (current.start !== current.end) continue;
      while (i + 1 < groups.length) {
        const next = groups[i + 1];
        if (next.start !== next.end || next.start !== current.end + 1) break;
        const joined = { ...current, end: next.end, command: current.command + ' | ' + next.command };
        if (line(joined).length > maxCommand) break;
        Object.assign(current, joined);
        groups.splice(i + 1, 1);
      }
    }
  }
  if (prior.length + groups.length + reservedSteps > maxSteps)
    throw Error('This would exceed 24 steps. Choose a smaller range or use Song arc for a full score.');
  const text = [...prior, ...groups.map(line)].join('\n');
  // State what actually passed the operator's filters. Model prose can
  // describe excluded settings, or only the first batch of a longer song.
  const summary = [...diffs].map(([k, values]) => changed === 1 ? values[0]
    : lightFields[k] + ' ' + values.length).join(' · ');
  return { text: planSteps(text).join('\n'), changed, locked, first: groups[0].start, summary };
}
