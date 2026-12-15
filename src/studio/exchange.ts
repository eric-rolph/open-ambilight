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
} satisfies Record<keyof Fixture, string>;
const keys = Object.keys(COLUMNS) as (keyof Fixture)[];
const optional = new Set<keyof Fixture>([
  'pixelFeed',
  'accessory',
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

export function exportCsv(fixtures: readonly Fixture[]): string {
  validateRig([...fixtures]);
  const columns = fixtures.some(f=>f.accessory) ? keys : keys.filter(k=>k!=='accessory');
  const rows = fixtures.map((f, i) =>
    [
      i + 1,
      ...columns.map((key) => {
        if (f.personality && key === 'profile') return cell('custom/' + f.profile);
        if (key === 'personality' || key === 'mvr' || key === 'framing' || key === 'accessory') return f[key] ? cell(JSON.stringify(f[key])) : '';
        return cell(f[key] ?? '');
      }),
    ].join(','),
  );
  const csv = '\uFEFF' + ['No.,' + columns.map(k=>COLUMNS[k]).join(','), ...rows, ''].join('\r\n');
  if (new TextEncoder().encode(csv).length > 16 * 1024 * 1024)
    throw Error('The patch sheet exceeds 16 MiB. Save a Studio show instead.');
  return csv;
}

/** VJ's offline call sheet. Times are nominal if the operator waits for GO. */
export function videoCallsCsv(s:Show) {
  const rows = s.cues.map((c,i)=>{
    const v = c.videoCall;
    return [i+1,c.name,+c.time.toFixed(6),v?'Take':'Hold',v?.deck??'',v?.column??'',v?.label??'',v?.compositionId??'',v?.deckId??'',v?.columnId??''].map(cell).join(',');
  });
  return 'Cue,Name,Time (s),Video,Deck,Column,Label,Composition ID,Deck ID,Column ID\r\n'+rows.join('\r\n')+'\r\n';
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
      number,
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
export function parseRows(text: string): string[][] {
  if (text.length > 16 * 1024 * 1024) throw new Error('The patch sheet exceeds 16 MiB.');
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
        if (rows.length > 8193) throw new Error('A patch sheet may contain up to 8,192 fixtures.');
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
  if (key === 'personality' || key === 'mvr' || key === 'framing' || key === 'accessory') {
    try {
      return JSON.parse(value);
    } catch {
      const field = key === 'mvr' ? 'MVR plot' : key === 'framing' ? 'framing' : key === 'accessory' ? 'lens accessory' : 'channel map';
      throw Error('Invalid ' + field + ' JSON in row ' + line + '.');
    }
  } else if (numbers.has(key)) {
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) && Number.isFinite(Number(value))) {
      return Number(value);
    }
  } else if (key === 'enabled') {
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
