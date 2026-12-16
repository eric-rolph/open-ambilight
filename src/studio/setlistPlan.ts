import { kelvinToHex } from '../driver/protocol';
import { localRequest } from './director';
import { type Show, uid } from './model';
import { inks } from './revision';
import { creative, cueEdit, dropPassage, matchingCues, parseCueTrigger } from './cueCommands';
import { sceneNames } from './score';
import { maxSetItems, validateSet, type SetItem, type SetList } from './setlist';
import { planSetStep, maxCommand, maxSteps, planSteps } from './showPlan';
import { recordEdits } from './programFields';

const key = (s: string) => s.trim().toLowerCase();
const quote = (s: string) => '“' + s + '”';
const quoted = (s: string) => s.startsWith('"') && s.endsWith('"');
const contextMarker = 'Setlist v1\n';

function targets(items: SetItem[], selector: string): number[] {
  const token = key(selector);
  if (!items.length) throw Error('Add songs to the set list first.');
  if (token === 'first') return [0];
  if (token === 'last') return [items.length - 1];
  if (token === 'all') return items.map((_, i) => i);
  if (quoted(token)) {
    const matches = items.flatMap((item, i) => (key(item.name) === key(token.slice(1, -1)) ? [i] : []));
    if (matches.length !== 1) throw Error('Choose a unique song title or use its position.');
    return matches;
  }
  const found = new Set<number>();
  for (const part of token.split(',')) {
    const match = /^([1-9]\d{0,2})(?:-([1-9]\d{0,2}))?$/.exec(part);
    if (!match) throw Error('Choose a song number, list, range, all, first, last or a quoted title.');
    const first = +match[1],
      last = +(match[2] ?? match[1]);
    if (last > items.length || last < first)
      throw Error('Choose ascending song positions from 1 to ' + items.length + '.');
    for (let i = first - 1; i < last; i++) found.add(i);
  }
  return [...found];
}

function single(items: SetItem[], selector: string) {
  const list = targets(items, selector);
  if (list.length !== 1 || key(selector) === 'all') throw Error('Choose just one song for this edit.');
  return list[0];
}

function label(value: string) {
  const name = (quoted(value) ? value.slice(1, -1) : value).trim();
  if (!name || name.length > 256) throw Error('Choose a name of 1–256 characters.');
  return name;
}

function colors(input: string): string {
  const tokens = key(input)
    .replace(/^(?:colou?r|temperature|temp)\s+/, '')
    .split(/\s*,\s*|\s+and\s+|\s+/);
  if (!tokens.length || tokens.length > 3) throw Error('Choose one to three colors.');
  return tokens
    .map((token) => {
      if (Object.hasOwn(inks, token) || /^#[a-f\d]{6}$/.test(token)) return token;
      const kelvin = /^(\d{4,5})k$/.exec(token);
      if (kelvin && +kelvin[1] >= 1000 && +kelvin[1] <= 12000) return kelvinToHex(+kelvin[1]);
      throw Error('Use color names, #RRGGBB or a temperature from 1000K to 12000K.');
    })
    .join(' and ');
}

// Translate only the safe design subset. No raw nested command is forwarded
// to the show planner. Current selectors would be ambiguous across songs.
function design(show: Show, edit: string): string {
  const bpm = /^(?:bpm|tempo)\s+(\d+(?:\.\d+)?)(?:\s+bpm)?$/i.exec(edit);
  if (bpm) return 'bpm ' + bpm[1];
  const palette = /^palette\s+("[^"]+"|[^\s"]+)\s+(?:colou?r|temperature|temp)\s+(.+)$/i.exec(edit);
  if (palette) {
    const name = key(quoted(palette[1]) ? palette[1].slice(1, -1) : palette[1]);
    const index = show.library?.findIndex((e) => e.kind === 'color' && key(e.name) === name) ?? -1;
    if (index < 0) throw Error('No color palette named ' + quote(name) + '.');
    return 'palette ' + (index + 1) + ' color ' + colors(palette[2]);
  }
  const cue =
    /^cue\s+("[^"]+"|[\w-]+)\s+(?:layer\s+("[^"]+"|[\w-]+)\s+(.+)|fade\s+(\d+(?:\.\d+)?)|(trigger\s+.+)|(arc\s+.+))$/i.exec(
      edit,
    );
  if (!cue || key(cue[1]) === 'current' || (cue[2] && key(cue[2]) === 'current'))
    throw Error('Choose a song edit or use cue 1 layer lead teal, palette "Arctic" color ice, or bpm 120.');
  const prefix = 'cue ' + cue[1] + ' ';
  if (cue[4]) return prefix + 'fade ' + cue[4];
  if (cue[5]) {
    parseCueTrigger(cue[5]);
    return prefix + cue[5];
  }
  if (cue[6]) return prefix + cue[6];
  if (/^(?:keep\s+colou?r|follow\s+arc)$/i.test(cue[3])) return prefix + 'layer ' + cue[2] + ' ' + cue[3];
  const look = cue[3]
    .replace(/^(?:colou?r|temperature|temp)\s+/i, '')
    .replace(/\b\d{4,5}k\b/gi, (kelvin) => colors(kelvin));
  // Accept only the same bounded look vocabulary as the single-cue editor.
  // Structural verbs, live actions and patch operations must never be delegated.
  creative(look, show.cues[0].layers[0]);
  return prefix + 'layer ' + cue[2] + ' ' + look;
}

function describe(items: SetItem[], positions: number[]) {
  if (positions.length === 1) return 'Song ' + (positions[0] + 1) + ' · ' + items[positions[0]].name;
  return (
    positions.length +
    ' songs · ' +
    positions
      .slice(0, 8)
      .map((i) => i + 1)
      .join(', ') +
    (positions.length > 8 ? '…' : '')
  );
}

export type SetMoment = { song: string; cue: number };
function editList(list: SetList, line: string, moments: Map<string, SetMoment>, bases: Map<string, Show>): string {
  if (/[;\u0000-\u001f]/.test(line)) throw Error('Use one set list edit per line.');
  const rename = /^set\s*list\s+(?:name|rename)\s+(.+)$/i.exec(line);
  if (rename) {
    const before = list.name;
    list.name = label(rename[1]);
    return 'Set list · ' + before + ' → ' + list.name;
  }
  const song = /^songs?\s+("[^"]+"|[^\s"]+)\s+(.+)$/i.exec(line);
  if (!song) throw Error('Start with song 1, song 1-3, song all or setlist name.');
  const [, selector, action] = song;
  const items = list.items;
  const positions = targets(items, selector);
  const first = positions[0],
    item = items[first];
  const summary = describe(items, positions);
  const move = /^(move|swap)\s+(?:to\s+|with\s+)?("[^"]+"|[^\s"]+)$/i.exec(action);
  const duplicate = /^duplicate(?:\s+as\s+(.+))?$/i.exec(action);
  const name = /^(?:rename|name)\s+(.+)$/i.exec(action);
  if (move || duplicate || name) single(items, selector);
  if (move) {
    const to = single(items, move[2]);
    if (key(move[1]) === 'swap') {
      [items[first], items[to]] = [items[to], item];
      return summary + ' ↔ Song ' + (to + 1) + ' · ' + items[first].name;
    }
    items.splice(first, 1);
    items.splice(to, 0, item);
    return summary + ' → position ' + (to + 1);
  }
  if (duplicate) {
    if (items.length >= maxSetItems) throw Error('The set list is full.');
    const copy = {
      ...item,
      id: uid(),
      name: duplicate[1] ? label(duplicate[1]) : item.name.slice(0, 251) + ' copy',
    };
    items.splice(first + 1, 0, copy);
    const baseline = bases.get(item.id);
    if (baseline) bases.set(copy.id, baseline);
    validateSet(list);
    items[first + 1] = structuredClone(copy);
    return summary + ' → duplicate at ' + (first + 2) + ' · ' + copy.name;
  }
  if (name) {
    item.name = label(name[1]);
    return summary + ' → ' + item.name;
  }
  const flag = /^(skip|restore)$/i.exec(action);
  const notes = /^(?:notes?\s+(.+)|clear notes?)$/i.exec(action);
  const end = /^end\s+(hold|next)$/i.exec(action);
  if (flag || end || notes) {
    for (const i of positions) {
      if (flag) items[i].skip = key(flag[1]) === 'skip';
      if (notes) items[i].notes = notes[1]?.trim() ?? '';
      if (end) items[i].end = key(end[1]) === 'next' ? 'next' : 'hold';
    }
    return summary + ' · ' + (end ? 'At end → ' + key(end[1]) : action);
  }
  const section = /^cue\s+([a-z-]+)\s+/i.exec(action)?.[1].toLowerCase();
  const musical =
    section &&
    (dropPassage(section) ||
      Object.entries(sceneNames).some(([id, name]) => section === id || section === key(name)));
  const absent: number[] = [];
  const protectedSongs: number[] = [];
  let firstManual = false;
  let count = 0,
    locked = 0,
    pinned = 0,
    detached = 0;
  for (const i of positions) {
    const song = items[i];
    try {
      const command = design(song.show, action);
      // Silent interludes often have no drop. Skip only a missing musical
      // section in group edits. Missing named cues and layers still fail.
      if (
        positions.length > 1 &&
        section &&
        musical &&
        !matchingCues(song.show.cues, { value: section, quoted: false }).length
      ) {
        absent.push(i + 1);
        continue;
      }
      if (/^cue\s/i.test(command)) {
        const edit = cueEdit(song.show.cues, command, 0);
        locked += edit.locked;
        if (edit.locked === edit.selected.length) {
          protectedSongs.push(i + 1);
          continue;
        }
      }
      const plan = planSetStep(song.show, command);
      if (!bases.has(song.id)) bases.set(song.id, song.show);
      song.show = plan.show;
      for (const change of plan.changes) {
        if (change.type === 'cue' && change.cue !== undefined) {
          pinned += change.fields.filter(
            (f) => f.label.endsWith('Color source') && f.after === 'Keep layer color',
          ).length;
          if (change.cue === 0 && song.show.cues[0].trigger && /\btrigger\s+/i.test(action))
            firstManual = true;
          const moment = { song: song.id, cue: change.cue };
          moments.set(JSON.stringify([moment.song, moment.cue]), moment);
        }
      }
      detached += plan.changes
        .filter((c) => c.type === 'cue')
        .reduce(
          (n, c) => n + c.fields.filter((f) => f.label.endsWith(' link') && f.after === 'Local').length,
          0,
        );
      count++;
    } catch (error) {
      // Broadcasts often include songs already at the requested BPM or color.
      if (error instanceof Error && error.message === 'These steps leave the show unchanged.') continue;
      throw Error(
        'Song ' +
          (i + 1) +
          ' · ' +
          song.name +
          ' · ' +
          (error instanceof Error ? error.message : 'Check the edit.'),
      );
    }
  }
  if (absent.length === positions.length) throw Error('No selected song has a ' + section + ' section.');
  if (absent.length + protectedSongs.length === positions.length)
    throw Error('All matching cues are locked. Use arc unlock to edit them.');
  return (
    summary +
    ' · ' +
    action +
    ' · ' +
    count +
    ' changed' +
    (firstManual ? ' · Cue 1 still requires manual GO.' : '') +
    (absent.length ? ' · no ' + section + ' in ' + absent.join(', ') : '') +
    (locked ? ' · skipped ' + locked + ' locked cue' + (locked === 1 ? '' : 's') : '') +
    (protectedSongs.length ? ' · fully locked in ' + protectedSongs.join(', ') : '') +
    (pinned ? ' · Keep layer color on ' + pinned + ' layer' + (pinned === 1 ? '' : 's') : '') +
    (detached ? ' · detach ' + detached + ' palette link' + (detached === 1 ? '' : 's') : '')
  );
}

export function buildSetPlan(
  base: SetList,
  text: string,
): { list: SetList; steps: string[]; moments: SetMoment[] } {
  const lines = planSteps(text);
  const moments = new Map<string, SetMoment>();
  const bases = new Map<string, Show>();
  const list = structuredClone(validateSet(base));
  const steps = lines.map((line, i) => {
    try {
      return editList(list, line, moments, bases);
    } catch (error) {
      throw Error('Step ' + (i + 1) + ' · ' + (error instanceof Error ? error.message : 'Check the edit.'));
    }
  });
  // A set command can undo a prior line. Credit only the net changes.
  for (const item of list.items) {
    const start = bases.get(item.id);
    if (!start) continue;
    recordEdits(start, item.show, 'assistant');
  }
  validateSet(list);
  const review = reviewSetChanges(base, list, [...moments.values()]);
  if (review.unchanged) throw Error('These steps leave the set list unchanged.');
  return { list, steps, moments: review.moments };
}
export function reviewSetChanges(base: SetList, list: SetList, moments: SetMoment[]) {
  const unchanged =
    list.name === base.name &&
    list.items.length === base.items.length &&
    list.items.every(
      (item, index) =>
        item === base.items[index] ||
        (item.id === base.items[index].id && JSON.stringify(item) === JSON.stringify(base.items[index])),
    );
  const originals = new Map(base.items.map((it) => [it.id, it.show]));
  const changed = new Map(list.items.map((it) => [it.id, it.show]));
  const unique = new Map(moments.map((m) => [JSON.stringify([m.song, m.cue]), m]));
  return {
    unchanged,
    moments: [...unique.values()].filter(({ song, cue }) => {
      const current = changed.get(song)?.cues[cue],
        prior = originals.get(song)?.cues[cue];
      return current && current !== prior && JSON.stringify(current) !== JSON.stringify(prior);
    }),
  };
}

function context(list: SetList) {
  const clean = (value: string, n: number) =>
    value
      .replace(/[\x00-\x1f\u007f\u0085\u2028\u2029]/g, ' ')
      .slice(0, n)
      .replace(/[\ud800-\udbff]$/, '');
  const names = list.items.map((item) =>
    item.file && key(item.name) === key(item.file.name) ? '' : clean(item.name, 40),
  );
  const palettes = [
    ...new Set(
      list.items.flatMap((item) =>
        (item.show.library ?? []).filter((e) => e.kind === 'color').map((e) => clean(e.name, 96)),
      ),
    ),
  ].slice(0, 16);
  const data = { count: list.items.length, names, palettes };
  const serialize = () => contextMarker + JSON.stringify(data);
  while (serialize().length > 6000) {
    if (names.length) names.pop();
    else palettes.pop();
  }
  return serialize();
}

export async function suggestSetPlan(base: SetList, brief: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const request = brief.trim();
  if (!request || request.length > 1600) throw Error('Describe the changes in 1–1,600 characters.');
  const reply = await localRequest(
    'direct',
    { task: 'plan', brief: request, context: context(validateSet(base)) },
    signal,
  );
  signal.throwIfAborted();
  if (
    !reply ||
    Object.keys(reply).length !== 1 ||
    !Array.isArray(reply.commands) ||
    !reply.commands.length ||
    reply.commands.length > maxSteps ||
    !reply.commands.every(
      (c: unknown) => typeof c === 'string' && c.trim() && c.length <= maxCommand && !/[\r\n]/.test(c),
    )
  )
    throw Error('No valid set list draft returned.');
  const lines = reply.commands.join('\n');
  buildSetPlan(base, lines);
  return lines;
}
