import { validateCueStack, type Show } from './model';

const limit = 16 * 1024 * 1024;
const markerLimit = 8192;
const tag = /^\[OA ([1-9]\d*)\](?: |$)/;
const same = (a: number, b: number) => Math.abs(a - b) < 1e-8;
const fail = (reason: string): never => {
  throw Error('REAPER · ' + reason);
};
const real = (s: string, what: string) =>
  /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s) && Number.isFinite(Number(s))
    ? Number(s)
    : fail('Invalid ' + what + '.');
const integer = (s: string, what: string) =>
  /^\d+$/.test(s) && Number(s) <= 2147483647 ? Number(s) : fail('Invalid ' + what + '.');
type Point = { name: string; time: number; start: number; end: number; flags: number };
type Wave = { path: string; start: number; end: number };
// Only edit ordinary, direct track item wave takes. Subprojects, plug-ins,
// nested sources and every other FILE field are opaque.
const waveFile = /^FILE[ \t]+("[^"]+"|'[^']+'|`[^`]+`|[^"'` \t][^ \t]*)(?:[ \t]|$)/;
const marker =
  /^MARKER[ \t]+(\d+)[ \t]+([^ \t]+)[ \t]+(?:"([^"]*)"|'([^']*)'|`([^`]*)`|([^"'` \t][^ \t]*))[ \t]+(\d+)(?:[ \t]|$)/;

// RPP is a line-oriented tree. Marker edits are limited to top-level timing
// tokens. WAV path edits are a separate opt-in operation on direct takes.
function read(bytes: Uint8Array) {
  if (!bytes.byteLength || bytes.byteLength > limit) fail('Choose a project up to 16 MiB.');
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(raw)) fail('Expected UTF-8 project text.');
  const entries: Point[] = [];
  const waves: Wave[] = [];
  const stack: string[] = [];
  let tempoPoints = 0,
    tracks = 0,
    receives = 0;
  const timeline: { id: number; name: string; time: number; flags: number }[] = [];
  const regions = new Map<number, number>();
  const warnings: string[] = [];
  const pointIds = new Set<number>();
  const fields = new Set<string>();
  const bom = Number(raw.startsWith('\ufeff'));
  let depth = 0,
    closed = false,
    lines = 0,
    count = 0,
    at = -1,
    maxId = 0,
    locked = false,
    speed = false,
    bpm = 0;
  const newline = raw.match(/\r\n|\r|\n/)?.[0] ?? '\r\n';
  const source = raw.slice(bom);
  for (const found of source.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    if (++lines > 600000 || found[0].length > 1024 * 1024) fail('Project text exceeds the line limits.');
    const row = found[0].replace(/[\r\n]+$/, '');
    const line = row.replace(/^[ \t]+/, '');
    if (!line) continue;
    const start = found.index + bom;
    if (closed) fail('Unexpected content after the project.');
    if (depth === 0 && !/^<REAPER_PROJECT[ \t]+0\.1(?:[ \t]|$)/.test(line))
      fail('Expected a REAPER_PROJECT 0.1 header.');
    if (line[0] === '<') {
      stack[depth] = /^<SOURCE[ \t]+WAVE[ \t]*$/.test(line) ? 'WAVE' : line.split(/[ \t]/, 1)[0];
      if (depth === 1 && stack[depth] === '<TRACK') tracks++;
      if (depth === 1) {
        if (/^<(MARKER|REGION)(?:[ \t]|$)/.test(line)) fail('Use top-level point marker records.');
        speed = /^<MASTERPLAYSPEEDENV(?:[ \t]|$)/.test(line);
        if (at < 0 && /^<TRACK(?:[ \t]|$)/.test(line)) at = start;
      }
      if (++depth > 128) fail('Too many nested chunks.');
      continue;
    }
    if (line[0] === '>') {
      if (!/^>[ \t]*$/.test(line)) fail('Invalid end of a project chunk.');
      if (--depth === 0) {
        closed = true;
        if (at < 0) at = start;
      }
      continue;
    }
    if (depth === 2 && speed && /^PT(?:[ \t]|$)/.test(line))
      fail('Use a copy without master play-rate automation.');
    if (depth === 2 && stack[1] === '<TEMPOENVEX' && /^PT[ \t]/.test(line)) tempoPoints++;
    if (depth === 2 && stack[1] === '<TRACK' && /^AUXRECV[ \t]/.test(line)) receives++;
    if (depth === 4 && stack[1] === '<TRACK' && stack[2] === '<ITEM' && stack[3] === 'WAVE') {
      const token = waveFile.exec(line)?.[1];
      if (token) {
        const value = /^["'`]/.test(token) ? token.slice(1, -1) : token;
        if (/\.wav$/i.test(value) && token.length < 4096) {
          if (waves.length >= 8192) fail('Too many WAVE references to review.');
          const at = start + row.length - line.length + line.indexOf(token);
          waves.push({ path: value, start: at, end: at + token.length });
        }
      }
    }
    if (depth !== 1) continue;
    const setting = /^(PROJOFFS|PLAYRATE|LOCK|TEMPO)(?:[ \t]+([^ \t]*)|$)/.exec(line);
    if (setting) {
      const [, key, value] = setting;
      if (fields.has(key)) fail('Duplicate project setting ' + key + '.');
      fields.add(key);
      if (key === 'PLAYRATE' && real(value, 'play rate') !== 1)
        fail('Set project play rate to 1 before exchange.');
      if (key === 'LOCK') {
        const bits = integer(value, 'lock settings');
        // Project locking is active only when both enable and marker bits are set.
        locked = Boolean(bits & 16384 && bits & 8);
      }
      if (key === 'PROJOFFS' && real(value, 'ruler offset') !== 0)
        warnings.push('This project has a ruler offset. Cue seconds are relative to project start.');
      if (key === 'TEMPO') bpm = real(value, 'tempo');
      continue;
    }
    if (!/^MARKER(?:[ \t]|$)/.test(line)) continue;
    if (++count > markerLimit || line.length > 16384) fail('Too many markers or oversized marker record.');
    const m = marker.exec(line) ?? fail('Check the marker fields on line ' + lines + '.');
    const id = integer(m[1], 'marker number'),
      time = real(m[2], 'marker time'),
      flags = integer(m[7], 'marker flags');
    const name = m[3] ?? m[4] ?? m[5] ?? m[6];
    timeline.push({ id, name, time, flags });
    maxId = Math.max(maxId, id);
    if (flags & 1) {
      // Region edges can overlap, share numbers with points and carry empty labels.
      const n = (regions.get(id) ?? 0) + 1;
      if (n > 2) fail('Ambiguous region endpoints for region ' + id + '.');
      regions.set(id, n);
      continue;
    }
    if (pointIds.has(id)) fail('Resolve repeated point marker number ' + id + ' in REAPER first.');
    pointIds.add(id);
    const prefix = /^MARKER[ \t]+\d+[ \t]+/.exec(line)![0];
    const offset = start + row.length - line.length + prefix.length;
    entries.push({ name, time, flags, start: offset, end: offset + m[2].length });
  }
  if (!closed || depth !== 0) fail('Incomplete project.');
  if ([...regions.values()].some((n) => n !== 2)) fail('Check region start and end markers.');
  if (locked) warnings.push('Project marker locking is active. Only incoming changes can be reviewed.');
  if (tempoPoints)
    warnings.push(
      tempoPoints +
        ' tempo or meter ' +
        (tempoPoints === 1 ? 'point stays' : 'points stay') +
        ' in REAPER. Studio uses project seconds and keeps its own beat grid.',
    );
  if (regions.size)
    warnings.push(
      (regions.size === 1 ? 'One region stays' : regions.size + ' regions stay') +
        ' in the project. Only point markers can supply cue times.',
    );
  return {
    raw,
    entries,
    timeline,
    regions: regions.size,
    warnings,
    locked,
    at,
    newline,
    maxId,
    count,
    bpm,
    tracks,
    receives,
    waves,
  };
}

export function reaperTimeline(bytes: Uint8Array) {
  return read(bytes).timeline;
}

export function scanReaper(bytes: Uint8Array) {
  const { entries, regions, warnings, tracks, receives, waves } = read(bytes);
  const paths = new Map<string, number>();
  for (const w of waves) paths.set(w.path, (paths.get(w.path) ?? 0) + 1);
  return {
    count: entries.length,
    regions,
    warnings,
    tracks,
    receives,
    waves: Array.from(paths, ([path, uses]) => ({ path, uses })),
  };
}

// Copy-only. The browser must never open a path supplied by a project.
export function relinkReaper(bytes: Uint8Array, links: ReadonlyMap<string, string>): Uint8Array {
  if (!links.size) return bytes;
  const data = read(bytes);
  const allowed = new Set(data.waves.map((w) => w.path));
  for (const [source, target] of links) {
    if (!allowed.has(source)) fail('The selected WAVE reference is no longer in this project.');
    if (
      !target ||
      target.length > 512 ||
      !/\.wav$/i.test(target) ||
      /[<>:"|?*\x00-\x1f\x7f\u0085\u2028\u2029\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(target) ||
      target
        .split(/[\\/]/)
        .some(
          (part) =>
            !part ||
            part !== part.trim() ||
            part.endsWith('.') ||
            /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\s*\.|$)/i.test(part),
        )
    )
      fail('Use a local WAV path relative to the project folder, such as Media/Drums.wav.');
  }
  let cursor = 0;
  const chunks: string[] = [];
  for (const wave of data.waves) {
    const target = links.get(wave.path);
    if (!target || target === wave.path) continue;
    chunks.push(data.raw.slice(cursor, wave.start), '"' + target + '"');
    cursor = wave.end;
  }
  chunks.push(data.raw.slice(cursor));
  const out = new TextEncoder().encode(chunks.join(''));
  const checked = read(out).waves;
  if (
    checked.length !== data.waves.length ||
    data.waves.some((w, i) => checked[i].path !== (links.get(w.path) ?? w.path))
  )
    fail('Media reference verification failed.');
  return out;
}

function pair(show: Show, data: ReturnType<typeof read>) {
  const names = new Map<string, number>();
  show.cues.forEach((c, i) => names.set(c.name, names.has(c.name) ? -1 : i));
  const matched = new Map<number, Point>();
  let renamed = 0;
  for (const p of data.entries) {
    if (p.name.startsWith('!')) continue; // Preserve extension action markers verbatim.
    const label = tag.exec(p.name);
    if (!label && /^\[OA(?: |\])/i.test(p.name)) fail('Malformed [OA] cue number.');
    const i = label ? Number(label[1]) - 1 : names.get(p.name);
    if (i === undefined) continue;
    if (i < 0 || i >= show.cues.length || matched.has(i))
      fail('Resolve duplicate cue matches, ambiguous names or stale [OA] numbers.');
    if (label && p.name.slice(label[0].length) && p.name.slice(label[0].length) !== show.cues[i].name)
      renamed++;
    matched.set(i, p);
  }
  if (renamed)
    data.warnings.push(
      (renamed === 1 ? 'One numbered marker label differs' : renamed + ' numbered marker labels differ') +
        ' from the Studio cue names. Check cue order before applying.',
    );
  if (matched.size < data.entries.length)
    data.warnings.push(
      data.entries.length - matched.size === 1
        ? 'One unrelated point marker stays unchanged.'
        : data.entries.length - matched.size + ' unrelated point markers stay unchanged.',
    );
  if (data.bpm && Math.abs(data.bpm - show.bpm) > 0.0001)
    data.warnings.push('Project tempo differs. Studio keeps its own beat grid.');
  return matched;
}

export function reviewReaper(show: Show, bytes: Uint8Array) {
  const data = read(bytes),
    matched = pair(show, data);
  if (!matched.size)
    fail('No matching point markers. Use unique cue names or save a copy to add [OA] markers.');
  const preview: import('./fileExchange').Changes['preview'] = [];
  const display = (v: number) => Number(v.toFixed(9)) + ' s';
  let changed = 0;
  const cues = show.cues.map((c, i) => {
    const p = matched.get(i);
    if (!p) return c;
    preview.push({
      number: i + 1,
      name: c.name,
      fileTime: p.time,
      fileName: p.name.replace(tag, ''),
      before: display(c.time),
      after: display(p.time),
    });
    if (same(p.time, c.time)) return c;
    changed++;
    return { ...c, time: p.time };
  });
  const next = { ...show, cues };
  validateCueStack(next);
  return { show: next, rows: matched.size, changed, preview, warnings: data.warnings };
}

function quoted(value: string) {
  if (/[\x00-\x1f\u0085\u2028\u2029\ud800-\udfff]/u.test(value))
    fail('Use single-line cue names without control characters.');
  const quote =
    ['"', "'", '`'].find((q) => !value.includes(q)) ??
    fail('A cue name uses all three REAPER quotation marks. Remove one quote type.');
  return quote + value + quote;
}

export function saveReaper(show: Show, bytes: Uint8Array): Uint8Array {
  validateCueStack(show);
  const data = read(bytes),
    matched = pair(show, data);
  const edits: { start: number; end: number; text: string }[] = [];
  const used = new Set(matched.values());
  const occupied = data.entries.filter((p) => !used.has(p));
  const additions: string[] = [];
  for (const [i, c] of show.cues.entries()) {
    const p = matched.get(i);
    if (p && same(c.time, p.time)) continue;
    if (data.locked) fail('Unlock project markers in REAPER before editing a copy.');
    if (occupied.some((other) => same(c.time, other.time)))
      fail(
        'An unrelated point marker already occupies ' + c.time.toFixed(6) + ' s. Resolve it in REAPER first.',
      );
    if (p) {
      if (p.flags !== 0) fail('Review special marker flags on cue ' + (i + 1) + ' in REAPER before editing.');
      edits.push({ start: p.start, end: p.end, text: String(c.time) });
    } else {
      if (++data.maxId > 2147483647 || ++data.count > markerLimit)
        fail('No free marker IDs or marker capacity left.');
      const label = quoted('[OA ' + (i + 1) + '] ' + c.name);
      additions.push('  MARKER ' + data.maxId + ' ' + c.time + ' ' + label + ' 0 0 1 R' + data.newline);
    }
  }
  if (additions.length) edits.push({ start: data.at, end: data.at, text: additions.join('') });
  if (!edits.length) return bytes.slice();
  const parts: string[] = [];
  let cursor = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    if (edit.start < cursor) fail('Overlapping marker edits.');
    parts.push(data.raw.slice(cursor, edit.start), edit.text);
    cursor = edit.end;
  }
  parts.push(data.raw.slice(cursor));
  const out = new TextEncoder().encode(parts.join(''));
  const check = reviewReaper(show, out);
  if (check.changed || check.rows !== show.cues.length) fail('Marker verification failed.');
  return out;
}

/** Original, sparse interchange project. No media, plugins, scripts or routing. */
export function exportReaper(show: Show): Uint8Array {
  if (!Number.isFinite(show.bpm) || show.bpm <= 0) fail('Check the project tempo.');
  return saveReaper(
    show,
    new TextEncoder().encode(
      [
        '<REAPER_PROJECT 0.1 "" 0',
        '  TIMELOCKMODE 0',
        '  TEMPO ' + show.bpm + ' 4 4',
        '  PLAYRATE 1 0 0.25 4',
        '>',
        '',
      ].join('\r\n'),
    ),
  );
}
