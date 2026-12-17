import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom';
import { Gunzip, gzipSync } from 'fflate';
import { validateCueStack, type Show } from './model';

const compressed = 8 * 1024 * 1024,
  expanded = 24 * 1024 * 1024;
const maxLocators = 4096;
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = i & 1 ? (i >>> 1) ^ 0xedb88320 : i >>> 1;
  return i;
});
// Live sets are single gzip members. Accept a minimal header, verify the trailer,
// and enforce the expanded size while streaming even if ISIZE was forged.
function unpack(bytes: Uint8Array) {
  if (
    bytes.length < 20 ||
    bytes.length > compressed ||
    bytes[0] !== 31 ||
    bytes[1] !== 139 ||
    bytes[2] !== 8 ||
    bytes[3] !== 0
  )
    throw Error('Choose an original gzip Ableton Live Set up to 8 MiB.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    size = view.getUint32(bytes.length - 4, true);
  if (!size || size > expanded) throw Error('Live Set XML must be at most 24 MiB.');
  const result = new Uint8Array(size);
  let count = 0,
    crc = -1;
  const stream = new Gunzip((chunk) => {
    if (count + chunk.length > size) throw Error('Unexpected Live Set length.');
    result.set(chunk, count);
    count += chunk.length;
    for (const b of chunk) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255];
  });
  stream.onmember = () => {
    throw Error('Choose a single Live Set.');
  };
  for (let i = 0; i < bytes.length; i += 4096)
    stream.push(bytes.subarray(i, i + 4096), i + 4096 >= bytes.length);
  if (count !== size || ~crc >>> 0 !== view.getUint32(bytes.length - 8, true))
    throw Error('Live Set checksum or length mismatch.');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(result);
}
const nodes = (el: Element, tag: string) =>
  Array.from(el.childNodes).filter((x): x is Element => x.nodeType === 1 && x.nodeName === tag);
function one(el: Element, tag: string) {
  const list = nodes(el, tag);
  if (list.length !== 1) throw Error('Expected one ' + tag + ' in a Live 10–12 arrangement.');
  return list[0];
}
function num(el: Element, attr = 'Value') {
  const raw = el.getAttribute(attr);
  if (!raw || !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) || !Number.isFinite(+raw))
    throw Error('Invalid ' + el.nodeName + ' in Live Set.');
  return +raw;
}
function tempo(live: Element) {
  const master = [...nodes(live, 'MasterTrack'), ...nodes(live, 'MainTrack')];
  if (master.length !== 1) throw Error('Expected one arrangement master track.');
  const parameter = one(one(one(master[0], 'DeviceChain'), 'Mixer'), 'Tempo');
  const manual = num(one(parameter, 'Manual'));
  const target = num(one(parameter, 'AutomationTarget'), 'Id');
  const envelopes = one(one(master[0], 'AutomationEnvelopes'), 'Envelopes');
  const matched = nodes(envelopes, 'AutomationEnvelope').filter(
    (a) => num(one(one(a, 'EnvelopeTarget'), 'PointeeId')) === target,
  );
  const error = Error(
    'Export a constant-tempo arrangement. Tempo automation, tempo-leading clips and ambiguous tempo maps cannot be converted.',
  );
  if (
    matched.length !== 1 ||
    nodes(parameter, 'ArrangerAutomation').length ||
    Array.from(live.getElementsByTagName('IsSongTempoMaster')).some(
      (x) => x.getAttribute('Value') !== 'false',
    )
  )
    throw error;
  const events = one(one(matched[0], 'Automation'), 'Events');
  const list = Array.from(events.childNodes).filter((x) => x.nodeType === 1);
  if (list.length !== 1 || list[0].nodeName !== 'FloatEvent') throw error;
  const event = list[0] as Element;
  const bpm = num(event);
  if (num(event, 'Time') > 0 || bpm < 20 || bpm > 999 || Math.abs(manual - bpm) > 0.0001) throw error;
  return bpm;
}
type Locator = { name: string; time: number; id: number; node: Element };
export function parseAbleton(bytes: Uint8Array) {
  const xml = unpack(bytes);
  if (/<!DOCTYPE|<!ENTITY|\0/i.test(xml) || (xml.match(/</g)?.length ?? 0) > 450000)
    throw Error('Unsupported or oversized Live Set XML.');
  const bom = xml.startsWith('\uFEFF') ? 1 : 0;
  const doc = new DOMParser({ locator: true, onError: onWarningStopParsing }).parseFromString(
    xml.slice(bom),
    'application/xml',
  );
  const root = doc.documentElement;
  if (!root || root.nodeName !== 'Ableton' || !/^1[012]\./.test(root.getAttribute('MinorVersion') ?? ''))
    throw Error('Choose a Live 10, 11 or 12 Set.');
  const live = one(root, 'LiveSet'),
    bpm = tempo(live);
  const block = one(one(live, 'Locators'), 'Locators');
  const markers = nodes(block, 'Locator');
  if (markers.length > maxLocators) throw Error('Choose a set with up to 4,096 locators.');
  const ids = new Set<number>();
  const entries = markers.map((marker): Locator => {
    const id = num(marker, 'Id'),
      node = one(marker, 'Time'),
      time = (num(node) * 60) / bpm;
    const name = one(marker, 'Name').getAttribute('Value');
    if (
      !Number.isSafeInteger(id) ||
      id < 0 ||
      id > 2147483646 ||
      ids.has(id) ||
      time < 0 ||
      !Number.isFinite(time) ||
      name == null ||
      name.length > 1024
    )
      throw Error('Invalid locator or duplicate locator ID.');
    ids.add(id);
    return { name, time, id, node };
  });
  const lines = [bom];
  for (const m of xml.matchAll(/\r\n?|\n/g)) {
    if (lines.length > 800000) throw Error('Too many XML lines in this Live Set.');
    lines.push(m.index + m[0].length);
  }
  function locate(el: Element, re: RegExp) {
    const index = lines[(el.lineNumber ?? 0) - 1] + (el.columnNumber ?? 0) - 1;
    re.lastIndex = index;
    const hit = re.exec(xml);
    if (!hit || hit.index !== index) throw Error('Unsupported locator markup. No file written.');
    return hit;
  }
  const warnings = [
    bpm + ' BPM. Arrangement beat zero aligns to show second zero. Check any pickup or count-in.',
    'Matches [OA 1] style cue numbers or exact unique names. Saving adds numbered locators for missing cues.',
    'Only cue starts transfer. Audio, tempo, fades, effects and other tracks keep their existing timing. Open a trusted copy offline to check the result.',
  ];
  return { entries, bpm, block, locate, xml, warnings, root, live };
}

export function scanAbleton(bytes: Uint8Array) {
  const { entries, warnings } = parseAbleton(bytes);
  return { count: entries.length, warnings };
}
const tag = /^\[OA (\d+)\](?: |$)/;
function pair(show: Show, data: ReturnType<typeof parseAbleton>) {
  const names = new Map<string, number>();
  show.cues.forEach((c, i) => names.set(c.name, names.has(c.name) ? -1 : i));
  const byCue = new Map<number, Locator>();
  for (const entry of data.entries) {
    const number = entry.name.match(tag);
    const i = number ? Number(number[1]) - 1 : names.get(entry.name);
    if (i === undefined) continue;
    if (i < 0 || i >= show.cues.length || byCue.has(i))
      throw Error('Resolve duplicate names, locator matches or stale [OA] numbers first.');
    byCue.set(i, entry);
  }
  if (data.entries.length > byCue.size)
    data.warnings.push(data.entries.length - byCue.size + ' unrelated locators stay unchanged.');
  if (Math.abs(show.bpm - data.bpm) > 0.0001)
    data.warnings.push('The Studio beat grid stays at ' + show.bpm + ' BPM. Times use the Live Set tempo.');
  return byCue;
}
export function reviewAbleton(show: Show, bytes: Uint8Array) {
  const data = parseAbleton(bytes),
    matches = pair(show, data);
  if (!matches.size)
    throw Error(
      'No matching locators. Export a copy with numbered Studio locators or match existing cue names.',
    );
  const preview: import('./fileExchange').Changes['preview'] = [];
  let changed = 0;
  const cues = show.cues.map((c, i) => {
    const entry = matches.get(i);
    if (!entry) return c;
    const time = entry.time;
    const print = (n: number) => Number(n.toFixed(6)) + ' s';
    preview.push({
      number: i + 1,
      name: c.name,
      fileTime: time,
      fileName: entry.name.replace(tag, ''),
      before: print(c.time),
      after: print(time),
    });
    if (Math.abs(c.time - time) < 1e-8) return c;
    changed++;
    return { ...c, time };
  });
  const next = { ...show, cues };
  validateCueStack(next);
  return { show: next, rows: matches.size, changed, warnings: data.warnings, preview };
}
function escape(value: string) {
  if (/[\x00-\x1f]/.test(value)) throw Error('Remove control characters from cue names.');
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function saveAbleton(show: Show, bytes: Uint8Array): Uint8Array {
  validateCueStack(show);
  const data = parseAbleton(bytes),
    matches = pair(show, data);
  const { entries, xml, bpm, block, locate } = data;
  const edits: { start: number; end: number; text: string }[] = [];
  const used = new Set(matches.values());
  const others = entries.filter((e) => !used.has(e));
  const add: string[] = [];
  let id = entries.reduce((max, c) => Math.max(c.id + 1, max), 0);
  for (const [i, c] of show.cues.entries()) {
    const entry = matches.get(i);
    if (entry && Math.abs(entry.time - c.time) < 1e-8) continue;
    if (others.some((e) => Math.abs(e.time - c.time) < 1e-8))
      throw Error(
        'An unrelated locator already occupies ' +
          c.time.toFixed(3) +
          ' s. Match its name or move it in Live.',
      );
    const beat = String(c.time * (bpm / 60));
    if (entry) {
      const m = locate(entry.node, /<Time\s+Value\s*=\s*"([^"]+)"\s*\/>/y);
      const start = m.index + m[0].indexOf('"') + 1;
      edits.push({ start, end: start + m[1].length, text: beat });
    } else {
      if (id > 2147483646 || entries.length + add.length >= maxLocators)
        throw Error('Too many locators for this template.');
      const label = escape('[OA ' + (i + 1) + '] ' + c.name);
      add.push(
        '<Locator Id="' +
          id++ +
          '"><LomId Value="0" /><Time Value="' +
          beat +
          '" /><Name Value="' +
          label +
          '" /><Annotation Value="" /><IsSongStart Value="false" /></Locator>',
      );
    }
  }
  if (add.length) {
    const m = locate(block, /<Locators\s*(\/?)>/y);
    const end = m.index + m[0].length;
    const nl = xml.includes('\r\n') ? '\r\n' : '\n';
    const content = nl + '\t\t\t\t' + add.join(nl + '\t\t\t\t');
    edits.push({
      start: m[1] ? end - 2 : end,
      end,
      text: m[1] ? '>' + content + nl + '\t\t\t</Locators>' : content,
    });
  }
  if (!edits.length) return bytes.slice();
  const parts: string[] = [];
  let pos = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    if (edit.start < pos) throw Error('Overlapping XML edits.');
    parts.push(xml.slice(pos, edit.start), edit.text);
    pos = edit.end;
  }
  const raw = new TextEncoder().encode(parts.join('') + xml.slice(pos));
  if (raw.length > expanded) throw Error('Live Set would exceed 24 MiB expanded.');
  const result = gzipSync(raw, { mtime: 0 });
  const check = reviewAbleton(show, result);
  if (check.rows !== show.cues.length || check.changed) throw Error('Locator verification failed.');
  return result;
}
