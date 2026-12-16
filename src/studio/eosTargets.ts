import { records, spreadsheet, type Cell } from './deskExchange';
import type { Changes } from './fileExchange';
import type { Show } from './model';

type Target = { id: string; label: Cell; notes?: Cell; time?: Cell; duration?: Cell; follow?: Cell };
type List = {
  id: string;
  parents: Target[];
  ids: Set<string>;
  simple: boolean;
  parts: Map<string, Map<number, Cell>>;
  partsValid: boolean;
  followsValid: boolean;
};
type Track = {
  name: string;
  count: number;
  byOrder: boolean;
  fades: boolean;
  partLabels: boolean;
  follows: boolean;
  list: List;
};

function numberId(value: string) {
  // Accept fixed-point console formatting. Never parse a prefix or round fractional IDs.
  if (!/^\d{1,9}(?:\.\d{1,4})?$/.test(value) || +value <= 0)
    throw Error('Check the Eos cue list and cue numbers.');
  return String(+value);
}

const seconds = (text: string) => /^\d{1,2}(?:\.\d{1,2}0{0,4})?$/.test(text);
const complex = [
  'UP_DELAY',
  'DOWN_TIME',
  'DOWN_DELAY',
  'FOCUS_TIME',
  'FOCUS_DELAY',
  'COLOR_TIME',
  'COLOR_DELAY',
  'BEAM_TIME',
  'BEAM_DELAY',
  'MARK',
  'PREHEAT',
  'FOLLOW',
  'LINK',
  'LOOP',
  'CURVE',
  'RATE',
  'EXTERNAL_LINKS',
  'EFFECTS',
  'MODE',
];

// Eos stores an outgoing follow on the current cue. Studio stores that
// incoming trigger on the NEXT cue. Hang and Follow are different clocks.
const followSeconds = (s: string) => /^\d{1,4}(?:\.\d{1,2}0{0,4})?$/.test(s) && +s >= 0.05 && +s <= 7200;

function options(list: List, show?: Show) {
  let partLabels = !!show && list.partsValid && !!list.parts.size,
    follows = !!show && list.followsValid && list.parents.some((p) => p.follow?.text);
  if (!show || (!partLabels && !follows)) return [];
  for (const [id] of list.parts) if (!list.ids.has(id)) partLabels = false;
  for (const [i, row] of list.parents.entries()) {
    const index = +row.id - 1;
    const local = show.cues[index];
    if (!local || !Number.isInteger(index)) return [];
    const fields = list.parts.get(String(+row.id));
    const parts = local.transition?.parts ?? [];
    if (
      (fields?.size ?? 0) !== parts.length ||
      new Set(parts.map((part) => part.number)).size !== parts.length ||
      parts.some((part) => !fields?.has(part.number))
    )
      partLabels = false;
    if (i && +list.parents[i - 1].id >= +row.id) follows = false;
    const value = row.follow?.text;
    if (!value) continue;
    const trigger = show.cues[index + 1]?.trigger;
    if (
      value[0] !== 'F' ||
      !followSeconds(value.slice(1)) ||
      +list.parents[i + 1]?.id !== +row.id + 1 ||
      (trigger && (trigger.kind !== 'time' || !followSeconds(String(trigger.value))))
    )
      follows = false;
  }
  return [
    ...(partLabels ? [{ partLabels: true, follows: false }] : []),
    ...(follows ? [{ partLabels: false, follows: true }] : []),
    ...(partLabels && follows ? [{ partLabels, follows }] : []),
  ];
}

// Only a blank PART_NUMBER designates a parent. Additional programming
// choices require the current show so stale or ambiguous identities fail closed.
function parse(bytes: Uint8Array, show?: Show) {
  const sheet = spreadsheet(bytes);
  const lists = new Map<string, List>();
  const titles = new Map<string, string>();
  const header = new Map<string, number>();
  let active = false,
    ended = false,
    hasPatch = false,
    hasLevels = false,
    count = 0,
    parts = 0;
  for (const row of records(sheet.text)) {
    const tag = row.some((cell, i) => i && cell.text) ? '' : row[0].text.toUpperCase();
    if (tag === 'START_TARGETS') {
      if (active || ended) throw Error('Duplicate Eos targets section.');
      active = true;
      continue;
    }
    if (tag === 'END_TARGETS') {
      if (!active) throw Error('Unexpected END_TARGETS in Eos CSV.');
      ended = true;
      active = false;
      continue;
    }
    if (!active) {
      if (tag === 'START_CHANNELS') hasPatch = true;
      if (tag === 'START_LEVELS') hasLevels = true;
      continue;
    }
    if (/^(START|END)_/.test(tag)) throw Error('Unexpected section inside Eos targets.');
    if (!header.size) {
      row.forEach(({ text }, i) => {
        if (!text) return;
        const field = text.toUpperCase();
        if (header.has(field)) throw Error('Duplicate column in Eos targets.');
        header.set(field, i);
      });
      if (
        !['TARGET_TYPE', 'TARGET_LIST_NUMBER', 'TARGET_ID', 'PART_NUMBER', 'LABEL'].every((key) =>
          header.has(key),
        )
      )
        throw Error('Export Eos targets with cue list, cue number, part and label columns.');
      continue;
    }
    const cell = (key: string) => row[header.get(key)!];
    const value = (key: string) => cell(key)?.text ?? '';
    if (
      value('TARGET_TYPE_AS_TEXT') &&
      (value('TARGET_TYPE_AS_TEXT').toLowerCase() === 'cue') !== (value('TARGET_TYPE') === '1')
    )
      throw Error('Conflicting Eos cue target type.');
    if (value('TARGET_TYPE') === '15') {
      if (titles.size >= 1000) throw Error('Choose up to 1,000 Eos cue lists.');
      titles.set(value('TARGET_ID'), value('LABEL').slice(0, 120));
      continue;
    }
    if (value('TARGET_TYPE') !== '1') continue;
    const listId = numberId(value('TARGET_LIST_NUMBER')),
      id = numberId(value('TARGET_ID'));
    if (!Number.isInteger(+listId)) throw Error('Expected a whole Eos cue list number.');
    if (!lists.has(listId)) {
      if (lists.size >= 1000) throw Error('Choose up to 1,000 Eos cue lists.');
      lists.set(listId, {
        id: listId,
        parents: [],
        ids: new Set(),
        simple: true,
        parts: new Map(),
        partsValid: true,
        followsValid: true,
      });
    }
    const list = lists.get(listId)!;
    if (['LINK', 'LOOP', 'EXTERNAL_LINKS', 'MODE', 'RATE', 'ALERT_TIME'].some(value))
      list.followsValid = false;
    if (value('PART_NUMBER')) {
      list.simple = false;
      parts++;
      if (value('FOLLOW')) list.followsValid = false;
      if (show && list.partsValid) {
        const part = value('PART_NUMBER'),
          label = cell('LABEL'),
          labels = list.parts.get(id) ?? new Map<number, Cell>();
        if (!/^\d{1,2}$/.test(part) || !+part || labels.has(+part) || !label || parts > 65536)
          list.partsValid = false;
        else {
          labels.set(+part, label);
          list.parts.set(id, labels);
        }
      }
      continue;
    }
    if (++count > 16384) throw Error('Export at most 16,384 parent cues from Eos.');
    if (list.ids.has(id)) throw Error('Duplicate Eos parent cue ' + listId + '/' + id + '.');
    list.ids.add(id);
    if (!cell('LABEL') || (header.has('CUE_NOTES') && !cell('CUE_NOTES')))
      throw Error('Truncated Eos target row for cue ' + listId + '/' + id + '.');
    const time = cell('TIME_DATA'),
      duration = cell('DURATION');
    if (
      !time ||
      !duration ||
      !seconds(time.text) ||
      !seconds(duration.text) ||
      +time.text !== +duration.text ||
      complex.some(value)
    )
      list.simple = false;
    list.parents.push({
      id: value('TARGET_ID'),
      label: cell('LABEL'),
      notes: cell('CUE_NOTES'),
      follow: cell('FOLLOW'),
      time,
      duration,
    });
  }
  if (active) throw Error('Missing END_TARGETS in Eos CSV.');
  const tracks: Track[] = [];
  for (const list of lists.values()) {
    if (!list.parents.length) continue;
    const title = titles.get(list.id);
    const modes = list.parents.every((r, i) => +r.id === i + 1) ? [false] : [false, true];
    for (const byOrder of modes) {
      const choices = [
        { fades: false, partLabels: false, follows: false },
        ...(list.simple && !hasLevels ? [{ fades: true, partLabels: false, follows: false }] : []),
        ...(byOrder ? [] : options(list, show).map((o) => ({ ...o, fades: false }))),
      ];
      for (const { fades, partLabels, follows } of choices) {
        const name =
          'List ' +
          list.id +
          (byOrder ? ' · By row order' : ' · By cue number') +
          (fades ? ' + simple fades' : '') +
          (partLabels ? ' + part labels' : '') +
          (follows ? ' + timed follows' : '') +
          (title ? ' · ' + title : '');
        tracks.push({ name, count: list.parents.length, byOrder, fades, partLabels, follows, list });
      }
    }
  }
  return { sheet, tracks, count, parts, hasPatch };
}

export function scanEosTargets(bytes: Uint8Array, show?: Show) {
  const { tracks, count, parts, hasPatch } = parse(bytes, show);
  if (!count) return;
  const warnings = [
    'Back up the desk first. Eos CSV import can replace active show data. Check a copy offline.',
  ];
  if (parts)
    warnings.push(
      parts +
        ' cue part records. Only the part labels option edits part names. Part assignments and timing stay in place.',
    );
  if (tracks.some((t) => t.follows))
    warnings.push(
      'Timed follows can advance the Studio stack automatically. Check both cues before applying.',
    );
  return {
    tracks: tracks.map(({ name, count, byOrder, list, fades, partLabels, follows }) => ({
      name,
      count,
      byOrder,
      listId: list.id,
      fades,
      partLabels,
      follows,
      writesFollow:
        follows &&
        list.parents.some((row) => row.follow?.text && show?.cues[+row.id]?.trigger?.kind === 'time'),
    })),
    count,
    warnings,
    hasPatch,
  };
}

function fieldText(source: string, cell: Cell) {
  return cell.quoted
    ? source.slice(cell.fieldStart + 1, cell.fieldEnd - 1).replaceAll('""', '"')
    : source.slice(cell.fieldStart, cell.fieldEnd);
}

function encode(value: string, cell: Cell) {
  if (/^\s*[=+\-@＝＋－＠]|^\s*[\t\r\n]/u.test(value) || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))
    throw Error('Remove control characters or spreadsheet formula prefixes from changed cue text.');
  return cell.quoted || /[",\r\n]|^\s|\s$/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
}

function match(show: Show, bytes: Uint8Array, track?: string) {
  const { sheet, tracks } = parse(bytes, show);
  const chosen = track === undefined ? tracks[0] : tracks.find((t) => t.name === track);
  if (!chosen) throw Error('Choose an Eos parent cue list from this file.');
  const { list, byOrder, fades, count } = chosen;
  if (byOrder && count !== show.cues.length)
    throw Error(
      'Row order requires one Eos parent per Studio cue. This list has ' +
        count +
        ' and Studio has ' +
        show.cues.length +
        '.',
    );
  if (!byOrder && list.parents.some((r) => !Number.isInteger(+r.id) || +r.id > show.cues.length))
    throw Error(
      'Each Eos cue number must match a Studio cue. Choose By row order only for equal counts in the same order.',
    );
  const warnings = [
    byOrder
      ? 'Verify every pairing. Parent cues match the CSV row order, ignoring cue numbers.'
      : 'Eos numbers match one-based Studio cue positions. Check the order.',
  ];
  const cues = show.cues.slice();
  const preview: Changes['preview'] = [];
  const updates: { cell: Cell; value: string }[] = [];
  let changed = 0,
    skipped = 0,
    matchedParts = 0,
    matchedFollows = 0,
    incomingOnly = 0;
  for (const [i, row] of list.parents.entries()) {
    const number = byOrder ? i + 1 : +row.id,
      cue = cues[number - 1],
      name = 'Eos ' + list.id + '/' + row.id;
    const next = { ...cue };
    const before: string[] = [],
      after: string[] = [];
    for (const [property, cell] of [
      ['name', row.label],
      ['notes', row.notes],
    ] as const) {
      if (!cell) continue;
      const local = cue[property],
        incoming = fieldText(sheet.text, cell);
      if (
        incoming.length > (property === 'name' ? 256 : 4000) ||
        (property === 'name' ? /[\x00-\x1f]/ : /[\x00-\x08\x0b\x0c\x0e-\x1f]/).test(incoming)
      )
        throw Error('Check text length or control characters in ' + name + '.');
      if (cell.text) next[property] = incoming;
      if (local.trim() && local !== incoming) updates.push({ cell, value: local });
      if (property === 'name' || incoming !== local) {
        const prefix = property === 'name' ? '' : 'Notes · ';
        before.push(prefix + (local || '—'));
        after.push(prefix + (incoming || '—'));
      }
    }
    if (fades) {
      const time = row.time!,
        duration = row.duration!;
      if (cue.transition || cue.trigger || !seconds(String(cue.fade))) skipped++;
      else {
        next.fade = +time.text;
        if (cue.fade !== next.fade) {
          updates.push(
            { cell: time, value: String(cue.fade) },
            { cell: duration, value: String(cue.fade) },
          );
        }
        before.unshift(cue.fade + ' s');
        after.unshift(next.fade + ' s');
      }
    }
    if (chosen.partLabels && cue.transition?.parts) {
      const labels = list.parts.get(String(+row.id))!;
      const parts = cue.transition.parts.map((part) => {
        const cell = labels.get(part.number)!;
        const incoming = fieldText(sheet.text, cell);
        if (incoming.length > 64 || /[\x00-\x1f\x7f]/.test(incoming))
          throw Error('Check the part label in ' + name + ' part ' + part.number + '.');
        if (part.name !== incoming) updates.push({ cell, value: part.name });
        const prefix = 'Part ' + part.number + ' · ';
        before.push(prefix + part.name);
        after.push(prefix + (incoming || '—'));
        matchedParts++;
        return cell.text && incoming !== part.name ? { ...part, name: incoming } : part;
      });
      if (parts.some((part, j) => part !== cue.transition!.parts![j]))
        next.transition = { ...cue.transition, parts };
    }
    const outgoing = chosen.follows && i > 0 ? list.parents[i - 1].follow : undefined;
    if (outgoing?.text) {
      const seconds = +outgoing.text.slice(1);
      const sourceCue = list.parents[i - 1].id;
      const clock = 'From ' + list.id + '/' + sourceCue + ' GO + ';
      before.unshift(cue.trigger ? clock + cue.trigger.value + ' s' : 'Manual GO');
      after.unshift(clock + seconds + ' s');
      matchedFollows++;
      if (!cue.trigger) incomingOnly++;
      if (!cue.trigger || cue.trigger.value !== seconds) {
        next.trigger = { kind: 'time', value: seconds };
        if (cue.trigger) updates.push({ cell: outgoing, value: 'F' + cue.trigger.value });
      }
    }
    if (
      next.name !== cue.name ||
      next.notes !== cue.notes ||
      next.fade !== cue.fade ||
      next.trigger !== cue.trigger ||
      next.transition !== cue.transition
    ) {
      changed++;
      cues[number - 1] = next;
    }
    preview.push({ number, name, before: before.join(' · '), after: after.join(' · ') });
  }
  warnings.push(
    'Only filled labels' +
      (list.parents[0].notes ? ' and notes' : '') +
      (fades ? ' and simple fades' : '') +
      (chosen.partLabels ? ' and matched part labels' : '') +
      (chosen.follows ? ' and existing timed follows' : '') +
      ' transfer. Blanks keep destination text. Timeline start times stay in place.',
  );
  if (matchedParts)
    warnings.push(
      matchedParts +
        ' part labels matched by number. Verify fixture and parameter assignments on the desk.',
    );
  if (matchedFollows)
    warnings.push(
      matchedFollows +
        ' timed follows. Eos stores each follow on the preceding cue. Applying it can advance Studio automatically.',
    );
  if (incomingOnly)
    warnings.push(
      incomingOnly +
        ' manual Studio triggers can receive follows. Saving leaves those desk follows unchanged.',
    );
  if (skipped)
    warnings.push(
      skipped +
        ' Studio fades stay local because they have detailed timing, triggers or unsupported precision.',
    );
  if (count < cues.length)
    warnings.push(cues.length - count + ' Studio cues have no matching record and stay unchanged.');
  const review: Changes = { show: { ...show, cues }, preview, rows: count, changed, warnings };
  const save = () => {
    const chunks: string[] = [];
    let cursor = 0;
    for (const { cell, value } of updates.sort((a, b) => a.cell.fieldStart - b.cell.fieldStart)) {
      chunks.push(sheet.text.slice(cursor, cell.fieldStart), encode(value, cell));
      cursor = cell.fieldEnd;
    }
    const intended = chunks.join('') + sheet.text.slice(cursor);
    const output = sheet.write(intended);
    // Changing the last non-UTF-8 byte in an unmarked Latin-1 file can change encoding detection.
    if (spreadsheet(output).text !== intended)
      throw Error(
        'The copy would reopen with different text. Export from Eos using UTF-8 or UTF-16 encoding.',
      );
    return output;
  };
  return { review, save };
}

export function reviewEosTargets(show: Show, bytes: Uint8Array, track?: string) {
  return match(show, bytes, track).review;
}
export function saveEosTargets(show: Show, bytes: Uint8Array, track?: string) {
  return match(show, bytes, track).save();
}
