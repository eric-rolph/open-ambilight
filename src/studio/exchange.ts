import { type Fixture, type Show, validateRig, validateShow } from './model';
import { cueDetails } from './paper';
import { cueDuration } from './transition';
import { planMarks } from './marks';
export { exportMvr, importMvr, importMvrForStudio, MvrImportError } from './mvr';

// Rig coordinates and dimensions are fractions of the venue, just like the plot.
// Keep the columns explicit so a new control can't silently leak into paperwork.
const COLUMNS = {
  name: 'Name',
  group: 'Group',
  kind: 'Kind',
  profile: 'Profile',
  ledCount: 'Pixels',
  dmxUniverse: 'Universe',
  dmxChannel: 'Channel',
  circuit: 'Circuit',
  watts: 'Watts',
  cable: 'Cable (m)',
  focus: 'Focus',
  pan: 'Pan (deg)',
  tilt: 'Tilt (deg)',
  enabled: 'Enabled',
  x: 'X',
  y: 'Y',
  depth: 'Depth',
  width: 'Width',
  height: 'Height',
  rotation: 'Rotation (deg)',
  outputTarget: 'Target',
  id: 'ID',
  zoom: 'Zoom (deg)',
  focusDistance: 'Lens focus (0-1)',
  gobo: 'Visual gobo',
  personality: 'Channel map (JSON)',
  optic: 'Strip optics',
  mvr: 'MVR plot (JSON)',
  iris: 'Iris diameter (0-1)',
  frost: 'Frost diffusion (0-1)',
  framing: 'Framing (JSON)',
  panRate: 'Pan rate (deg/s)',
  tiltRate: 'Tilt rate (deg/s)',
  settleSeconds: 'Settle time (s)',
  pixelFeed: 'Pixel feed',
  accessory: 'Lens accessory (JSON)',
  prismFit: 'Prism preview (JSON)',
  bladeFit: 'Blade calibration (JSON)',
  photometry: 'Open white photometry (JSON)',
  matchedPreview: 'Match preview to fixture',
  zoomRate: 'Zoom limit (deg/s)',
  strobe: 'Strobe (JSON)',
} satisfies Record<keyof Fixture, string>;
const keys = Object.keys(COLUMNS) as (keyof Fixture)[];
const optional = new Set<keyof Fixture>([
  'pixelFeed',
  'accessory',
  'prismFit',
  'bladeFit',
  'photometry',
  'matchedPreview',
  'zoomRate',
  'strobe',
  'zoom',
  'focusDistance',
  'gobo',
  'personality',
  'optic',
  'mvr',
  'iris',
  'frost',
  'framing',
  'panRate',
  'tiltRate',
  'settleSeconds',
]);
const numbers = new Set<keyof Fixture>([
  'panRate',
  'tiltRate',
  'settleSeconds',
  'zoomRate',
  'ledCount',
  'dmxUniverse',
  'dmxChannel',
  'watts',
  'cable',
  'pan',
  'tilt',
  'x',
  'y',
  'depth',
  'width',
  'height',
  'rotation',
  'zoom',
  'focusDistance',
  'iris',
  'frost',
]);

// Quoting alone doesn't stop a spreadsheet from evaluating a formula. Escape
// initial apostrophes too, so an exported literal "'=..." comes back intact.
const needsGuard = /^(?:'|\s*[=+\-@＝＋－＠]|\s*[\t\r\n])/u;
function cell(value: string | number | boolean): string {
  if (typeof value !== 'string') return String(value);
  return '"' + (needsGuard.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
}

const jsonColumns = {
  personality: 'channel map',
  mvr: 'MVR plot',
  framing: 'framing',
  accessory: 'lens accessory',
  prismFit: 'prism calibration',
  bladeFit: 'blade calibration',
  photometry: 'photometry',
  strobe: 'strobe',
};
const isJsonColumn = (key: keyof Fixture): key is keyof typeof jsonColumns => Object.hasOwn(jsonColumns, key);
export function exportCsv(fixtures: readonly Fixture[]): string {
  validateRig([...fixtures]);
  const columns = keys.filter((k) =>
    !['matchedPreview', 'zoomRate', 'accessory', 'prismFit', 'bladeFit', 'photometry', 'strobe'].includes(k) ||
    fixtures.some((f) => f[k] !== undefined),
  );
  const rows = fixtures.map((f, i) =>
    [
      i + 1,
      ...columns.map((key) => {
        if (f.personality && key === 'profile') return cell('custom/' + f.profile);
        if (isJsonColumn(key)) return f[key] ? cell(JSON.stringify(f[key])) : '';
        return cell(f[key] ?? '');
      }),
    ].join(','),
  );
  const csv = '\uFEFF' + ['No.,' + columns.map(k=>COLUMNS[k]).join(','), ...rows, ''].join('\r\n');
  if (new TextEncoder().encode(csv).length > 16 * 1024 * 1024)
    throw Error('The patch sheet exceeds 16 MiB. Save a Studio show instead.');
  return csv;
}

const callsHeader = 'Cue,Name,Time (s),Video,Deck,Column,Label,Composition ID,Deck ID,Column ID';
export function isCallsHeader(text: string) {
  const row = parseRows(text.replace(/^\ufeff/, '').split(/[\r\n]/, 1)[0])[0];
  return row?.length === 10 && row.join(',') === callsHeader;
}

/** Reconcile the complete call sheet by cue number, exact name and nominal time.
 * A single mistyped cue or incomplete set must never shift the rest of a show. */
export function reviewVideoCalls(s: Show, text: string) {
  const [head, ...rows] = parseRows(text.replace(/^\ufeff/, ''));
  if (!head || head.length !== 10 || head.join(',') !== callsHeader || rows.length !== s.cues.length)
    throw Error('Use the complete Studio call sheet with one row per lighting cue.');
  const unguard = (v: string) => (v.startsWith("'") && needsGuard.test(v.slice(1)) ? v.slice(1) : v);
  const seen = new Set<number>();
  const cues = s.cues.map((c) => ({ ...c }));
  for (const r of rows) {
    const [n, name, t, action, deck, column, label, compositionId, deckId, columnId] = r;
    const i = Number(n) - 1;
    const cue = cues[i];
    if (
      r.length !== 10 ||
      !cue ||
      !/^[1-9]\d*$/.test(n) ||
      seen.has(i) ||
      cue.name !== unguard(name) ||
      !/^\d+(\.\d+)?$/.test(t) ||
      Number(t) !== Number(cue.time.toFixed(6))
    )
      throw Error('Check the cue numbers, names and times against the open show.');
    seen.add(i);
    if (action === 'Hold' && r.slice(4).every((v) => !v)) delete cue.videoCall;
    else if (action === 'Take' && /^[1-9]\d*$/.test(column) && deck.trim() && label.trim()) {
      cue.videoCall = {
        compositionId,
        deckId,
        columnId,
        deck: unguard(deck),
        column: +column,
        label: unguard(label),
      };
    } else throw Error('Cue ' + n + ' needs a complete Take or a Hold with all six call fields empty.');
  }
  const show = validateShow({ ...s, cues });
  const describe = (c: Show['cues'][number]) =>
    c.videoCall
      ? [
          JSON.stringify(c.videoCall.deck),
          String(c.videoCall.column),
          JSON.stringify(c.videoCall.label),
          [c.videoCall.compositionId, c.videoCall.deckId, c.videoCall.columnId].join('/'),
        ].join(' · ')
      : 'Hold';
  const preview = cues.map((c, i) => ({
    number: i + 1,
    name: c.name,
    before: describe(s.cues[i]),
    after: describe(c),
  }));
  return {
    show,
    preview,
    rows: rows.length,
    changed: preview.filter((p) => p.before !== p.after).length,
    warnings: [
      'Call sheets are instructions for the operator. Verify column IDs and media against the original deck.',
    ],
  };
}

/** VJ's offline call sheet. Times are nominal if the operator waits for GO. */
export function videoCallsCsv(s: Show) {
  const rows = s.cues.map((c, i) => {
    const v = c.videoCall;
    return [
      i + 1,
      c.name,
      +c.time.toFixed(6),
      v ? 'Take' : 'Hold',
      v?.deck ?? '',
      v?.column ?? '',
      v?.label ?? '',
      v?.compositionId ?? '',
      v?.deckId ?? '',
      v?.columnId ?? '',
    ]
      .map(cell)
      .join(',');
  });
  return callsHeader + '\r\n' + rows.join('\r\n') + '\r\n';
}

/** Cue report for the stage manager. Fixture numbers refer to the patch sheet. */
export function exportCueCsv(show: Show): string {
  validateShow(show);
  const multipart = show.cues.some((cue) => cue.transition?.parts);
  const marks = planMarks(show);
  const ready = show.cues.map(() => 0);
  for (const mark of marks) if (mark.status === 'ready') ready[mark.target]++;
  const rows = cueDetails(show).map(({ number, start, length, cue, layers, palettes, focus, stackTrigger }) =>
    [
      show.name,
      cue.callNumber ?? number,
      cue.name,
      start,
      cue.time,
      length,
      cue.fade,
      show.bpm,
      show.master * 100,
      layers.join('\n'),
      palettes.map((colors) => colors.join(' ')).join('\n'),
      focus.join('\n'),
      ...(multipart
        ? [
            Number(cueDuration(cue).toFixed(6)),
            (cue.transition?.parts ?? [])
              .map((p) => '#' + p.number + ' ' + p.name + ' · ' + p.delay + ' s + ' + p.duration + ' s')
              .join('\n'),
          ]
        : []),
      ...(marks.length ? [ready[number - 1], Object.keys(cue.marks ?? {}).length - ready[number - 1]] : []),
      cue.notes,
      stackTrigger,
    ]
      .map(cell)
      .join(','),
  );
  const header =
    'Show,Cue,Look,Start,Start (s),Length (s),Fade (s),BPM,Master (%),Active layers,Palettes,Recorded focus (No. pan / tilt),' +
    (multipart ? 'Transition (s),Cue parts (delay + duration),' : '') +
    (marks.length ? 'Marks ready,Marks skipped,' : '') +
    'Notes,Live stack';
  return '\uFEFF' + [header, ...rows, ''].join('\r\n');
}

// RFC 4180, plus the tab and semicolon delimiters common in spreadsheet exports.
export function parseRows(text: string, kind: 'patch' | 'qualification' = 'patch'): string[][] {
  const sheet = kind === 'qualification';
  if (text.length > (sheet ? 32 : 16) * 1024 * 1024) throw new Error(sheet
    ? 'The qualification sheet exceeds 32 MiB.' : 'The patch sheet exceeds 16 MiB.');
  const separator = text.match(/[,;\t]/)?.[0] ?? ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  let closed = false;
  for (let i = 0; i <= text.length; ++i) {
    const ch = text[i];
    if (value.length > 128 * 1024 || row.length >= 64)
      throw new Error('An entry in the patch sheet is too long.');
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        value += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
        closed = true;
      } else if (ch === undefined) {
        throw new Error('A quoted field in the patch sheet was never closed.');
      } else {
        value += ch;
      }
    } else if (ch === separator || ch === '\r' || ch === '\n' || ch === undefined) {
      row.push(value);
      if (ch !== separator) {
        if (row.length > 1 || value.trim()) rows.push(row);
        if (sheet ? rows.length > 16385 : rows.length > 8193) throw new Error(sheet
          ? 'A qualification sheet may contain up to 16,384 spans.' : 'A patch sheet may contain up to 8,192 fixtures.');
        row = [];
        if (ch === '\r' && text[i + 1] === '\n') ++i;
      }
      value = '';
      closed = false;
    } else if (ch === '"' && !value && !closed) {
      quoted = true;
    } else {
      if (closed || ch === '"') throw new Error('Check the quotation marks in the patch sheet.');
      value += ch;
    }
  }
  return rows;
}

function parseCell(key: keyof Fixture, value: string, line: number) {
  if (isJsonColumn(key)) {
    try {
      return JSON.parse(value);
    } catch {
      const field = jsonColumns[key];
      throw Error('Invalid ' + field + ' JSON in row ' + line + '.');
    }
  } else if (numbers.has(key)) {
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) && Number.isFinite(Number(value))) {
      return Number(value);
    }
  } else if (key === 'enabled' || key === 'matchedPreview') {
    if (/^(true|yes|1)$/i.test(value.trim())) return true;
    if (/^(false|no|0)$/i.test(value.trim())) return false;
  } else {
    return value.startsWith("'") && needsGuard.test(value.slice(1)) ? value.slice(1) : value;
  }
  throw new Error('Invalid ' + COLUMNS[key] + ' in row ' + line + '.');
}

export function importCsv(text: string): Fixture[] {
  const [header, ...rows] = parseRows(text.replace(/^\uFEFF/, ''));
  if (!header || !rows.length) throw new Error('The patch sheet has no fixture rows.');
  const names = header.map((name) => name.trim().toLowerCase());
  if (new Set(names).size !== names.length) throw new Error('The patch sheet has duplicate column names.');
  const columns = keys.map((key) => {
    const index = names.indexOf(COLUMNS[key].toLowerCase());
    if (index === -1 && !optional.has(key))
      throw new Error('Missing column “' + COLUMNS[key] + '”. Start with the exported CSV.');
    return { key, index };
  });
  const fixtures = rows.map((row, i) => {
    if (row.length !== header.length) throw new Error('Check the number of columns in row ' + (i + 2) + '.');
    const f = Object.fromEntries(
      columns
        .filter(({ key, index }) => !optional.has(key) || row[index]?.trim())
        .map(({ key, index }) => [key, parseCell(key, row[index], i + 2)]),
    ) as unknown as Fixture;
    // Never silently fall back to a generic profile if a spreadsheet drops the channel map.
    if (f.profile.startsWith('custom/') !== !!f.personality)
      throw Error('Profile and channel map do not match in row ' + (i + 2) + '.');
    if (f.personality) f.profile = f.profile.slice(7) as Fixture['profile'];
    return f;
  });
  validateRig(fixtures);
  return fixtures;
}
