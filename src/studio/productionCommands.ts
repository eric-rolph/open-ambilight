import { applyCueCommand } from './cueCommands';
import { generatePage, makeExecutor, type DeskStyle } from './executorDesign';
import type { Executor, TakeEvent } from './executors';
import { designSongPage } from './songPlaybacks';
import { resolveMask, uid, type Show } from './model';
import { hang, moveHung, moveMember } from './hanging';
import { inks } from './revision';
import { createPiece, fitPiece, origin, pieceNames, triangles, validateSet, type SetPiece } from './scenic';

export type ProductionStep = {
  title: string;
  detail: string;
  executor?: number;
  executorStep?: number;
  scene?: boolean;
  destructive?: boolean;
};

function ordinal(value: string, max: number, what: string) {
  if (!/^[1-9]\d*$/.test(value) || +value > max)
    throw Error(max ? `Choose a ${what} from 1 to ${max}.` : `Add a ${what} first.`);
  return +value;
}
function value(raw: string, min: number, max: number) {
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw) || +raw < min || +raw > max)
    throw Error(`Enter a value between ${min} and ${max}.`);
  return +raw;
}
function triple(args: string, min: number, max: number) {
  const xyz = args.split(/\s+/);
  if (xyz.length !== 3) throw Error('Enter three values separated by spaces.');
  return xyz.map((n) => value(n, min, max));
}
function label(raw: string) {
  if (!raw.trim() || raw.length > 128) throw Error('Use a name of 1–128 characters.');
  return raw;
}

function hangCommand(show: Show, index: number, verb: string, args: string): ProductionStep {
  const piece = show.set![index];
  const place = verb === 'hang';
  const match = args.match(/^([0-9,-]+|all)(?: inset ([.\d]+))?(?: drop ([.\d]+))?$/i);
  if (!match || (!place && (match[2] || match[3])))
    throw Error('Use hang 1-8 inset 0.5 drop 0.3, link 2,4 or detach 1-3. Distances are metres.');
  const selection = match[1].toLowerCase();
  // "all" only ever refers to members of this position, never to the entire patch.
  const ids = selection === 'all' ? (piece.hung ?? []) : resolveMask(selection, show.fixtures);
  if (!ids.length) throw Error('Choose fixture numbers to hang on this piece first.');
  if (verb === 'detach' && ids.some((id) => !piece.hung?.includes(id)))
    throw Error('Only detach fixtures hanging on this piece.');
  const inset = match[2] ? value(match[2], 0, 1000) : 0.5;
  const drop = match[3] ? value(match[3], 0, 1000) : 0.5;
  const mode = place ? 'line' : verb === 'link' ? 'link' : 'detach';
  const next = hang(show, index, ids, mode, inset, drop);
  show.set = next.set;
  show.fixtures = next.fixtures;
  return {
    title: `${place ? 'Hang' : mode === 'link' ? 'Link' : 'Detach'} ${ids.length} fixture${ids.length === 1 ? '' : 's'}`,
    detail: piece.name + (place ? ` · ${inset} m inset · ${drop} m drop` : ' · keep current positions'),
    scene: true,
  };
}

function setCommand(show: Show, selector: string, verb: string, args: string): ProductionStep {
  const next = show.set?.slice() ?? [];
  let index = next.length;
  let title = 'Edit set piece',
    detail = '',
    destructive = false;
  if (selector === 'add') {
    if (!Object.hasOwn(pieceNames, verb) || verb === 'mesh')
      throw Error('Add box, panel, house, truss, cylinder or stairs. Import meshes in Set designer.');
    const p = createPiece(verb as keyof typeof pieceNames, show.venue);
    if (args) p.name = label(args);
    next.push(p);
    title = 'Add set piece';
    detail = pieceNames[p.kind];
  } else if (selector === 'clear' && !verb && !args) {
    if (!next.length) throw Error('The set is already empty.');
    show.set = [];
    return { title: 'Clear set', detail: next.length + ' pieces', destructive: true, scene: true };
  } else {
    index = ordinal(selector === 'last' ? String(next.length) : selector, next.length, 'piece') - 1;
    if (verb === 'hang' || verb === 'link' || verb === 'detach') return hangCommand(show, index, verb, args);
    if (verb === 'member') {
      const [number, ...values] = args.split(' ');
      const id = show.fixtures[ordinal(number, show.fixtures.length, 'fixture') - 1].id;
      const [x, y, z] = triple(values.join(' '), -2000, 2000);
      show.fixtures = moveMember(show, index, id, [x, y, z]).fixtures;
      return {
        title: 'Move fixture ' + number,
        detail: next[index].name + ' · local X Y Z ' + values.join(' ') + ' m',
        scene: true,
      };
    }
    const p = (next[index] = { ...next[index] });
    const anchor = () => origin(p, show.venue, new Map(show.fixtures.map((f) => [f.id, f])));
    detail = verb + ' ' + args;
    if (verb === 'name' || verb === 'rename') p.name = label(args);
    else if (verb === 'position') [p.x, p.y, p.z] = triple(args, -2000, 2000);
    else if (verb === 'size') [p.width, p.height, p.depth] = triple(args, 0.001, 1000);
    else if (verb === 'rotation' || verb === 'rotate') [p.yaw, p.pitch, p.roll] = triple(args, -360, 360);
    else if (verb === 'color') {
      const key = args.toLowerCase();
      p.color = Object.hasOwn(inks, key) ? inks[key] : key;
      if (!/^#[a-f\d]{6}$/i.test(p.color)) throw Error('Use a color name or #RRGGBB.');
    } else if (verb === 'anchor') {
      if (/^venue$/i.test(args)) {
        const pos = anchor() ?? [show.venue.width / 2, p.height / 2, show.venue.depth / 2];
        [p.x, p.y, p.z] = pos;
        delete p.fixtureId;
      } else {
        if (p.hung) throw Error('Detach this piece’s fixtures before anchoring it to another fixture.');
        const f =
          show.fixtures[ordinal(args.replace(/^fixture\s+/i, ''), show.fixtures.length, 'fixture') - 1];
        p.fixtureId = f.id;
        p.x = p.y = p.z = 0;
        detail = 'Attach to ' + f.name + ' · offsets reset';
      }
    } else if (verb === 'deck' && !args) {
      const center = anchor();
      if (!center) throw Error('Choose a new anchor before resting on the deck.');
      let low = Infinity;
      triangles(p, center, (a, b, c) => {
        low = Math.min(low, a[1], b[1], c[1]);
      });
      p.y -= low;
      detail = 'Rest on deck';
    } else if (verb === 'fit' && !args) {
      if (p.fixtureId !== undefined) throw Error('Anchor to venue before fitting the piece.');
      next[index] = fitPiece(p, show.venue);
      detail = 'Center on deck and shrink to fit';
    } else if (verb === 'duplicate' && !args) {
      index = next.length;
      next.push({
        ...p,
        id: uid(),
        name: p.name.slice(0, 123) + ' copy',
        x: p.x + Math.max(0.2, p.width * 0.16),
      });
      delete next[index].hung;
      title = 'Duplicate set piece';
      detail = 'Copy of ' + p.name;
    } else if (verb === 'remove' && !args) {
      next.splice(index, 1);
      title = 'Remove set piece';
      detail = p.name;
      destructive = true;
    } else throw Error('Choose a piece edit such as position, size, rotation, color, anchor, fit or remove.');
  }
  validateSet(next, show.venue);
  const moved = moveHung(show, next);
  show.set = moved.set;
  show.fixtures = moved.fixtures;
  return {
    title: title + ' ' + (index + 1),
    detail: !destructive ? next[index].name + ' · ' + detail : detail,
    scene: true,
    destructive,
  };
}

// Reprogramming a slot creates an independent playback. Never let its old
// recorded gestures unexpectedly address the replacement.
function program(
  show: Show,
  slots: number[],
  fresh: Executor[],
  title: string,
  detail: string,
  replaceTake?: TakeEvent[],
): ProductionStep {
  const bank = show.executors ?? [];
  const removed = new Set(bank.filter((e) => slots.includes(e.slot)).map((e) => e.id));
  const next = [...bank.filter((e) => !removed.has(e.id)), ...fresh].sort((a, b) => a.slot - b.slot);
  if (next.reduce((n, e) => n + e.steps.length, 0) > 256)
    throw Error('Use at most 256 executor steps across the desk.');
  let destructive = removed.size > 0;
  if (replaceTake !== undefined) {
    const discarded = show.take?.length ?? 0;
    destructive ||= discarded > 0;
    const label = discarded === 1 ? 'recorded event' : 'recorded events';
    detail = `Entire take · discard ${discarded} ${label} · create ${replaceTake.length} events · ${detail}`;
    show.take = replaceTake;
  } else if (show.take) {
    const take = show.take.filter((e) => !removed.has(e.executor));
    const deleted = show.take.length - take.length;
    if (deleted) detail += ' · discard ' + deleted + ' recorded events';
    show.take = take;
  }
  show.executors = next;
  return { title, detail, executor: fresh[0]?.slot, destructive };
}
function sourceCues(show: Show, selection: string, current: number, single: boolean) {
  if (!selection) throw Error('Specify at least one cue.');
  const order: number[] = [];
  for (const token of selection.split(/\s*,\s*/)) {
    const bounds = token.split('-');
    if (bounds.length > 2 || (single && (bounds.length > 1 || order.length)))
      throw Error('Choose one cue or use stack for a sequence.');
    const parse = (text: string) =>
      ordinal(text.toLowerCase() === 'current' ? String(current + 1) : text, show.cues.length, 'cue');
    const first = parse(bounds[0]),
      last = parse(bounds[1] ?? bounds[0]);
    if (last < first || order.length + last - first + 1 > 32)
      throw Error('Use ascending cue ranges and at most 32 steps per executor.');
    for (let i = first; i <= last; i++) order.push(i);
  }
  return order.map((i) => show.cues[i - 1]);
}
function executorCommand(
  show: Show,
  selector: string,
  verb: string,
  args: string,
  current: number,
): ProductionStep {
  const slot = ordinal(selector, 64, 'slot');
  const source = show.executors?.find((e) => e.slot === slot);
  const prefix = 'Executor ' + slot;
  if (verb === 'cue' || verb === 'stack') {
    const cues = sourceCues(show, args, current, verb === 'cue');
    const next = makeExecutor(slot, cues);
    return program(
      show,
      [slot],
      [next],
      (source ? 'Replace ' : 'Program ') + prefix.toLowerCase(),
      `${next.name} · ${cues.length} steps from ${args}`,
    );
  }
  if (!source) throw Error(prefix + ' is empty. Program a cue or stack first.');
  if (verb === 'remove' && !args) return program(show, [slot], [], 'Remove executor ' + slot, source.name);
  const e = { ...source };
  const arg = args.toLowerCase();
  let step: number | undefined,
    detail = verb + ' ' + args;
  let destructive = false;
  if (verb === 'name' || verb === 'rename') e.name = label(args);
  else if (verb === 'mode' && (arg === 'manual' || arg === 'loop' || arg === 'once')) e.mode = arg;
  else if (verb === 'blend' && (arg === 'htp' || arg === 'add' || arg === 'replace' || arg === 'multiply'))
    e.blend = arg;
  else if (verb === 'beat') e.beat = value(args, 0.125, 64);
  else if (verb === 'level' && args.endsWith('%')) e.level = value(args.slice(0, -1), 0, 100) / 100;
  else if (verb === 'attack' || verb === 'release') e[verb] = value(args, 0, 30);
  else if (verb === 'exclusive' && /^[0-8]$/.test(args)) e.exclusive = +args;
  else if (verb === 'motion' && (arg === 'on' || arg === 'off')) e.motion = arg === 'on';
  else if (verb === 'step') {
    if (source.sequenceSource !== undefined) {
      const owner = show.executors!.find((x) => x.id === source.sequenceSource);
      throw Error(prefix + ' is linked. Edit playback ' + owner?.slot + ' or detach a copy in Live.');
    }
    const match =
      /^([1-9]\d*|all)\s+((?:layers?|arc|rename|fade|focus|clear\s+focus|add\s+layer)\b.+)$/i.exec(args);
    if (!match) throw Error('Try executor 2 step 1 layer lead teal, half speed.');
    const target = match[1].toLowerCase();
    if (target !== 'all') step = ordinal(target, e.steps.length, 'step');
    // Layer adjustments run on the playback snapshots only. Avoid passing
    // the timeline's "current" layer index to an unrelated stored step.
    const local = { ...show, cues: e.steps, duration: Math.max(show.duration, e.steps.at(-1)!.time + 1) };
    const edit = applyCueCommand(local, `cue ${target} ${match[2]}`, -1, -1)!;
    e.steps = local.cues;
    step ??= (edit.cueIndex ?? 0) + 1;
    detail = 'Step ' + target + ' · ' + edit.detail;
    destructive = /\sremove$/i.test(args);
  } else
    throw Error(
      'Use cue, stack, step, mode, beat, level %, blend, attack, release, exclusive, motion, name or remove.',
    );
  show.executors = show.executors!.map((item) => (item === source ? e : item));
  return { title: prefix + ' · ' + e.name, detail, executor: slot, executorStep: step, destructive };
}

export function productionCommand(show: Show, line: string, current: number): ProductionStep | undefined {
  if (!/^(desk|executor|set)\b/i.test(line)) return;
  if (/[\x00-\x1f;\u2028\u2029]/.test(line)) throw Error('Use one design edit per line.');
  const [command, selector = '', verb = '', ...rest] = line.trim().split(/\s+/);
  const target = selector.toLowerCase(),
    action = verb.toLowerCase(),
    args = rest.join(' ');
  if (command.toLowerCase() === 'set') return setCommand(show, target, action, args);
  if (command.toLowerCase() === 'executor') return executorCommand(show, target, action, args, current);
  if (!['festival', 'theatre', 'club', 'winter', 'song'].includes(target))
    throw Error('Choose desk festival, theatre, club, winter or song.');
  const page = ordinal(action === 'page' ? args : args ? '' : action || '1', 8, 'page');
  if (target === 'song') {
    const { executors, take, summary } = designSongPage(show, page);
    return program(
      show,
      executors.map((e) => e.slot),
      executors,
      'Program song page ' + page + ' and replace take',
      summary,
      take,
    );
  }
  const generated = generatePage(show, target as DeskStyle, page);
  return program(
    show,
    generated.map((e) => e.slot),
    generated,
    'Program desk page ' + page,
    `${target} · 8 executors`,
  );
}
