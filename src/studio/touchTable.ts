import { validateCueStack, type Show } from './model';
import type { Review, Changes } from './fileExchange';
import { guardProtectedTracking } from './trackingCommands';

const fields = [
  'cue_id',
  'cue',
  'cue_name',
  'start_s',
  'fade_s',
  'video_call',
  'video_deck',
  'video_column',
  'video_label',
];
const reserved = /^(?:'|\s*[=+\-@＝＋－＠])/u;
const control = /[\u0000-\u001f\u007f\u0085\u2028\u2029\ufeff\ud800-\udfff]/u;
const limit = 4 * 1024 * 1024;
const decimal = /^\d{1,9}(?:\.\d{1,9})?$/;
// Keep sub-microsecond values in decimal notation, even below 1e-6.
const seconds = (v: number) => v.toFixed(9).replace(/\.?0+$/, '');
const safe = (v: string) => {
  if (control.test(v)) throw Error('Use single-line table cells without tabs or control characters.');
  return reserved.test(v) ? "'" + v : v;
};
function readText(v: string) {
  if (v.startsWith("'") && reserved.test(v.slice(1))) return v.slice(1);
  if (reserved.test(v)) throw Error('Prefix formula-like identifiers and cue labels with an apostrophe.');
  return v;
}
function record(c: Show['cues'][number], i: number) {
  const call = c.videoCall;
  return [
    safe(c.id),
    String(i + 1),
    safe(c.name),
    seconds(c.time),
    seconds(c.fade),
    call ? 'Take' : 'Hold',
    safe(call?.deck ?? ''),
    call ? String(call.column) : '',
    safe(call?.label ?? ''),
  ];
}
function read(s: Show | undefined, bytes: Uint8Array) {
  if (!bytes.length || bytes.length > limit) throw Error('Use a TouchDesigner cue table up to 4 MiB.');
  const bom = bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191;
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const end = text.endsWith(newline);
  // Limit split counts before building an array from an untrusted table.
  const max = s?.cues.length ?? 512;
  const lines = (end ? text.slice(0, -newline.length) : text).split(newline, max + 2);
  if (s && lines.length !== s.cues.length + 1) throw Error('Include the header and one row per Studio cue.');
  if (!s && (lines.length < 2 || lines.length > max + 1))
    throw Error('Include a header and 1–512 cue rows.');
  const header = lines[0].split('\t', 129);
  if (
    header.length > 128 ||
    header.some((v) => !v.trim() || control.test(v)) ||
    new Set(header).size !== header.length ||
    fields.slice(0, 4).some((k) => !header.includes(k))
  )
    throw Error(
      'Use unique column names and include cue_id, cue, cue_name and start_s. Start from a Studio TSV.',
    );
  const columns = fields.map((f) => header.indexOf(f));
  const seen = new Set<number>();
  const ids = new Set<string>();
  const byCue: string[][] = [];
  let different = 0;
  const rows = lines.slice(1).map((line, n) => {
    const cells = line.split('\t', header.length + 1);
    if (cells.length !== header.length || cells.some((v) => control.test(v)))
      throw Error('Check tabs, line endings and column count in row ' + (n + 2) + '.');
    const [rawId, ordinal, name, time] = columns.map((k) => cells[k]);
    const id = readText(rawId);
    const i = Number(ordinal) - 1;
    if (
      !/^[1-9]\d*$/.test(ordinal) ||
      i >= lines.length - 1 ||
      !id.trim() || id.length > 128 ||
      (s && s.cues[i].id !== id) ||
      seen.has(i) ||
      ids.has(id)
    )
      throw Error(
        'Check cue_id and cue number in row ' + (n + 2) + '. ' +
        (s ? 'Use every cue from this show exactly once.' : 'Use unique IDs and consecutive numbers starting at 1.'),
      );
    seen.add(i);
    ids.add(id);
    const label = readText(name);
    if (!label.trim() || label.length > 256)
      throw Error('Use a cue name of 1–256 characters for cue ' + ordinal + '.');
    if (!decimal.test(time))
      throw Error('Use seconds with up to nine decimal places for cue ' + ordinal + '.');
    if (s) {
      const expected = record(s.cues[i], i);
      if (columns.some((c, j) => j >= 4 && c >= 0 && cells[c] !== expected[j])) different++;
    }
    byCue[i] = cells;
    return cells;
  });
  return {
    bom,
    raw: lines[0],
    rows,
    byCue,
    newline,
    end,
    columns,
    different,
    extra: header.filter((k) => !fields.includes(k)).length,
  };
}
type Table = ReturnType<typeof read>;

/** A TSV has no show duration. Validate against Studio's 24-hour ceiling
 * and fade limits in cue order. Preserve all column values for comparison. */
export function returnTable(bytes: Uint8Array): Array<[string, unknown]> {
  const { raw, columns, byCue, rows } = read(undefined, bytes);
  let previous = -1;
  for (const cells of byCue) {
    const start = Number(cells[columns[3]]);
    if ((previous === -1 && start !== 0) || start <= previous || start >= 86400)
      throw Error('Cue starts must increase from zero and stay within 24 hours.');
    previous = start;
    if (columns[4] >= 0) {
      const fade = cells[columns[4]];
      if (!decimal.test(fade) || Number(fade) > 120)
        throw Error('Use fade_s values from 0 through 120 seconds.');
    }
  }
  return [['Columns', raw], ...rows.map((row): [string, string] =>
    ['Cue ' + row[columns[1]], row.join('\t')])];
}

function review(s: Show, t: Table): Changes {
  const preview: Changes['preview'] = [];
  let changed = 0;
  const cues = s.cues.map((c, i) => {
    const fields = t.byCue[i];
    const name = readText(fields[t.columns[2]]);
    const time = Number(fields[t.columns[3]]);
    const same = Number(seconds(c.time)) === time;
    preview.push({
      number: i + 1,
      name: c.name,
      fileName: name,
      fileTime: time,
      before: seconds(c.time) + ' s',
      after: seconds(time) + ' s',
    });
    if (same && c.name === name) return c;
    changed++;
    return { ...c, name, time: same ? c.time : time };
  });
  const show = { ...s, cues };
  validateCueStack(show);
  return { show, preview, rows: cues.length, changed, warnings: [] };
}

export function exportTable(s: Show): Uint8Array {
  const content = [fields, ...s.cues.map(record)].map((r) => r.join('\t')).join('\n') + '\n';
  const bytes = new TextEncoder().encode(content);
  if (review(s, read(s, bytes)).changed) throw Error('The cue table could not represent this show.');
  return bytes;
}
function save(s: Show, t: Table) {
  const rows = t.rows.map((row) => {
    const c = s.cues[Number(row[t.columns[1]]) - 1];
    const copy = [...row];
    const n = t.columns[2],
      time = t.columns[3];
    if (readText(copy[n]) !== c.name) copy[n] = safe(c.name);
    if (Number(copy[time]) !== Number(seconds(c.time))) copy[time] = seconds(c.time);
    return copy.join('\t');
  });
  const bytes = new TextEncoder().encode(
    (t.bom ? '\ufeff' : '') + [t.raw, ...rows].join(t.newline) + (t.end ? t.newline : ''),
  );
  if (review(s, read(s, bytes)).changed)
    throw Error('The revised cue table did not reopen with matching names and times.');
  return bytes;
}

export function inspectTable(s: Show, bytes: Uint8Array): Review {
  const t = read(s, bytes);
  const warnings = [
    'Only cue names and start times transfer. Fade, video and custom columns remain in the copy. Open TSV as a table, never as a script.',
  ];
  if (t.different)
    warnings.push(
      t.different +
        ' rows have different fade or video references. Export a fresh table to refresh those fields.',
    );
  return {
    title: 'TouchDesigner · Table DAT',
    info: t.rows.length + ' cues · ' + t.extra + ' custom columns',
    timing: true,
    table: true,
    warnings,
    compare: () => review(s, t),
    copy: (_, source = s) => {
      guardProtectedTracking(s, source);
      return save(source, t);
    },
    copyLabel: 'Write names and times to TSV',
  };
}
