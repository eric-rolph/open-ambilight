import { records, spreadsheet, type Cell } from './deskExchange';

export type EosLevel = { channel: number; value: number };
export type EosLook = {
  id: string;
  kind: 'Sub' | 'Preset' | 'Cue';
  number: string;
  name: string;
  notes?: string;
  levels: EosLevel[];
  reason?: string;
};
type Group = EosLook & { fields: Map<number, Cell>; parent: boolean; rows: number };
type Section = 'LEVELS' | 'TARGETS' | 'CHANNELS';

const common = ['TARGET_TYPE', 'TARGET_TYPE_AS_TEXT', 'TARGET_LIST_NUMBER', 'TARGET_ID'];
const fields: Record<Section, string[]> = {
  LEVELS: [
    ...common,
    'TARGET_PART_NUMBER',
    'CHANNEL',
    'PARAMETER_TYPE',
    'PARAMETER_TYPE_AS_TEXT',
    'LEVEL',
    'LEVEL_REFERENCE_TYPE',
    'LEVEL_REFERENCE_TYPE_AS_TEXT',
    'LEVEL_REFERENCE_LIST_NUMBER',
    'LEVEL_REFERENCE_ID',
    'FADE_TIME',
    'DELAY_TIME',
    'MARK_CUE',
    'TRACK_TYPE',
    'EFFECT',
  ],
  TARGETS: [...common, 'PART_NUMBER', 'LABEL', 'EFFECTS'],
  CHANNELS: ['CHANNEL'],
};
const kindOf = (type: string) =>
  type === '1' ? 'Cue' : type === '2' ? 'Sub' : type === '4' ? 'Preset' : undefined;
const whole = (s: string) => /^\d{1,9}$/.test(s) && +s > 0;
const decimal = (s: string) => /^\d{1,9}(?:\.\d{1,4})?$/.test(s);
const timed = (s: string) => s !== '' && !/^0+(?:\.0+)?$/.test(s);

function parse(bytes: Uint8Array) {
  const sheet = spreadsheet(bytes);
  if (!/START_LEVELS/i.test(sheet.text)) return;
  const groups = new Map<string, Group>();
  const channels = new Set<number>(),
    sections = new Set<Section>();
  const columns = new Map<string, number>();
  let block = '',
    section: Section | undefined,
    levelRows = 0,
    otherRows = 0,
    complexPatch = false;
  let lastRequired = 0;
  const literalColumns = new Set<number>();
  for (const row of records(sheet.text)) {
    const marker = /^(START|END)_([A-Z][A-Z0-9_]*)$/i.exec(row[0].text);
    if (marker && !row.some((cell, i) => i && cell.text)) {
      const tag = marker[2].toUpperCase();
      if (marker[1].toUpperCase() === 'START') {
        if (block) throw Error('Nested Eos CSV sections. Export a new copy.');
        block = tag;
        if (tag === 'LEVELS' || tag === 'TARGETS' || tag === 'CHANNELS') {
          if (sections.has(tag)) throw Error('Repeated Eos ' + tag + ' section.');
          sections.add(tag);
          section = tag;
          columns.clear();
        }
      } else {
        if (block !== tag || (section && !columns.size))
          throw Error('Check Eos CSV section boundaries and headers.');
        section = undefined;
        block = '';
      }
      continue;
    }
    if (!section) {
      if (!block && kindOf(row[0].text)) throw Error('An Eos record is outside its section.');
      continue;
    }
    if (!columns.size) {
      for (const [i, field] of row.entries()) {
        const name = field.text.toUpperCase();
        if (!name) continue;
        if (columns.has(name)) throw Error('Duplicate Eos ' + section + ' column.');
        columns.set(name, i);
      }
      const missing = fields[section].find((f) => !columns.has(f));
      if (missing)
        throw Error('Export Eos ' + section + ' with the ' + missing + ' column to verify literal levels.');
      lastRequired = Math.max(...fields[section].map((f) => columns.get(f)!));
      if (section === 'LEVELS') for (const field of fields.LEVELS) literalColumns.add(columns.get(field)!);
      continue;
    }
    const cell = (name: string) => row[columns.get(name)!];
    const get = (name: string) => cell(name)?.text ?? '';
    if (section === 'CHANNELS') {
      const n = get('CHANNEL');
      if (
        !whole(n) ||
        channels.has(+n) ||
        ['PART', 'PART_NUMBER', 'CHANNEL_PART'].some((k) => get(k) && get(k) !== '1')
      )
        complexPatch = true;
      else channels.add(+n);
      continue;
    }
    const kind = kindOf(get('TARGET_TYPE')),
      typeText = get('TARGET_TYPE_AS_TEXT');
    if (!kind) {
      if (
        !whole(get('TARGET_TYPE')) ||
        [1, 2, 4].includes(+get('TARGET_TYPE')) ||
        /^(Sub|Cue|Preset)$/i.test(typeText)
      )
        throw Error('Conflicting Eos target identity.');
      if (section === 'LEVELS') otherRows++;
      continue;
    }
    const num = get('TARGET_ID'),
      list = get('TARGET_LIST_NUMBER');
    if (!decimal(num) || (kind === 'Cue' ? !whole(list) : !!list))
      throw Error('Check Eos list and target numbers.');
    const number = (kind === 'Cue' ? +list + '/' : '') + String(+num);
    const id = kind + ' ' + number;
    let group = groups.get(id);
    if (!group) {
      if (groups.size >= 16384) throw Error('Choose at most 16,384 Eos targets.');
      group = { id, kind, number, name: id, parent: false, levels: [], fields: new Map(), rows: 0 };
      groups.set(id, group);
    }
    if (+num === 0 || typeText.toLowerCase() !== kind.toLowerCase())
      group.reason ??= 'Check the target type and number.';
    if (row.length <= lastRequired) group.reason ??= 'An incomplete Eos record cannot be verified.';
    if (section === 'TARGETS') {
      if (get('PART_NUMBER')) group.reason ??= 'Multipart looks require review on the desk.';
      else {
        if (group.parent) group.reason ??= 'Multiple parents share this target number.';
        group.parent = true;
        group.name = get('LABEL').slice(0, 256) || id;
        if (get('CUE_NOTES')) group.notes = get('CUE_NOTES').slice(0, 4000);
      }
      if (get('EFFECTS')) group.reason ??= 'This target contains effects.';
      if (
        [
          'FOLLOW',
          'LINK',
          'LOOP',
          'EXTERNAL_LINKS',
          'MODE',
          'MARK',
          'PREHEAT',
          'ALL_FADE',
          'RATE',
          'CURVE',
          'BLOCK',
          'ASSERT',
        ].some(get)
      )
        group.reason ??= 'This target has additional programming.';
      continue;
    }
    if (++levelRows > 200000) throw Error('Choose up to 200,000 Eos level rows.');
    group.rows++;
    if (group.reason) continue;
    const channel = get('CHANNEL'),
      level = get('LEVEL');
    if (get('EFFECT')) group.reason = 'This look uses effects. Check the complete look on the desk.';
    else if (get('TARGET_PART_NUMBER')) group.reason = 'Multipart looks require review on the desk.';
    else if (get('PARAMETER_TYPE') !== '1' || get('PARAMETER_TYPE_AS_TEXT').toLowerCase() !== 'intens')
      group.reason = 'This look uses parameters beyond intensity.';
    else if (
      [
        'LEVEL_REFERENCE_TYPE',
        'LEVEL_REFERENCE_TYPE_AS_TEXT',
        'LEVEL_REFERENCE_LIST_NUMBER',
        'LEVEL_REFERENCE_ID',
      ].some(get)
    )
      group.reason = 'This look references another level or palette.';
    else if (timed(get('FADE_TIME')) || timed(get('DELAY_TIME')) || get('TRACK_TYPE') || get('MARK_CUE'))
      group.reason = 'This look has discrete timing, tracking or marks.';
    else if (!whole(channel) || group.fields.has(+channel))
      group.reason = 'Expected one intensity per whole channel. Check cells and duplicates.';
    else if (!/^\d{1,3}(?:\.\d{1,4})?$/.test(level) || +level > 100)
      group.reason = 'Use literal intensities from 0 to 100 with up to four decimal places.';
    else if (row.some((f, i) => f.text && !literalColumns.has(i)))
      group.reason = 'This look contains unrecognized level data.';
    else {
      if (group.fields.size >= 8192) throw Error('Choose up to 8,192 channels per Eos look.');
      group.fields.set(+channel, cell('LEVEL'));
      group.levels.push({ channel: +channel, value: Math.round(+level * 10000) / 1_000_000 });
    }
  }
  if (block) throw Error('Incomplete Eos CSV section. Export a new copy.');
  if (!levelRows) return;
  const hasPatch = sections.has('CHANNELS');
  const looks: EosLook[] = [];
  for (const g of groups.values()) {
    if (!g.rows) continue;
    if (!g.parent) g.reason ??= 'An Eos parent target is required to verify the look.';
    if (hasPatch && (complexPatch || g.levels.some((l) => !channels.has(l.channel))))
      g.reason ??= 'Check for missing, repeated or multipart channels in this patch.';
    // Missing channels in a cue may inherit earlier instructions. Never fill them with zero.
    if (g.kind === 'Cue' && (!hasPatch || g.levels.length !== channels.size))
      g.reason ??=
        'A cue needs an explicit intensity for every exported channel. Tracking stays on the desk.';
    const { id, kind, name, number, notes, reason } = g;
    looks.push({
      id,
      kind,
      name,
      number,
      ...(notes ? { notes } : {}),
      levels: reason ? [] : g.levels,
      ...(reason ? { reason } : {}),
    });
  }
  const warnings = [
    'Only recorded intensities transfer. Omitted channels keep their values. Back up the original and check an offline Eos copy before use.',
  ];
  const flagged = looks.filter((l) => l.reason).length;
  if (flagged)
    warnings.push(flagged + ' of ' + looks.length + ' looks need desk review and cannot be edited here.');
  if (otherRows) warnings.push(otherRows + ' rows from other target types remain in the CSV.');
  if (looks.some((l) => l.kind === 'Cue' && !l.reason))
    warnings.push('Cue edits may track forward in Eos. Verify subsequent cues offline.');
  return { sheet, groups, result: { looks, warnings, hasPatch } };
}

export function scanEosLevels(bytes: Uint8Array) {
  return parse(bytes)?.result;
}

export function saveEosLevels(bytes: Uint8Array, id: string, levels: readonly EosLevel[]) {
  const source = parse(bytes);
  const look = source?.groups.get(id);
  if (!source || !look?.rows) throw Error('Choose a recorded Eos look from the original CSV.');
  if (look.reason) throw Error(look.reason);
  if (!Array.isArray(levels) || levels.length !== look.fields.size)
    throw Error('Supply the complete channel set for ' + id + '.');
  const expected = new Map<number, number>();
  for (const edit of levels) {
    if (!edit || !look.fields.has(edit.channel) || expected.has(edit.channel))
      throw Error('Check duplicate and unknown channels for ' + id + '.');
    if (!Number.isFinite(edit.value) || edit.value < 0 || edit.value > 1)
      throw Error('Enter intensity from 0 to 100%.');
    expected.set(edit.channel, Math.round(edit.value * 1_000_000) / 1_000_000);
  }
  const { sheet } = source;
  let cursor = 0;
  const chunks: string[] = [];
  // The fields retain CSV source order, independent of the caller's fixture order.
  for (const { channel, value } of look.levels) {
    const next = expected.get(channel)!;
    if (next === value) continue;
    const field = look.fields.get(channel)!;
    chunks.push(sheet.text.slice(cursor, field.start), (next * 100).toFixed(4));
    cursor = field.end;
  }
  const intended = chunks.join('') + sheet.text.slice(cursor);
  const copy = sheet.write(intended);
  const reopened = parse(copy);
  const check = reopened?.result.looks.find((l) => l.id === id);
  if (
    !check ||
    check.reason ||
    check.levels.length !== expected.size ||
    reopened?.sheet.text !== intended ||
    check.levels.some((l) => expected.get(l.channel) !== l.value)
  )
    throw Error('Intensity copy failed verification. Keep the original Eos file.');
  return copy;
}
