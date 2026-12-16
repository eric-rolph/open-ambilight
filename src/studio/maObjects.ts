import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom';
import type { Changes } from './fileExchange';
import { type Show, validateCueStack } from './model';

// grandMA3 pool object exports, never a native show restore. Use the original
// text as a template. Command bodies, references and GUIDs are opaque data.
const fail = (s: string): never => {
  throw Error('grandMA3 · ' + s);
};
const elements = (el: Element, tag?: string) =>
  Array.from(el.childNodes).filter(
    (v): v is Element => v.nodeType === 1 && (!tag || (v.nodeName === tag && !(v as Element).namespaceURI)),
  );
const label = (el: Element) => (el.getAttribute('Name') ?? '').trim().slice(0, 80);
const validName = (s: string) =>
  s.length <= 256 && s.trim() && !/[\x00-\x1f\u0085\u2028\u2029\ud800-\udfff\ufffe\uffff]/u.test(s);
const limit = 16 * 1024 * 1024;
type Label = { number: number; value: string; fields: Element[] };
type Event = { field: Element; at: number; destination?: string };
type Track = { name: string; count: number; events: Event[]; origin: number; end: number; target: string };
type Parsed = { raw: string; object: Element; warnings: string[] } & (
  | { kind: 'sequence'; tracks: { name: string; count: number }[]; labels: Label[] }
  | { kind: 'timecode'; tracks: Track[] }
);

function sequence(obj: Element, raw: string, warnings: string[]): Parsed {
  const labels: Label[] = [];
  const seen = new Set<number>();
  let skipped = 0, blank = 0;
  for (const cue of elements(obj, 'Cue')) {
    const no = cue.getAttribute('No')?.trim();
    if (!no || /^0+(?:\.0+)?$/.test(no)) continue; // OffCue and CueZero
    const value = cue.getAttribute('Name') ?? '';
    if (!/^\d{1,9}(?:\.0{1,3})?$/.test(no)) {
      skipped++;
      continue;
    }
    const number = Number(no);
    if (seen.has(number)) fail('Duplicate cue number ' + number + '.');
    seen.add(number);
    if (value && !validName(value)) {
      skipped++;
      continue;
    }
    // onPC omits Name on empty cues and their default part. Independent
    // parts stay untouched, even on an otherwise empty template.
    const parts = elements(cue, 'Part');
    if (!value) blank++;
    const mirrors = parts.filter((p) => value ? p.getAttribute('Name') === value : parts.length === 1 && !p.getAttribute('Name'));
    labels.push({ number, value, fields: [cue, ...mirrors] });
  }
  if (!labels.length || labels.length > 8192) fail('Choose 1–8,192 positive integer cues.');
  if (blank) warnings.push(blank + ' blank cue labels keep Studio names on import. A copy fills them by cue number.');
  if (obj.getElementsByTagName('Phaser').length)
    warnings.push('Sequence import can change stored fixture values. For label changes use Native projects with the original SHOW and sequence XML to prepare label text for an offline copy.');
  warnings.push(
    'Labels only. Cue No. 1 maps to Studio cue 1. A copy updates matching part labels too. Check external name references separately.',
  );
  if (skipped)
    warnings.push('Preserved without matching · ' + skipped + ' fractional or unsupported cues.');
  return {
    kind: 'sequence',
    object: obj,
    raw,
    warnings,
    labels,
    tracks: [{ name: label(obj) || 'Sequence', count: labels.length }],
  };
}

// Work in integer milliseconds. Example MA clocks include both 2.000 and
// 1h04m00.033. A timecode slot or a frame readout is not an event timestamp.
function clock(text: string | null): number {
  const m = text?.match(/^(?:(\d{1,3})d)?(?:(\d{1,4})h)?(?:(\d{1,5})m)?(\d{1,8})(?:\.(\d{1,3}))?$/);
  if (
    !m ||
    (m[1] && Number(m[2]) >= 24) ||
    ((m[1] || m[2]) && Number(m[3]) >= 60) ||
    ((m[1] || m[2] || m[3]) && Number(m[4]) >= 60)
  )
    return NaN;
  return (
    ((+(m[1] || 0) * 24 + +(m[2] || 0)) * 3600 + +(m[3] || 0) * 60 + +m[4]) * 1000 +
    +(m[5] || '0').padEnd(3, '0')
  );
}
function stamp(ms: number, previous: string) {
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
  if (previous.includes('d') || ms >= 86400000)
    return (
      Math.floor(ms / 86400000) +
      'd' +
      two((ms / 3600000) % 24) +
      'h' +
      two((ms / 60000) % 60) +
      'm' +
      ((ms % 60000) / 1000).toFixed(3).padStart(6, '0')
    );
  if (previous.includes('h') || ms >= 3600000)
    return (
      Math.floor(ms / 3600000) +
      'h' +
      two((ms / 60000) % 60) +
      'm' +
      ((ms % 60000) / 1000).toFixed(3).padStart(6, '0')
    );
  if (previous.includes('m'))
    return Math.floor(ms / 60000) + 'm' + ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
  return (ms / 1000).toFixed(3);
}
function offset(el: Element) {
  return Array.from(el.attributes).some(
    (a) => /offset|^start(?:time)?$|^time$/i.test(a.name) && clock(a.value) !== 0,
  );
}
function lane(obj: Element, group: Element, track: Element) {
  const target = track.getAttribute('Target') ?? '';
  if (!/^ShowData\.DataPools\..+\.Sequences\..+$/.test(target) || offset(group) || offset(track)) return;
  const ranges = elements(track, 'TimeRange');
  if (ranges.length !== 1) return;
  const range = ranges[0];
  // Event time is relative to the start of its range. Unknown range
  // attributes could change the clock, so require the verified layout.
  if (
    offset(range) ||
    Array.from(range.attributes).some(
      (a) => !/^(Guid|Name|Note|Play|Rec|Duration|Time|Start|StartTime|Offset)$/.test(a.name),
    )
  )
    return;
  const lanes = elements(range, 'CmdSubTrack');
  if (lanes.length !== 1 || offset(lanes[0])) return;
  const duration = range.getAttribute('Duration');
  const end = Math.min(
    clock(obj.getAttribute('Duration')),
    duration === null || duration === 'To End' ? Infinity : clock(duration),
  );
  if (!Number.isFinite(end) || end <= 0) return;
  const events: Event[] = [];
  for (const field of elements(lanes[0], 'CmdEvent')) {
    const at = clock(field.getAttribute('Time'));
    if (!Number.isFinite(at) || at > end) return;
    const cmd = elements(field, 'RealtimeCmd');
    const dest = field.getAttribute('CueDestination') ?? '';
    const exact =
      field.getAttribute('Name') === 'Goto' &&
      cmd.length === 1 &&
      cmd[0].getAttribute('Type') === 'Key' &&
      cmd[0].getAttribute('ExecToken') === 'Goto' &&
      cmd[0].getAttribute('Status') === 'On' &&
      validName(dest);
    events.push({ field, at, destination: exact ? dest : undefined });
  }
  events.sort((a, b) => a.at - b.at);
  const count = events.filter((e) => e.destination).length;
  if (!count) return;
  return { name: label(track) || target.slice(-80), events, count, end, target };
}

function timecode(obj: Element, raw: string, warnings: string[]): Parsed {
  if (offset(obj)) fail('Use a timecode object without a slot or timeline offset.');
  const tracks: Track[] = [];
  let skipped = 0,
    number = 0,
    total = 0;
  for (const group of elements(obj, 'TrackGroup'))
    for (const track of elements(group, 'Track')) {
      if (++number > 512) fail('Choose up to 512 sequence tracks.');
      const data = lane(obj, group, track);
      if (!data) {
        skipped++;
        continue;
      }
      const name = number + ' · ' + data.name;
      total += data.events.length;
      if (total > 16384) fail('Use up to 16,384 command events.');
      tracks.push({ ...data, name: name + ' · absolute', origin: 0 });
      const first = data.events[0].at;
      if (first > 0)
        tracks.push({ ...data, name: name + ' · first event = 0 s (' + first / 1000 + ' s)', origin: first });
    }
  if (!tracks.length)
    fail(
      'Choose a sequence track with named Goto events and one zero-based time range. Go+ cannot identify a specific cue.',
    );
  warnings.push(
    'Only named Goto events match, by exact cue label. Copies use millisecond times. Check the selected clock, slot, target and each destination on the desk.',
  );
  if (skipped)
    warnings.push(
      'Tracks preserved without timing edits · ' +
        skipped +
        ' with unsupported clocks, ranges, commands or targets.',
    );
  return { kind: 'timecode', raw, object: obj, warnings, tracks };
}

/** @internal Shared by single-object exchange and the stricter paired XML reader. */
export function parseMaObjectXml(bytes: Uint8Array): Parsed | undefined {
  if (!bytes.length || bytes.length > limit) fail('Use a non-empty XML export up to 16 MiB.');
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (!/<GMA3[\s/>]/.test(raw)) return;
  const xml = raw.slice(raw.startsWith('\uFEFF') ? 1 : 0);
  const declared = xml.match(/^<\?xml\s+[^?]*encoding\s*=\s*["']([^"']+)["']/i)?.[1];
  if ((declared && !/^utf-?8$/i.test(declared)) || /<!\s*(?:ENTITY|DOCTYPE)|\x00/i.test(xml))
    fail('Use UTF-8 XML without DTDs or custom entities.');
  let tags = 0;
  for (const c of xml) if (c === '<' && ++tags > 200000) fail('Too many XML tags.');
  const root = new DOMParser({ locator: true, onError: onWarningStopParsing }).parseFromString(
    xml,
    'application/xml',
  ).documentElement;
  if (!root || root.nodeName !== 'GMA3') return;
  if (root.namespaceURI || !/^[12](?:\.\d+){3}$/.test(root.getAttribute('DataVersion') ?? ''))
    fail('Choose a grandMA3 1.x or 2.x object export.');
  const objects = elements(root).filter(
    (el) => !el.namespaceURI && ['Sequence', 'Timecode'].includes(el.nodeName),
  );
  if (objects.length !== 1) fail('Export one Sequence or Timecode pool object at a time.');
  const warnings = [
    'Studio never runs console commands. The XML copy retains original programming and commands. Inspect trusted copies offline before use.',
  ];
  return (objects[0].nodeName === 'Sequence' ? sequence : timecode)(objects[0], raw, warnings);
}

export function scanMaObjects(bytes: Uint8Array) {
  const data = parseMaObjectXml(bytes);
  if (!data) return;
  const tracks = data.tracks.map(({ name, count }) => ({ name, count }));
  const count =
    data.kind === 'sequence'
      ? data.labels.length
      : data.tracks.reduce((n, t) => n + (t.origin === 0 ? t.count : 0), 0);
  return { kind: data.kind, count, tracks, warnings: data.warnings };
}

function match(show: Show, bytes: Uint8Array, track?: string) {
  const data = parseMaObjectXml(bytes) ?? fail('Choose a grandMA3 object XML.');
  const index = track === undefined ? 0 : data.tracks.findIndex((t) => t.name === track);
  if (index < 0) fail('Choose a track from this file.');
  const warnings: string[] = [];
  if (data.kind === 'sequence') {
    const records = data.labels.filter((l) => l.number <= show.cues.length);
    if (!records.length) fail('No matching cue numbers in Studio.');
    if (records.length !== data.labels.length)
      warnings.push('Unmatched cue numbers remain in XML · ' + (data.labels.length - records.length));
    return { kind: data.kind, raw: data.raw, warnings, records };
  }
  const selected = data.tracks[index];
  const names = new Map<string, number>();
  show.cues.forEach((c, i) => names.set(c.name, names.has(c.name) ? -1 : i));
  const matches = new Map<number, Event>();
  for (const event of selected.events) {
    if (!event.destination) continue;
    const i = names.get(event.destination);
    if (i === undefined) continue;
    if (i < 0 || matches.has(i))
      fail('Resolve repeated Goto destinations or Studio cue names before exchange.');
    matches.set(i, event);
  }
  if (!matches.size) fail('No exact Goto destinations match Studio cue names.');
  const other = selected.events.length - selected.count;
  if (other) warnings.push('Go+ and other command events preserved without matching · ' + other);
  if (selected.count !== matches.size)
    warnings.push('Unmatched Goto destinations stay unchanged · ' + (selected.count - matches.size));
  return { kind: data.kind, raw: data.raw, warnings, selected, matches };
}

export function reviewMaObjects(show: Show, bytes: Uint8Array, track?: string): Changes {
  const data = match(show, bytes, track);
  const cues = [...show.cues];
  const preview: Changes['preview'] = [];
  let changed = 0;
  if (data.kind === 'sequence') {
    for (const { number, value } of data.records) {
      const c = cues[number - 1];
      preview.push({ number, name: 'Cue ' + number, before: c.name, after: value || c.name });
      if (!value) continue;
      if (c.name === value) continue;
      cues[number - 1] = { ...c, name: value };
      changed++;
    }
  } else {
    for (const [i, event] of data.matches) {
      const c = cues[i];
      const ms = event.at - data.selected.origin;
      if (!i && ms !== 0)
        fail('Studio cue 1 must start at zero. Check the first-event clock or the cue mapping.');
      const time = ms / 1000;
      if (time >= show.duration) fail('A Goto time exceeds this show. Check the selected clock or duration.');
      const same = ms === Math.round(c.time * 1000);
      preview.push({
        number: i + 1,
        name: c.name,
        before: c.time + ' s',
        after: time + ' s',
        fileTime: time,
      });
      if (same) continue;
      cues[i] = { ...c, time };
      changed++;
    }
  }
  const next = { ...show, cues };
  validateCueStack(next);
  return { show: next, rows: preview.length, changed, preview, warnings: data.warnings };
}

function escaped(name: string) {
  if (!validName(name)) fail('Use single-line labels up to 256 characters.');
  return name
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/** @internal Only edit parsed attributes and add omitted default labels. */
export function maXmlCopy(raw: string) {
  // xmldom reports the opening quote. Translate normalized line numbers
  // back to the source, retaining its BOM, line endings and entity spelling.
  const lines = [raw.startsWith('\uFEFF') ? 1 : 0];
  for (const m of raw.matchAll(/\r[\n\u0085]|[\r\n\u0085\u2028\u2029]/g)) {
    if (lines.length > 1000000) fail('Too many XML lines.');
    lines.push(m.index + m[0].length);
  }
  const edits: { start: number; end: number; text: string }[] = [];
  let projected = raw.length;
  function replace(el: Element, key: string, text: string) {
    const attr = el.getAttributeNode(key);
    if (!attr) {
      if (key !== 'Name' || !['Cue', 'Part'].includes(el.nodeName)) fail('Missing XML attribute.');
      const at = lines[(el.lineNumber ?? 0) - 1] + (el.columnNumber ?? 0) - 1;
      const start = at + el.nodeName.length + 1;
      if (!Number.isInteger(at) || raw.slice(at, start) !== '<' + el.nodeName || !/[\s/>]/.test(raw[start]))
        fail('Cannot verify the original label position.');
      const insert = ' Name="' + text + '"';
      projected += insert.length;
      if (projected > limit) fail('The edited XML exceeds the size limit.');
      edits.push({start, end:start, text:insert});
      return;
    }
    const start = lines[(attr.lineNumber ?? 0) - 1] + (attr.columnNumber ?? 0);
    const quote = raw[start - 1];
    const end = raw.indexOf(quote, start);
    if ((quote !== "'" && quote !== '"') || end < start || raw.slice(start, end).includes('<'))
      fail('Cannot verify the original XML field.');
    projected += text.length - (end - start);
    if (projected > limit) fail('The edited XML exceeds the 16 MiB limit.');
    edits.push({ start, end, text });
  }
  function finish() {
    let cursor = 0;
    const parts: string[] = [];
    for (const edit of edits.sort((a, b) => a.start - b.start)) {
      if (edit.start < cursor) fail('Overlapping XML edits.');
      parts.push(raw.slice(cursor, edit.start), edit.text);
      cursor = edit.end;
    }
    parts.push(raw.slice(cursor));
    const out = new TextEncoder().encode(parts.join(''));
    if (out.length > limit) fail('The edited XML exceeds the 16 MiB limit.');
    return out;
  }
  return {
    label(record: Label, name: string) {
      if (name !== record.value) for (const field of record.fields) replace(field, 'Name', escaped(name));
    },
    destination(event: Event, name: string) {
      if (name !== event.destination) replace(event.field, 'CueDestination', escaped(name));
    },
    timing(selected: Track, matches: Map<number, Event>, show: Show) {
      const proposed = new Map<Event, number>();
      const { events, origin, end } = selected;
      for (const [i, event] of matches) {
        const at = origin + Math.round(show.cues[i].time * 1000);
        if (at > end) fail('A Studio cue exceeds the exported time range.');
        if (at === event.at) continue;
        if (i === 0 || (origin && event === events[0]))
          fail('Choose a clock that aligns the first Studio cue at zero without moving the origin.');
        proposed.set(event, at);
        replace(event.field, 'Time', stamp(at, event.field.getAttribute('Time')!));
      }
      // Preserve event order and all existing ties, including skipped commands.
      for (let i = 1; i < events.length; i++) {
        const a = events[i - 1],
          b = events[i];
        const x = proposed.get(a) ?? a.at,
          y = proposed.get(b) ?? b.at;
        if (x > y || (x === y) !== (a.at === b.at))
          fail('Moving a Goto would cross, split or collide with another command event.');
      }
    },
    finish,
  };
}

export function saveMaObjects(show: Show, bytes: Uint8Array, track?: string): Uint8Array {
  validateCueStack(show);
  const data = match(show, bytes, track);
  const writer = maXmlCopy(data.raw);
  if (data.kind === 'sequence') {
    for (const record of data.records) writer.label(record, show.cues[record.number - 1].name);
  } else writer.timing(data.selected, data.matches, show);
  const out = writer.finish();
  const check = reviewMaObjects(show, out, track);
  if (check.changed || check.rows !== (data.kind === 'sequence' ? data.records.length : data.matches.size))
    fail('Copy verification failed.');
  return out;
}
