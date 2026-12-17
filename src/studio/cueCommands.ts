import { applyDesignCommand, type DesignGuard } from './designCommands';
import {
  blends,
  cueAt,
  effects,
  groups,
  moves,
  patterns,
  resolveMask,
  signals,
  triggerLabel,
  uid,
  validateTrigger,
  type Cue,
  type Layer,
  type Show,
} from './model';
import { inventory } from './equipment';
import { editMotionStep } from './motionPlan';
import { makeLayer } from './presets';
import {
  changeLayer,
  layerFrames,
  parseRevision,
  readFrameClause,
  section,
  validateRevision,
  type Revision,
} from './revision';
import { sceneNames } from './score';
import { harmony, hue, schemes, type Rule } from './harmony';
import { editTiming } from './timingPlan';
import { editMarks } from './markCommands';
import { cueDuration } from './transition';
import { artistLayers, editedColor, keepLayerColor } from './arcColor';
import { artistReason, neutralArc } from './arcLook';
import { changeArc, setLocks } from './arcPlan';
import { arcScope, directArc } from './arcWords';
import { pixelCommand } from './pixelCommands';
import { callIndex, callNumber, reconcileCalls } from './callNumbers';

type Result = { title: string; detail: string; cueIndex?: number; layerIndex?: number; previewTime?: number; freezePreview?: boolean };
type Selection = { value: string; quoted: boolean; rest: string };
const number = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const timing = String.raw`(?:\d+:[0-5]\d(?:\.\d+)?|${number}(?:\s*(?:seconds?|secs?|s|beats?|bars?))?)`;
const decimal = new RegExp('^([+-]?)(' + number + ')(?:\\s*(seconds?|secs?|s|beats?|bars?))?$', 'i');
const clock = /^([+-]?)(\d+):([0-5]\d(?:\.\d+)?)$/;
const lower = (s: string) => s.toLowerCase().trim().replace(/\s+/g, ' ');
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
const copyName = (s: string) => s.slice(0, 251) + ' copy';

function seconds(input: string, bpm: number, signed = false) {
  const m = clock.exec(input),
    d = decimal.exec(input);
  const sign = m?.[1] ?? d?.[1];
  if (sign === undefined || (!signed && sign))
    throw Error('Use seconds, mm:ss.sss, beats or four-beat bars.');
  const unit = d?.[3]?.toLowerCase() ?? '';
  const scale = unit.startsWith('bar') ? 240 / bpm : unit.startsWith('beat') ? 60 / bpm : 1;
  const value = m ? +m[2] * 60 + Number(m[3]) : Number(d![2]) * scale;
  if (!Number.isFinite(value)) throw Error('Enter a finite time.');
  return sign === '-' ? -value : value;
}

function text(raw: string, what: string, limit = 256) {
  const s = raw.trim();
  const value = s.startsWith('"') ? (/^"([^"]*)"$/.exec(s)?.[1] ?? '').trim() : s;
  if (!value || value.length > limit || /[\x00-\x1f]/.test(value))
    throw Error(
      `Enter a ${what} of 1–${limit} characters.${s.startsWith('"') ? ' Check the quotation marks.' : ''}`,
    );
  return value;
}

function selector(input: string, what: string): Selection {
  const m = /^(?:"([^"]+)"|([^"\s]+))\s+(.+)$/.exec(input);
  if (!m) throw Error('Choose a ' + what + ' and an action.');
  return { value: lower(m[1] ?? m[2]), quoted: m[1] !== undefined, rest: m[3].trim() };
}

function indices(s: Selection, total: number, active: number, what: string) {
  if (s.quoted) return;
  if (s.value === 'all') return Array.from({ length: total }, (_, i) => i);
  if (s.value === 'current') {
    if (!Number.isInteger(active) || active < 0 || active >= total)
      throw Error('Choose a current ' + what + '.');
    return [active];
  }
  const range = /^(\d+)(?:-(\d+))?$/.exec(s.value);
  if (!range) {
    if (/^[+.\d-]/.test(s.value)) throw Error('Choose a valid ' + what + ' number.');
    return;
  }
  const first = +range[1],
    last = +(range[2] ?? range[1]);
  if (first < 1 || last < first || last > total)
    throw Error(`Choose ${what} numbers from 1 to ${total} in ascending order.`);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i - 1);
}

function cueIndices(cues: Cue[], s: Selection, active: number) {
  if (!s.quoted && (s.value.startsWith('@') || /^\d+\.\d/.test(s.value))) {
    const range = /^@?(\d+(?:\.\d{1,3})?)(?:-@?(\d+(?:\.\d{1,3})?))?$/.exec(s.value);
    if (!range) throw Error('Use a call number such as @1.5 or @1.5-@3.');
    const start = callIndex(cues,+range[1]);
    const end = range[2] ? callIndex(cues,+range[2]) : start;
    if (end < start) throw Error('Choose a range in stack order.');
    return Array.from({length:end-start+1},(_,i) => start+i);
  }
  const byNumber = indices(s, cues.length, active, 'cue');
  if (byNumber) return byNumber;
  const matching = matchingCues(cues, s);
  if (!matching.length) throw Error('No cue or musical section matches this name.');
  return matching;
}

export const dropPassage = (value: string) => /^(?:first|second|last)-drop$/.test(value);

export function matchingCues(cues: Cue[], s: Pick<Selection, 'value' | 'quoted'>) {
  if (!s.quoted && dropPassage(s.value))
    return arcScope(
      cues,
      cues.map((_, i) => i),
      s.value.replace('-', ' '),
    );
  const aliases = new Set([s.value]);
  if (!s.quoted)
    for (const [id, label] of Object.entries(sceneNames)) {
      if (id === s.value || label.toLowerCase() === s.value) {
        aliases.add(id);
        aliases.add(label.toLowerCase());
      }
    }
  return cues.flatMap((c, i) => (aliases.has(lower(c.name)) || aliases.has(lower(section(c))) ? [i] : []));
}

// The set list uses this same resolution before broadcasting an edit. An
// entirely protected song must not prevent edits to its unlocked neighbors.
export function cueEdit(cues: Cue[], input: string, active: number) {
  const selection = selector(input.replace(/^cues?\s+/i, ''), 'cue');
  const selected = cueIndices(cues, selection, active);
  const action = selection.rest;
  const arc = /^arc\s+(.+)$/i.exec(action)?.[1];
  const locking = arc !== undefined && /^(?:lock|unlock)$/i.test(arc);
  const locked = arc && !locking ? selected.filter((i) => cues[i].arc?.locked).length : 0;
  return { selected, action, arc, locking, locked };
}

function layerIndices(c: Cue, s: Selection, active: number) {
  const byNumber = indices(s, c.layers.length, active, 'layer');
  if (byNumber) return byNumber;
  if (!s.quoted && s.value === 'lead') {
    return [
      Math.max(
        0,
        c.layers.findIndex((l) => /^(?:Lead|Gather)(?: ·|$)|^Hold the line$/i.test(l.name)),
      ),
    ];
  }
  if (!s.quoted && Object.hasOwn(groups, s.value))
    return c.layers.flatMap((l, i) => (!l.mask && l.target === s.value ? [i] : []));
  if (!s.quoted)
    throw Error('Select a layer number, current, all, lead, a group or a name in double quotes.');
  return c.layers.flatMap((l, i) => (lower(l.name) === s.value ? [i] : []));
}

// Shared palettes must select the same cue and layer indices as ordinary edits.
export function selectedLayers(cues: Cue[], cue: string, layer: string, active: number, current: number) {
  const key = (text: string): Selection => ({
    value: lower(text.replace(/^"|"$/g, '')),
    quoted: text.startsWith('"'),
    rest: '',
  });
  const scope = key(layer);
  return cueIndices(cues, key(cue), active).flatMap((i) =>
    layerIndices(cues[i], scope, current).map((index) => ({
      cue: cues[i],
      index,
      layer: cues[i].layers[index],
    })),
  );
}

function target(name: string): Layer['target'] {
  const key = lower(name);
  if (key !== 'all' && !Object.hasOwn(groups, key))
    throw Error('Use all, truss, wings, center, floor, rim or ambient.');
  return key as Layer['target'];
}

function copyCue(source: Cue, time: number, name: string) {
  const c = structuredClone(source);
  delete c.callNumber;
  c.time = time;
  c.name = name;
  c.id = uid();
  for (const l of c.layers) l.id = uid();
  return c;
}

/** A fresh boundary starts with the look fully present. Duplicating a cue
 * explicitly keeps the independent part clocks. */
function cut(c: Cue) {
  c.fade = 0;
  c.notes = '';
  delete c.marks;
  delete c.tracking; // Split cues inherit. A duplicate move would interrupt upstream edits.
  if (c.transition?.parts) {
    delete c.transition.parts;
    if (!Object.keys(c.transition).length) delete c.transition;
  }
}

function checkTimes(cues: Cue[], duration: number) {
  if (!cues.length || cues.length > 512) throw Error('Keep between one and 512 cues.');
  if (cues[0].time !== 0) throw Error('The first cue must start at zero.');
  for (let i = 0; i < cues.length; i++) {
    const t = cues[i].time;
    if (!Number.isFinite(t) || t < 0 || t >= duration) throw Error('Cue times must fall within the show.');
    if (i && t - cues[i - 1].time < 1e-8)
      throw Error('Use distinct start times without crossing another cue.');
  }
}

function insert(show: Show, time: number, source?: Cue, name?: string): Result {
  const origin = source ?? show.cues[cueAt(show.cues, time)];
  const c = copyCue(origin, time, name || copyName(origin.name));
  if (!source) cut(c);
  const cues = show.cues.slice();
  const i = cueAt(cues, time) + 1;
  cues.splice(i, 0, c);
  checkTimes(cues, show.duration);
  show.cues = reconcileCalls(show.cues,cues);
  return {
    title: source ? 'Duplicate cue' : 'Insert cue',
    detail: `Cue ${callNumber(show.cues[i], i)} · ${c.name} at ${time.toFixed(3)} s`,
    cueIndex: i,
    layerIndex: 0,
  };
}

function subdivide(show: Show, interval: number): Result {
  if (!(interval > 0) || Math.ceil(show.duration / interval - 1e-10) > 512)
    throw Error('Use a positive interval that fits in 512 cues.');
  const cues = show.cues.slice();
  let first: Cue | undefined;
  // Count from the downbeat to avoid rounding drift. Preserve all recorded
  // entrances and split from the source score, not from earlier copies.
  for (let i = 1; i * interval < show.duration - 1e-8; i++) {
    const time = i * interval;
    if (show.cues.some((c) => Math.abs(c.time - time) < 1e-8)) continue;
    if (cues.length >= 512) throw Error('The grid plus existing cues exceeds 512 cues.');
    const original = show.cues[cueAt(show.cues, time)];
    const c = copyCue(original, time, 'Cue ' + (cues.length + 1));
    cut(c);
    cues.push(c);
    first ??= c;
  }
  if (!first) throw Error('No new cue boundaries fit this interval.');
  cues.sort((a, b) => a.time - b.time);
  checkTimes(cues, show.duration);
  const n = cues.length - show.cues.length;
  const firstIndex = cues.indexOf(first);
  show.cues = reconcileCalls(show.cues,cues);
  return {
    title: 'Insert cue boundaries',
    detail: `${count(n, 'new cue')} · ${interval.toFixed(3)} s grid`,
    cueIndex: firstIndex,
    layerIndex: 0,
  };
}

// Studio's prose parser deliberately ignores filler words. In a command list,
// require every comma-delimited instruction to be meaningful before applying
// any of it. An unrecognised suffix must not turn into a partial edit.
const catalogs = { effect: effects, movement: moves, signal: signals, gobo: patterns, blend: blends };
const lookup = (table: Record<string, string>, key: string) =>
  Object.entries(table).find(
    ([id, label]) => lower(id) === key || lower(label.replace('House · ', '')) === key,
  )?.[0];
const numericControl = new RegExp(
  `^(?:(?:level|intensity|brightness|amount|reactivity|travel|phase|spread|speed|lens focus|focus distance|iris|iris diameter|frost|diffusion) (?:to |at |of )?${number}(?:%| percent)?|(?:zoom|lens|beam angle) (?:to |at |of )?${number}(?:°| degrees?)?|(?:fade|crossfade) (?:to |at |of )?${number}(?:s| seconds?)?)$`,
);
const relative = new RegExp(
  `^(?:(${number})%? )?(faster|slower|dimmer|darker|brighter)(?: by (${number})%?)?$`,
);
const shortcut =
  /^(?:(?:double|half) speed|half brightness|wide beams|narrow beams|stationary|hold still|freeze|stop moving|no motion|pulsing|chase|spectrum ribbon|audio off)$/;

export function creative(instruction: string, layer: Layer): (selected: Layer) => Revision {
  const parts = lower(instruction).split(/\s*,\s*(?:and\s+)?|\s+and\s+/);
  const changes: Revision = {};
  const palette: string[] = [];
  let scheme: Rule | undefined;
  function merge(item: Revision) {
    for (const key of Object.keys(item))
      if (Object.hasOwn(changes, key)) throw Error('Specify ' + key + ' only once per line.');
    Object.assign(changes, item);
  }
  for (const part of parts) {
    if (!part) throw Error('Complete each layer adjustment.');
    if (readFrameClause(part, changes)) continue;
    const literal = /^(movement|effect|signal|gobo|blend) (.+)$/.exec(part);
    if (literal) {
      const key = literal[1] as keyof typeof catalogs;
      const value = lookup(catalogs[key], literal[2]);
      if (!value) throw Error('Unknown ' + key + '.');
      merge({ [key]: value });
      continue;
    }
    const scale = relative.exec(part);
    if (scale) {
      if (scale[1] && scale[3]) throw Error('Give one relative percentage.');
      const multiplier =
        1 + (Number(scale[1] ?? scale[3] ?? 25) * (/^(faster|brighter)$/.test(scale[2]) ? 1 : -1)) / 100;
      merge(/^(faster|slower)$/.test(scale[2]) ? { speedFactor: multiplier } : { levelFactor: multiplier });
      continue;
    }
    if (
      numericControl.test(part) ||
      shortcut.test(part) ||
      part === 'hi hat' ||
      /^(?:\d+(?:\.\d+)?)(?: ?(?:seconds?|s) fade|°| degrees?)$/.test(part) ||
      Object.values(catalogs).some((c) => lookup(c, part))
    ) {
      merge(parseRevision(part, layer));
      continue;
    }
    // Palette words use exactly the same color vocabulary as the editor.
    const rule = lookup(schemes, part);
    if (rule) {
      if (scheme) throw Error('Choose one palette harmony.');
      scheme = rule as Rule;
      continue;
    }
    for (const word of part.split(' ')) {
      if (!/^(?:[a-z]+|#[0-9a-f]{6})$/.test(word))
        throw Error('Unrecognized layer adjustment. Separate changes with commas.');
      const patch = parseRevision(word, layer);
      if (!patch.colors || new Set(patch.colors).size !== 1)
        throw Error('Separate palettes, movement and other changes with commas.');
      palette.push(word);
    }
  }
  if (palette.length > 3 || (scheme && palette.length > 1))
    throw Error('Use up to three colors, or one base color and a harmony.');
  if (palette.length || scheme) merge(parseRevision([...palette, scheme ?? ''].join(' '), layer));
  const edit = validateRevision(changes);
  // Parse long directions just once for large shows. A harmony without a
  // specified base color still follows each selected layer's original hue.
  return (selected) =>
    scheme && !palette.length ? { ...edit, colors: harmony(hue(selected.colors[0]), scheme) } : edit;
}

function layers(show: Show, selected: number[], s: Selection, active: number): Result {
  const cues = show.cues.slice();
  const command = s.rest;
  const rename = /^rename\s+(.+)$/i.exec(command);
  const route = /^target\s+(.+)$/i.exec(command);
  const fixture = /^fixtures?\s+(.+)$/i.exec(command);
  const mask = fixture ? resolveMask(fixture[1], show.fixtures) : undefined;
  const verb = lower(command);
  const motion = /^(?:path|phrase)\b/.test(verb) ? inventory(show.fixtures) : undefined;
  const notes = new Set<string>();
  let previewTime: number | undefined;
  const structural = ['duplicate', 'remove', 'up', 'down', 'mute', 'unmute'];
  if (
    !rename &&
    !route &&
    !fixture &&
    !structural.includes(verb) &&
    /^(?:rename|target|fixtures?|duplicate|remove|up|down|mute|unmute|delete|add|copy|move|layer)\b/i.test(
      command,
    )
  )
    throw Error('Check the layer action and its arguments.');
  let total = 0,
    changed = 0,
    pinned = 0,
    cleared = 0;
  let cueIndex: number | undefined, layerIndex: number | undefined;
  let title = 'Adjust layers';
  let revision: ReturnType<typeof creative> | undefined;
  const resolveFrame = layerFrames(show.fixtures);
  for (const i of selected) {
    const old = cues[i],
      indexes = layerIndices(old, s, active);
    if (motion && !indexes.length) throw Error('No matching motion layer in cue ' + (i+1) + '.');
    if (!indexes.length) continue;
    changed++;
    total += indexes.length;
    const updated = { ...old, layers: old.layers.slice() };
    let first = indexes[0];
    const list = updated.layers;
    if (verb === 'duplicate') {
      title = 'Duplicate layers';
      if (list.length + indexes.length > 24) throw Error('A cue can contain up to 24 layers.');
      for (const j of [...indexes].reverse()) {
        const copy = structuredClone(list[j]);
        copy.id = uid();
        copy.name = copyName(copy.name);
        list.splice(j + 1, 0, copy);
      }
      first++;
    } else if (verb === 'remove') {
      title = 'Remove layers';
      if (list.length === indexes.length) throw Error('Keep at least one layer per cue.');
      for (const j of [...indexes].reverse()) list.splice(j, 1);
      first = Math.min(first, list.length - 1);
    } else if (verb === 'up' || verb === 'down') {
      title = 'Move layers ' + verb;
      const delta = verb === 'up' ? -1 : 1;
      const ordered = delta === 1 ? [...indexes].reverse() : indexes;
      for (const j of ordered) {
        if (!list[j + delta]) throw Error('A selected layer is already at this edge of the stack.');
        [list[j], list[j + delta]] = [list[j + delta], list[j]];
      }
      first += delta;
    } else
      for (const j of indexes) {
        const l = list[j];
        if (motion) {
          const result = editMotionStep({ ...show, cues }, i, j, verb, motion);
          title = verb.startsWith('path') ? 'Direct focus path' : 'Edit motion phrase';
          list[j] = result.layer;
          previewTime ??= result.previewTime;
          if (result.note) notes.add(result.note);
        } else if (rename) {
          title = 'Rename layers';
          list[j] = { ...l, name: text(rename[1], 'layer name') };
        } else if (route) {
          title = 'Change layer target';
          const role = target(route[1]);
          if (l.mask) cleared++;
          list[j] = { ...l, target: role };
          delete list[j].mask;
        } else if (mask) {
          title = 'Select fixtures';
          list[j] = { ...l, mask: [...mask] };
        } else if (verb === 'mute' || verb === 'unmute') {
          title = verb === 'mute' ? 'Mute layers' : 'Unmute layers';
          list[j] = { ...l, enabled: verb === 'unmute' };
        } else if (/^keep colou?r$/.test(verb) || verb === 'follow arc') {
          const keep = verb !== 'follow arc';
          title = keep ? 'Keep layer color' : 'Follow Song arc';
          list[j] = { ...l };
          keepLayerColor(updated, list[j], keep);
        } else {
          revision ??= creative(command, l);
          const edit = revision(l);
          list[j] = changeLayer(l, edit, resolveFrame);
          if (edit.colors || edit.effect === 'rainbow') {
            editedColor(updated, list[j]);
            if (!l.keepColor && list[j].keepColor) pinned++;
          }
          if (edit.fade !== undefined) updated.fade = edit.fade;
        }
      }
    cues[i] = updated;
    cueIndex ??= i;
    layerIndex ??= first;
  }
  if (!changed) throw Error('No layers match that selection.');
  show.cues = cues;
  const warning = cleared ? ` · Replaces ${count(cleared, 'fixture mask')} with ${route![1]}` : '';
  return {
    title,
    detail:
      `${count(total, 'layer')} in ${count(changed, 'cue')} · ${command}${warning}` +
      (pinned ? ' · Keep layer color on ' + count(pinned, 'layer') : '') +
      (notes.size ? ' · ' + [...notes].join(' · ') : ''),
    ...(previewTime === undefined ? {} : { previewTime, freezePreview: true }),
    cueIndex,
    layerIndex,
  };
}

const focusPattern = new RegExp(
  `^focus\\s+(?:fixtures?\\s+)?(.+?)\\s+(?:pan\\s+)?([+-]?${number})\\s+(?:tilt\\s+)?([+-]?${number})$`,
  'i',
);
const insertion = new RegExp(`^(?:insert|add)\\s+cue\\s+at\\s+(${timing})(?:\\s+(.+))?$`, 'i');

const timedTrigger = new RegExp('^trigger (time|follow|beats) (' + number + ')$');
const hitTrigger = new RegExp('^trigger hit (kick|snare|hat|bass) (' + number + ')%$');

// These commands only store the incoming cue's rule. GO here means manual
// entry, never a request to advance an active stack.
export function parseCueTrigger(action: string): Cue['trigger'] {
  const input = lower(action);
  if (input === 'trigger go') return undefined;
  const timed = timedTrigger.exec(input);
  const hit = hitTrigger.exec(input);
  let rule: NonNullable<Cue['trigger']>;
  if (timed) rule = { kind: timed[1] as 'time' | 'follow' | 'beats', value: Number(timed[2]) };
  else if (hit)
    rule = {
      kind: 'hit',
      signal: hit[1] as 'kick' | 'snare' | 'hat' | 'bass',
      value: Number(hit[2]),
    };
  else
    throw Error(
      'Try trigger go, trigger time 3.5, trigger follow 0, trigger beats 8 or trigger hit kick 65%.',
    );
  validateTrigger(rule);
  return rule;
}

/** Audition the incoming move while it is visible, even if a later cue cuts it short. */
export function timingPreview(show: Show, index: number, partNumber?: number) {
  const cue = show.cues[index];
  const duration = cueDuration(cue);
  if (!index || !duration) return;
  const available = (show.cues[index + 1]?.time ?? show.duration) - cue.time;
  const part = cue.transition?.parts?.find((p) => p.number === partNumber);
  if (part && part.delay < available) {
    const end = Math.min(available, part.delay + part.duration);
    // A held or zero-length part has no intermediate values. Show the
    // destination just past the snap without landing on the next cue.
    if (end < available && (!part.duration || part.ease === 'hold'))
      return cue.time + end + Math.min(0.01, (available - end) / 2);
    return cue.time + (part.delay + end) / 2;
  }
  return cue.time + Math.min(duration, available) / 2;
}

export function applyCueCommand(show: Show, line: string, active: number, layer: number, guards?: DesignGuard[]): Result | undefined {
  const input = line.trim();
  if (!/^(?:(?:insert|add)\s+)?cues?\b/i.test(input)) return;
  if (/[\x00-\x1f]/.test(input)) throw Error('Use one cue command per line.');
  const insertAt = insertion.exec(input);
  if (insertAt) {
    const name = insertAt[2] ? text(insertAt[2], 'cue name') : 'Cue ' + (show.cues.length + 1);
    return insert(show, seconds(insertAt[1], show.bpm), undefined, name);
  }
  const every = /^(?:insert|add)\s+cues\s+every\s+(.+)$/i.exec(input);
  if (every) return subdivide(show, seconds(every[1], show.bpm));
  if (!/^cues?\s+/i.test(input)) throw Error('Try insert cue at 0:30 Lights up.');
  const { selected, action, arc, locking, locked } = cueEdit(show.cues, input, active);
  const design = /^design\s+(.+)$/i.exec(action);
  if (design) return applyDesignCommand(show, selected, design[1], guards);
  const pixels = /^pixels\s+(.+)$/i.exec(action);
  if (pixels) return pixelCommand(show, selected, pixels[1]);
  if (arc) {
    const artist = /^artist\s+/i.test(arc);
    const value = lower(arc).replace(/^artist\s+/, '');
    if (artist && /^(lock|unlock|reset)$/.test(value)) throw Error('Specify an artist palette, shape or percentage.');
    if (/\.\s+[a-z]/.test(value)) throw Error('Use one arc direction per command.');
    let next: Show;
    if (value.includes('|')) {
      const looks = value.split('|').map(v => v.trim());
      if (!/^cues?\s+\d+-\d+\s+arc\b/i.test(input) ||
          looks.length !== selected.length || looks.some(v => !v))
        throw Error('Give one look per cue in a numbered range, separated by |.');
      next = show;
      for (const [n, i] of selected.entries()) {
        if (!show.cues[i].arc?.locked) next = directArc(next, [i], 'selected ' + looks[n]);
      }
      if (locked === selected.length) throw Error('All matching cues are locked.');
    } else {
      next = locking
        ? setLocks(show, selected, value === 'lock')
        : value === 'reset'
          ? changeArc(show, selected, () => undefined)
          : directArc(show, selected, 'selected ' + value);
    }
    const changed = selected.filter((i) => next.cues[i] !== show.cues[i]);
    if (artist) for (const i of changed) {
      const cue = next.cues[i];
      cue.arc = { ...(cue.arc ?? neutralArc()), reason: artistReason };
      cue.layers = artistLayers(show.cues[i], cue.arc);
    }
    show.cues = next.cues;
    return {
      title: artist ? 'Apply artist direction' : 'Edit Song arc',
      detail:
        count(changed.length, 'cue') +
        ' · ' +
        value +
        (locked ? ' · skipped ' + count(locked, 'locked cue') : ''),
      cueIndex: changed[0] ?? selected[0],
    };
  }
  const layerAction = /^layers?\s+(.+)$/i.exec(action);
  if (layerAction) return layers(show, selected, selector(layerAction[1], 'layer'), layer);
  const i = selected[0];
  const copy = /^(?:duplicate|copy)\s+(?:(?:to|at)\s+)?(.+)$/i.exec(action);
  if (copy) {
    if (selected.length !== 1) throw Error('Choose one cue to duplicate.');
    return insert(show, seconds(copy[1], show.bpm), show.cues[i]);
  }
  const n = count(selected.length, 'cue');
  const mark = /^mark\s+(.+)$/i.exec(action);
  if (mark) {
    const edited = editMarks(show, selected, mark[1]);
    const changed = selected.filter((k) => edited.cues[k] !== show.cues[k]);
    show.cues = edited.cues;
    return {
      title: 'Move in black',
      detail: count(changed.length, 'cue') + ' · ' + mark[1],
      cueIndex: changed[0] ?? i,
    };
  }
  const transition = /^timing\s+(.+)$/i.exec(action);
  if (transition) {
    const command = transition[1].trim();
    const part = /^part\s+(\d+)\s+/i.exec(command);
    const edited = editTiming(show, selected, command);
    show.cues = edited.cues;
    const cuts = selected.filter((k) => !cueDuration(show.cues[k])).length;
    const interrupted = selected.filter(
      (k) =>
        k > 0 &&
        cueDuration(show.cues[k]) > (show.cues[k + 1]?.time ?? show.duration) - show.cues[k].time + 1e-6,
    ).length;
    return {
      title: 'Set cue timing',
      detail:
        `${n} · ${command}` +
        (cuts ? ' · ' + count(cuts, 'cut') : '') +
        (interrupted ? ' · ' + interrupted + ' interrupted on timeline' : ''),
      cueIndex: i,
      previewTime: timingPreview(show, i, part ? Number(part[1]) : undefined),
    };
  }
  if (/^trigger\b/i.test(action)) {
    const trigger = parseCueTrigger(action);
    const cues = show.cues.slice();
    for (const k of selected) {
      const next = { ...cues[k] };
      if (trigger) next.trigger = { ...trigger };
      else delete next.trigger;
      cues[k] = next;
    }
    show.cues = cues;
    const first = i === 0 && trigger ? ' · Cue 1 still requires manual GO.' : '';
    return { title: 'Set cue stack trigger', detail: n + ' · ' + triggerLabel(trigger) + first, cueIndex: i };
  }
  if (/^remove$/i.test(action)) {
    if (i === 0) throw Error('The first cue anchors the show at zero.');
    const deleted = new Set(selected);
    show.cues = reconcileCalls(show.cues,show.cues.filter((_, k) => !deleted.has(k)));
    return {
      title: 'Remove cues',
      detail: `${n} · ${show.cues.length} remain`,
      cueIndex: Math.min(i, show.cues.length - 1),
      layerIndex: 0,
    };
  }

  // Stage replacements first. A bad time at the end of a range or an
  // overflowing layer stack cannot leave earlier cues half edited.
  const cues = show.cues.slice();
  const words = /^(rename|note)\s+(.+)$/i.exec(action);
  const add = /^add\s+layer\s+(\S+)(?:\s+(.+))?$/i.exec(action);
  const focus = focusPattern.exec(action);
  const clear = /^clear\s+focus(?:\s+(?:fixtures?\s+)?(.+))?$/i.exec(action);
  const when = /^(move|shift|fade|hold)\s+(.+)$/i.exec(action);
  let title: string;
  let layerIndex: number | undefined;
  if (words) {
    const note = lower(words[1]) === 'note';
    const value = text(words[2], note ? 'cue note' : 'cue name', note ? 4000 : 256);
    title = note ? 'Set cue notes' : 'Rename cues';
    for (const k of selected) cues[k] = { ...cues[k], [note ? 'notes' : 'name']: value };
  } else if (add) {
    const role = target(add[1]);
    const name = add[2] ? text(add[2], 'layer name') : 'Color wash';
    title = 'Add layer';
    for (const k of selected) {
      const c = cues[k];
      if (c.layers.length >= 24) throw Error('A cue can contain up to 24 layers.');
      const l = makeLayer({ name, target: role });
      cues[k] = { ...c, layers: [l, ...c.layers] };
    }
    layerIndex = 0;
  } else if (when) {
    const op = lower(when[1]);
    const raw = when[2].replace(
      op === 'move' ? /^to\s+/i : op === 'shift' ? /^by\s+/i : op === 'hold' ? /^for\s+/i : /^to\s+/i,
      '',
    );
    const value = seconds(raw, show.bpm, op === 'shift');
    title = (
      { move: 'Move cue', shift: 'Shift cues', fade: 'Set cue fades', hold: 'Set cue duration' } as const
    )[op as 'move' | 'shift' | 'fade' | 'hold'];
    if (op === 'fade') {
      if (value > 120) throw Error('Use a fade of 0 to 120 seconds.');
      for (const k of selected) cues[k] = { ...cues[k], fade: value };
    } else if (op === 'hold') {
      if (selected.length !== 1 || !cues[i + 1])
        throw Error('Choose one cue before the final cue to set its duration.');
      cues[i + 1] = { ...cues[i + 1], time: cues[i].time + value };
    } else {
      if (op === 'move' && selected.length !== 1) throw Error('Move one cue or shift a range.');
      for (const k of selected) cues[k] = { ...cues[k], time: op === 'shift' ? cues[k].time + value : value };
    }
    checkTimes(cues, show.duration);
  } else if (focus || clear) {
    title = focus ? 'Record cue focus' : 'Clear cue focus';
    const scope = lower((focus ?? clear)![1] ?? '');
    if (focus && /\bpan\b/i.test(action) !== /\btilt\b/i.test(action))
      throw Error('Use both pan and tilt labels for a focus.');
    const ids = !scope
      ? []
      : scope === 'all' || Object.hasOwn(groups, scope)
        ? show.fixtures.filter((f) => scope === 'all' || f.group === scope).map((f) => f.id)
        : resolveMask(scope, show.fixtures);
    if (scope && !ids.length) throw Error('No fixtures match this focus selection.');
    const pan = Number(focus?.[2]),
      tilt = Number(focus?.[3]);
    if (focus && (Math.abs(pan) > 180 || Math.abs(tilt) > 90))
      throw Error('Use pan within ±180° and tilt within ±90°.');
    for (const k of selected) {
      const updated = clear && !scope ? {} : { ...cues[k].focus };
      for (const id of ids) {
        if (clear) delete updated[id];
        // Imported fixture IDs can be arbitrary strings, even "__proto__".
        else
          Object.defineProperty(updated, id, {
            value: { pan, tilt },
            enumerable: true,
            writable: true,
            configurable: true,
          });
      }
      cues[k] = { ...cues[k], focus: updated };
    }
  } else
    throw Error(
      'Unknown cue action. Try rename, note, trigger, timing, mark, fade, hold, move, shift, duplicate, remove, focus, add layer or layer.',
    );
  show.cues = cues;
  return { title, detail: `${n} · ${action}`, cueIndex: i, layerIndex };
}
