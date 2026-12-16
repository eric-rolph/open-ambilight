import { records, spreadsheet, type Cell } from './deskExchange';
import type { Changes } from './fileExchange';
import type { Show } from './model';

type Target = { id: string; label: Cell; notes?: Cell; time?: Cell; duration?: Cell };
type List = { id: string; parents: Target[]; ids: Set<string>; simple: boolean };
type Track = { name: string; count: number; byOrder: boolean; fades: boolean; list: List };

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

// The original file owns both its cue IDs and its programming. Only blank PART_NUMBER
// designates a parent. Capture text spans for selected fields and leave the rest opaque.
function parse(bytes: Uint8Array) {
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
      lists.set(listId, { id: listId, parents: [], ids: new Set(), simple: true });
    }
    const list = lists.get(listId)!;
    if (value('PART_NUMBER')) {
      list.simple = false;
      parts++;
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
      for (const fades of list.simple && !hasLevels ? [false, true] : [false]) {
        const name =
          'List ' +
          list.id +
          (byOrder ? ' · By row order' : ' · By cue number') +
          (fades ? ' + simple fades' : '') +
          (title ? ' · ' + title : '');
        tracks.push({ name, count: list.parents.length, byOrder, fades, list });
      }
    }
  }
  return { sheet, tracks, count, parts, hasPatch };
}

export function scanEosTargets(bytes: Uint8Array) {
  const { tracks, count, parts, hasPatch } = parse(bytes);
  if (!count) return;
  const warnings = [
    'Back up the desk first. Eos CSV import can replace active show data. Check a copy offline.',
  ];
  if (parts) warnings.push(parts + ' cue part records stay in the CSV. Only parent cues transfer.');
  return {
    tracks: tracks.map(({ name, count, byOrder, list, fades }) => ({ name, count, byOrder, listId: list.id, fades })),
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
  const { sheet, tracks } = parse(bytes);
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
    skipped = 0;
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
          updates.push({ cell: time, value: String(cue.fade) }, { cell: duration, value: String(cue.fade) });
        }
        before.unshift(cue.fade + ' s');
        after.unshift(next.fade + ' s');
      }
    }
    if (next.name !== cue.name || next.notes !== cue.notes || next.fade !== cue.fade) {
      changed++;
      cues[number - 1] = next;
    }
    preview.push({ number, name, before: before.join(' · '), after: after.join(' · ') });
  }
  warnings.push(
    'Only filled labels' +
      (list.parents[0].notes ? ' and notes' : '') +
      (fades ? ' and simple fades' : '') +
      ' transfer. Blanks keep destination text. Cue starts and programming stay in place.',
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
