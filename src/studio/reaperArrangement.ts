type Guard = [string, unknown];
type Tokens = (string | number)[];

const trackFields = new Set(['NAME', 'TRACKID', 'VOLPAN', 'MUTESOLO', 'MAINSEND', 'AUXRECV']);
const itemFields = new Set([
  'TAKE', // Delimits alternate takes. The SEL token determines which one plays.
  'IGUID',
  'GUID',
  'POSITION',
  'LENGTH',
  'SOFFS',
  'PLAYRATE',
  'VOLPAN',
  'NAME',
  'MUTE',
]);

function value(token: string) {
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(token)) {
    const n = Number(token);
    if (Number.isFinite(n)) return Number(n.toFixed(9));
  }
  return token;
}

function text(tail: string) {
  const quote = tail[0];
  if (quote === '"' || quote === "'" || quote === '\x60') {
    const end = tail.indexOf(quote, 1);
    if (end < 0) throw Error('REAPER · Unclosed arrangement field.');
    return tail.slice(1, end);
  }
  return tail.split(/[ \t]/, 1)[0];
}

// Called after reaperTimeline validates the project tree. Keep comparisons
// separate from marker edits. Guard labels never contain names or paths.
export function reaperGuards(bytes: Uint8Array): Guard[] {
  if (!bytes.length || bytes.length > 16 * 1024 * 1024) throw Error('REAPER · Check project size.');
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const stack: string[] = [];
  const rows = new Map<string, Tokens[]>();
  let track = 0,
    item = 0,
    prefix = '',
    offset = 0;
  let entries = 0;
  function add(label: string, args: Tokens) {
    if (++entries > 150000 || rows.size > 50000) throw Error('REAPER · Too many arrangement records.');
    const id = 'Settings / ' + label;
    if (!rows.has(id)) rows.set(id, []);
    rows.get(id)!.push(args);
  }
  for (const row of raw.matchAll(/[^\r\n]+/g)) {
    const line = row[0].trim();
    if (!line) continue;
    if (line === '>') {
      stack.pop();
      continue;
    }
    const key = line.split(/[ \t]/, 1)[0];
    const tail = line.slice(key.length).trim();
    const depth = stack.length;
    if (key.startsWith('<')) {
      if (depth === 1 && key === '<TRACK') {
        item = 0;
        prefix = 'Track ' + ++track;
        add(prefix + ' identity', [text(tail)]);
      }
      if (depth === 2 && stack[1] === '<TRACK' && key === '<ITEM') {
        if (++item > 50000) throw Error('REAPER · Too many items.');
        add(prefix + ' / Item ' + item, []);
      }
      if (depth >= 128) throw Error('REAPER · Too many nested chunks.');
      stack.push(key === '<SOURCE' && tail === 'WAVE' ? 'wave' : key);
      continue;
    }
    if (depth === 1) {
      if (key === 'PROJOFFS') offset = Number(tail.split(/[ \t]/, 1)[0]);
      if (key === 'TEMPO') add('Tempo and meter', tail.split(/[ \t]+/, 3).map(value));
    } else if (depth === 2 && stack[1] === '<TEMPOENVEX' && key === 'PT') {
      add('Tempo map', tail.split(/[ \t]+/, 4).map(value));
    } else if (stack[1] === '<TRACK') {
      if (depth === 2 && trackFields.has(key)) {
        const args = key === 'NAME' ? [text(tail)] : tail.split(/[ \t]+/).map(value);
        add(prefix + ' / ' + key, args);
      } else if (stack[2] === '<ITEM') {
        const label = prefix + ' / Item ' + item;
        if (depth === 3 && itemFields.has(key)) {
          add(label, [key, ...(key === 'NAME' ? [text(tail)] : tail.split(/[ \t]+/).map(value))]);
        } else if (depth === 4 && stack[3] === 'wave' && key === 'FILE') {
          add(label + ' / WAVE', [text(tail)]);
        }
      }
    }
  }
  add('Ruler offset', [Number(offset.toFixed(9))]);
  // Marker rows use array-shaped field previews in the native panel. Keep
  // private values opaque to both the UI preview and exported reports.
  return Array.from(rows, ([id, records]): Guard => [id, { records }]);
}
