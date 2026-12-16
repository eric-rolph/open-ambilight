import { records, scanDesk, spreadsheet, type Cell } from './deskExchange';
import { scanEosLevels } from './eosLevels';
import { scanEosTargets } from './eosTargets';

type Row = [string, unknown];

// Use only bounded numeric fields in display keys. Raw values, including the
// exact spelling of IDs, remain in the payload checked independently below.
function identity(section: string, header: Map<string, number>, row: Cell[]) {
  const get = (key: string) => row[header.get(key)!]?.text ?? '';
  const id = (s: string) => /^\d{1,9}(?:\.\d{1,4})?$/.test(s);
  const channel = get('CHANNEL');
  if (section === 'CHANNELS') return id(channel) ? 'Patch / Channel ' + channel : '';
  const type = get('TARGET_TYPE'),
    list = get('TARGET_LIST_NUMBER'),
    target = get('TARGET_ID'),
    part = get(section === 'LEVELS' ? 'TARGET_PART_NUMBER' : 'PART_NUMBER');
  if (!id(type) || !id(target) || (list && !id(list)) || (part && !id(part))) return '';
  const kind = type === '1' ? 'Cue' : type === '2' ? 'Sub' : type === '4' ? 'Preset' : 'Type ' + type;
  const key = kind + ' ' + (list ? list + '/' : '') + target + (part ? ' / Part ' + part : '');
  if (section === 'TARGETS') return key;
  const parameter = get('PARAMETER_TYPE');
  return id(channel) && id(parameter)
    ? key + ' / Channel ' + channel + ' / Parameter ' + parameter
    : '';
}

/** Retain every CSV record. Key known rows by their desk identity so a move
 * reports a reorder instead of appearing to replace every subsequent cue. */
export function eosInventory(bytes: Uint8Array) {
  if (!scanEosTargets(bytes) && !scanEosLevels(bytes)?.looks.length && !scanDesk(bytes).rows)
    throw Error('Export Eos targets, levels or patch.');
  const text = spreadsheet(bytes).text;
  const rows: Row[] = [],
    order: string[] = [],
    notes: string[] = [];
  const seen = new Map<string, number>();
  let section = '',
    columns: string[] | undefined,
    duplicates = 0;
  const header = new Map<string, number>();
  for (const row of records(text)) {
    if (rows.length >= 100000) throw Error('Split the CSV into at most 100,000 records.');
    const values = row.map((cell) =>
      cell.quoted
        ? text.slice(cell.fieldStart + 1, cell.fieldEnd - 1).replaceAll('""', '"')
        : text.slice(cell.fieldStart, cell.fieldEnd),
    );
    const marker = row.some((c, i) => i && c.text)
      ? null
      : /^(START|END)_([A-Z][A-Z0-9_]*)$/.exec(row[0].text.toUpperCase());
    if (marker) {
      section = marker[1] === 'START' && ['TARGETS', 'CHANNELS', 'LEVELS'].includes(marker[2])
        ? marker[2]
        : '';
      columns = undefined;
      header.clear();
    } else if (section && !columns) {
      columns = row.map((c) => c.text.toUpperCase());
      for (const [i, field] of columns.entries()) {
        if (!field) continue;
        if (header.has(field)) {
          // Preserve this section by row when headings are ambiguous.
          section = '';
          break;
        }
        header.set(field, i);
      }
    } else if (section && columns) {
      const key = identity(section, header, row);
      if (key) {
        const occurrence = (seen.get(key) ?? 0) + 1;
        seen.set(key, occurrence);
        if (occurrence > 1) duplicates++;
        const name = occurrence === 1 ? key : key + ' / Record ' + occurrence;
        order.push(name);
        // Preserve unknown, repeated blank and excess columns by position.
        // A bounded caption prevents large headers multiplying across rows.
        const fields = values.map((v, i) => [columns![i]?.slice(0, 48) || '#' + (i + 1), v]);
        rows.push([name, fields]);
        continue;
      }
    }
    rows.push(['Record ' + (rows.length + 1), values]);
  }
  if (duplicates)
    notes.push(duplicates + ' repeated Eos identities compared in their original occurrence order.');
  const guards: Row[] = [['Eos record order and membership', order]];
  return { rows, guards, notes };
}
