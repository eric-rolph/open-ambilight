import { validateCueStack, type Show } from './model';

// Read only the event boundaries, tempo map, names and cue points. Never
// dispatch messages or reinterpret a sequencer's private payload.
const limit = 16 * 1024 * 1024;
const maxTracks = 1024;
const maxMarkers = 8192;
const addTrack = 'New cue track';
const trackTitle = 'Studio cues';
const fail = (reason: string): never => {
  throw Error('MIDI · ' + reason);
};
const encoder = new TextEncoder();
const unicode = new TextDecoder('utf-8', { fatal: true });
const latin = new TextDecoder('windows-1252');
const tag = /^\[OA ([1-9]\d*)\](?: |$)/;
const id = (b: Uint8Array, i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
type Point = { name: string; tick: number; start: number; end: number };
type Track = { from: number; end: number; name: string; points: Point[] };
type Tempo = { tick: number; us: number };
type EventReader = (
  tick: number,
  delta: number,
  start: number,
  status: number,
  meta: number,
  data: number,
  end: number,
) => void;

// One streaming pass per read and a second over just the edited track.
// Bounded VLQs and strict chunk-local bounds also apply to unknown events.
function walk(b: Uint8Array, t: Track, on: EventReader) {
  let cursor = t.from + 8,
    tick = 0,
    running = 0;
  const next = () => (cursor < t.end ? b[cursor++] : fail('Truncated track event.'));
  function quantity() {
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const v = next();
      n = n * 128 + (v & 127);
      if (v < 128) return n;
    }
    return fail('A variable-length value exceeds four bytes.');
  }
  while (cursor < t.end) {
    const delta = cursor;
    tick += quantity();
    const start = cursor;
    const status = b[start] < 128 ? running : next();
    let meta = -1,
      data = cursor;
    if (status >= 128 && status < 240) {
      running = status;
      const count = (status & 0xe0) === 0xc0 ? 1 : 2;
      for (let i = 0; i < count; i++) if (next() > 127) fail('Invalid channel event data.');
    } else if (status === 255 || status === 240 || status === 247) {
      running = 0;
      if (status === 255) {
        meta = next();
        if (meta > 127) fail('Invalid meta event type.');
      }
      const size = quantity();
      data = cursor;
      cursor += size;
      if (cursor > t.end) fail('Event exceeds its track.');
      if (meta === 47 && (size || cursor !== t.end)) fail('Unexpected data after end of track.');
    } else fail('Missing running status or unsupported system event.');
    on(tick, delta, start, status, meta, data, cursor);
    if (meta === 47) return tick;
  }
  return fail('Missing end of track.');
}

// Segment.start is elapsed time in exact units (microseconds × PPQ or
// SMPTE frame-rate units). Convert to floating seconds only for Studio.
function timeline(division: number, tempos: Tempo[]) {
  const smpte = division >= 32768;
  const rate = 256 - (division >> 8),
    subdivision = division & 255;
  if (!division || (smpte && (!subdivision || ![24, 25, 29, 30].includes(rate))))
    fail('Invalid timing division.');
  const drop = rate === 29;
  const perSecond = BigInt(smpte ? subdivision * (drop ? 30000 : rate) : 1e6 * division);
  const label = smpte
    ? (drop ? '29.97 DF' : rate + ' fps') + ' · ' + subdivision + ' ticks/frame'
    : division + ' PPQ';
  const segments = [{ tick: 0, start: 0n, step: smpte ? (drop ? 1001n : 1n) : 500000n }];
  if (!smpte)
    for (const { tick, us } of tempos) {
      const last = segments.at(-1)!;
      if (tick === last.tick) last.step = BigInt(us);
      else
        segments.push({ tick, start: last.start + BigInt(tick - last.tick) * last.step, step: BigInt(us) });
    }
  function find(past: (s: (typeof segments)[number]) => boolean) {
    let lo = 0,
      hi = segments.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (past(segments[mid])) hi = mid;
      else lo = mid;
    }
    return segments[lo];
  }
  function seconds(tick: number) {
    const s = find((x) => x.tick > tick);
    return Number(s.start + BigInt(tick - s.tick) * s.step) / Number(perSecond);
  }
  function tick(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86400)
      fail('Check the show duration and cue times.');
    // Use the decimal value the user sees, including exact half-tick ties.
    const [digits, exp = '0'] = String(seconds).split('e');
    const [whole, fraction = ''] = digits.split('.');
    const scale = fraction.length - Number(exp);
    const n = BigInt(whole + fraction) * perSecond * 10n ** BigInt(Math.max(0, -scale));
    const d = 10n ** BigInt(Math.max(0, scale));
    const s = find((x) => x.start * d > n);
    const offset = (2n * (n - s.start * d) + s.step * d) / (2n * s.step * d);
    const result = s.tick + Number(offset);
    if (!Number.isSafeInteger(result)) fail('Cue exceeds the supported tick range.');
    return result;
  }
  return { seconds, tick, label };
}

function read(b: Uint8Array) {
  if (!b.length || b.length > limit) fail('Choose a file up to 16 MiB.');
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 14 || id(b, 0) !== 'MThd') fail('Expected a Standard MIDI File.');
  let cursor = 8 + view.getUint32(4);
  if (cursor < 14 || cursor > b.length) fail('Check header size.');
  const format = view.getUint16(8),
    count = view.getUint16(10),
    division = view.getUint16(12);
  if (format > 1) fail('Use simultaneous tracks in MIDI format 0 or 1.');
  if (!count || count > maxTracks || (!format && count !== 1)) fail('Check the number of tracks.');
  const tracks: Track[] = [],
    tempos: Tempo[] = [],
    warnings: string[] = [];
  let chunks = 0,
    events = 0,
    points = 0,
    offset = false,
    legacy = false,
    opaque = false,
    cuePoints = 0,
    port = false;
  const label = (a: number, z: number) => {
    if (z - a > 4096) fail('Track name or marker exceeds 4096 bytes.');
    const bytes = b.subarray(a, z);
    try {
      return unicode.decode(bytes);
    } catch {
      legacy = true;
      return latin.decode(bytes);
    }
  };
  while (cursor < b.length) {
    if (cursor + 8 > b.length || ++chunks > 4096) fail('Invalid or excessive file chunks.');
    const from = cursor,
      kind = id(b, from);
    cursor += 8 + view.getUint32(from + 4);
    if (cursor > b.length) fail('Truncated file chunk.');
    if (kind === 'MThd') fail('Multiple file headers.');
    if (kind !== 'MTrk') continue;
    if (tracks.length >= count) fail('Unexpected extra track.');
    const t: Track = { from, end: cursor, name: '', points: [] };
    walk(b, t, (tick, _delta, start, status, meta, data, end) => {
      if (++events > 2000000) fail('Too many events. Export a shorter sequence.');
      if (meta === 3 && !t.name)
        t.name = label(data, end)
          .replace(/[\x00-\x1f]/g, ' ')
          .slice(0, 128)
          .trim();
      if (meta === 6 || meta === 7) {
        if (++points > maxMarkers) fail('Too many markers or cue points.');
        if (meta === 7) cuePoints++;
        t.points.push({ name: label(data, end), tick, start, end });
      }
      if (meta === 81) {
        if (end - data !== 3 || tempos.length >= 32768) fail('Check tempo event sizes and map length.');
        if (tracks.length && division < 32768) fail('Move all tempo events to the first track.');
        const us = b[data] * 65536 + b[data + 1] * 256 + b[data + 2];
        if (!us) fail('Tempo must be positive.');
        tempos.push({ tick, us });
      }
      if (meta === 84) offset = true;
      if (meta === 32 || meta === 33) port = true;
      if (status < 255 || meta === 127) opaque = true;
    });
    t.name = `Track ${tracks.length + 1}${t.name ? ' · ' + t.name : ''}`;
    tracks.push(t);
  }
  if (tracks.length !== count) fail('Track count differs from the header.');
  const map = timeline(division, tempos);
  if (format === 1)
    warnings.push('Some players read markers only on Track 1. Use that track for maximum compatibility.');
  if (offset) warnings.push('SMPTE origin stays in the file. Studio times start at tick zero.');
  if (division >= 32768) warnings.push('Frame timing determines cue seconds. Tempo events stay in the file.');
  else if (!tempos.length || tempos[0].tick > 0)
    warnings.push('Timing starts at the MIDI default of 120 BPM.');
  else if (tempos.length > 1)
    warnings.push('The tempo map determines elapsed seconds. Studio keeps its own beat grid.');
  if (legacy) warnings.push('Some labels use legacy text. Check the Windows-1252 interpretation.');
  if (cuePoints)
    warnings.push('Cue Point text and Marker text can both supply cue times. Review downstream cue actions.');
  if (port)
    warnings.push('Port or channel prefixes are present. Check marker routing in the receiving application.');
  if (opaque)
    warnings.push(
      'Copies retain original performance and device data. Rehearse offline with outputs disconnected.',
    );
  return { format, tracks, points, map, warnings };
}
type Source = ReturnType<typeof read>;
function options(d: Source) {
  const marked = d.tracks.filter((t) => t.points.length);
  const list = marked.map((t) => ({ name: t.name, count: t.points.length }));
  if (!d.tracks[0].points.length) list.push({ name: d.tracks[0].name, count: 0 });
  if (d.format === 1 && d.tracks.length < maxTracks) list.push({ name: addTrack, count: 0 });
  return list;
}
export function scanMidi(bytes: Uint8Array) {
  const d = read(bytes);
  return {
    format: d.format,
    division: d.map.label,
    count: d.points,
    tracks: options(d),
    warnings: d.warnings,
  };
}
function select(d: Source, name?: string) {
  const list = options(d);
  if (name === undefined && list.filter((x) => x.count).length > 1) fail('Choose a timing track.');
  const key = name ?? list[0].name;
  if (!list.some((t) => t.name === key)) fail('Choose an available timing track.');
  return d.tracks.find((t) => t.name === key);
}

function pair(show: Show, track: Track, warnings: string[]) {
  const names = new Map<string, number>();
  show.cues.forEach((c, i) => names.set(c.name, names.has(c.name) ? -1 : i));
  const matched = new Map<number, Point>();
  let renamed = 0;
  for (const point of track.points) {
    const label = tag.exec(point.name);
    if (!label && /^\[OA(?: |\])/i.test(point.name)) fail('Malformed [OA] cue number.');
    const i = label ? Number(label[1]) - 1 : names.get(point.name);
    if (i === undefined) continue;
    if (i < 0 || i >= show.cues.length || matched.has(i))
      fail('Resolve duplicate cue matches, ambiguous labels or stale cue numbers.');
    if (label && point.name.slice(label[0].length) !== show.cues[i].name) renamed++;
    matched.set(i, point);
  }
  if (renamed) warnings.push('Numbered labels differ from Studio cue names. Confirm cue order.');
  if (matched.size < track.points.length) warnings.push('Unrelated markers stay in the selected track.');
  return matched;
}

export function reviewMidi(show: Show, bytes: Uint8Array, track?: string) {
  const d = read(bytes);
  const selected = select(d, track) ?? fail('Save a copy to create a separate cue track.');
  const matched = pair(show, selected, d.warnings);
  if (!matched.size) fail('No matching markers. Use unique cue names or save a copy to add [OA] markers.');
  const preview: import('./fileExchange').Changes['preview'] = [];
  const display = (v: number) => Number(v.toFixed(9)) + ' s';
  let changed = 0,
    previous = -1,
    maxError = 0;
  const cues = show.cues.map((c, i) => {
    const p = matched.get(i);
    if (!p) return c;
    if (p.tick <= previous) fail('Matched markers must have distinct ticks in cue order.');
    previous = p.tick;
    const time = d.map.seconds(p.tick);
    preview.push({
      number: i + 1,
      name: c.name,
      fileName: p.name.replace(tag, ''),
      fileTime: time,
      before: display(c.time),
      after: display(time) + ' · ' + p.tick + ' ticks',
    });
    if (d.map.tick(c.time) === p.tick) {
      maxError = Math.max(maxError, Math.abs(c.time - time));
      return c;
    }
    changed++;
    return { ...c, time };
  });
  if (maxError > 1e-9)
    d.warnings.push(
      `Same-tick cues retain Studio precision. Maximum rounding difference ${(maxError * 1000).toFixed(4)} ms.`,
    );
  const next = { ...show, cues };
  validateCueStack(next);
  return { show: next, rows: matched.size, changed, preview, warnings: d.warnings };
}

function vlq(n: number) {
  if (!Number.isInteger(n) || n < 0 || n > 0x0fffffff) fail('Interval exceeds MIDI delta-time limits.');
  const bytes = [n & 127];
  while ((n >>>= 7)) bytes.unshift(128 | (n & 127));
  return bytes;
}
function textMeta(type: number, name: string) {
  if (/[\x00-\x1f\u0085\u2028\u2029\ud800-\udfff]/u.test(name)) fail('Use single-line cue labels.');
  const text = encoder.encode(name);
  if (text.length > 4096) fail('Marker label exceeds 4096 bytes.');
  return Uint8Array.from([255, type, ...vlq(text.length), ...text]);
}

// Only the selected track is rebuilt. Preserve source event bytes, delta
// encodings where possible, and explicitly restore status if a marker
// interrupts a compressed run. Each event remains at its own absolute tick.
export function saveMidi(show: Show, bytes: Uint8Array, track?: string): Uint8Array {
  validateCueStack(show);
  if (!show.cues.length) fail('Add a cue before writing markers.');
  const d = read(bytes),
    t = select(d, track);
  const matched = t ? pair(show, t, d.warnings) : new Map<number, Point>();
  const edits: { tick: number; payload: Uint8Array }[] = [];
  const skip = new Set<number>();
  let last = -1;
  if (d.points + show.cues.length - matched.size > maxMarkers) fail('Too many markers to write all cues.');
  show.cues.forEach((c, i) => {
    const tick = d.map.tick(c.time);
    if (tick <= last) fail('Two cue times round to one MIDI tick. Increase the timing resolution.');
    last = tick;
    const point = matched.get(i);
    if (point?.tick === tick) return;
    if (point) skip.add(point.start);
    edits.push({
      tick,
      payload: point ? bytes.subarray(point.start, point.end) : textMeta(6, `[OA ${i + 1}] ${c.name}`),
    });
  });
  if (!edits.length) return new Uint8Array(bytes);
  const from = t?.from ?? bytes.length;
  const end = t?.end ?? bytes.length;
  // Reserve at most four extra delta bytes at each insertion and gap,
  // plus a status byte to recover a running channel message.
  const room = bytes.length + 64 + edits.reduce((sum, e) => sum + e.payload.length + 12, 0);
  const buf = new Uint8Array(Math.min(limit, room));
  const view = new DataView(buf.buffer);
  let pos = 0,
    prev = 0,
    running = 0,
    cursor = 0;
  function put(arr: Uint8Array | number[]) {
    if (pos + arr.length > buf.length) fail('Edited copy exceeds the file limit.');
    buf.set(arr, pos);
    pos += arr.length;
  }
  put(bytes.subarray(0, from));
  put([77, 84, 114, 107, 0, 0, 0, 0]);
  if (!t) {
    view.setUint16(10, d.tracks.length + 1);
    put([0]);
    put(textMeta(3, trackTitle));
  }
  function before(tick: number) {
    while (cursor < edits.length && edits[cursor].tick < tick) {
      const e = edits[cursor++];
      put(vlq(e.tick - prev));
      put(e.payload);
      prev = e.tick;
      running = 0;
    }
  }
  if (t) {
    let original = 0;
    walk(bytes, t, (tick, delta, start, status, meta, _data, after) => {
      const oldDelta = tick - original;
      original = tick;
      if (skip.has(start)) return;
      before(meta === 47 ? Infinity : tick);
      const at = meta === 47 ? Math.max(tick, prev) : tick;
      put(at - prev === oldDelta ? bytes.subarray(delta, start) : vlq(at - prev));
      if (bytes[start] < 128 && running !== status) put([status]);
      put(bytes.subarray(start, after));
      running = status < 240 ? status : 0;
      prev = at;
    });
  } else {
    before(Infinity);
    put(vlq(Math.max(prev, d.map.tick(show.duration)) - prev));
    put([255, 47, 0]);
  }
  view.setUint32(from + 4, pos - from - 8);
  put(bytes.subarray(end));
  const copy = buf.slice(0, pos);
  const savedTrack = t?.name ?? `Track ${d.tracks.length + 1} · ${trackTitle}`;
  const check = reviewMidi(show, copy, savedTrack);
  if (check.changed || check.rows !== show.cues.length) fail('Could not verify marker times.');
  return copy;
}

/** A fresh marker-only track. The integral tempo field also determines
 * where we put the markers, avoiding drift when Studio BPM is fractional. */
export function exportMidi(show: Show): Uint8Array {
  const tempo = Math.round(60e6 / show.bpm);
  if (!Number.isInteger(tempo) || tempo < 1 || tempo > 0xffffff) fail('Check the project tempo.');
  const ppq = (show.duration * 960e6) / tempo > 0x0fffffff ? 480 : 960;
  const duration = timeline(ppq, [{ tick: 0, us: tempo }]).tick(show.duration);
  const header = [...encoder.encode('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, ppq >> 8, ppq & 255];
  const trackHeader = [...encoder.encode('MTrk'), 0, 0, 0, 0];
  const setTempo = [0, 255, 81, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255];
  const fourFour = [0, 255, 88, 4, 4, 2, 24, 8];
  const payload = [0, ...textMeta(3, trackTitle), ...setTempo, ...fourFour, ...vlq(duration), 255, 47, 0];
  const seed = Uint8Array.from([...header, ...trackHeader, ...payload]);
  new DataView(seed.buffer).setUint32(18, payload.length);
  return saveMidi(show, seed);
}
