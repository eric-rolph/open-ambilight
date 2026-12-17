import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom';
import { buildPatch, MAX_UNIVERSE } from './patch';
import type { Show } from './model';
import type { DeskChange } from './deskExchange';

const maxBytes = 16 * 1024 * 1024;
const address = (u: number, c: number) => u + '/' + c;
const key = (s: string) => s.trim().normalize('NFC');
const children = (el: Element, tag: string) =>
  Array.from(el.childNodes).filter((c): c is Element => c.nodeType === 1 && c.nodeName === tag);
function single(el: Element, tag: string) {
  const list = children(el, tag);
  if (list.length !== 1) throw Error('Expected a single ' + tag + ' in the QLC+ workspace.');
  return list[0];
}
function field(el: Element, tag: string) {
  const part = single(el, tag);
  if (part.childNodes.length !== 1 || part.firstChild?.nodeType !== 3)
    throw Error('Use plain text for QLC+ ' + tag + '.');
  return part.textContent!.trim();
}
type Span = { start: number; end: number; value: number };
export function readQlc(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > maxBytes) throw Error('Choose a QLC+ workspace up to 16 MiB.');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const bom = text.startsWith('\uFEFF') ? 1 : 0;
  const xml = text.slice(bom);
  const declared = xml.match(/^<\?xml\s+[^?]*encoding\s*=\s*["']([^"']+)["']/i)?.[1];
  if (
    (declared && !/^utf-?8$/i.test(declared)) ||
    xml.includes('\0') ||
    /<!ENTITY|<!DOCTYPE(?!\s+Workspace\s*>)/i.test(xml)
  )
    throw Error('Use UTF-8 workspace XML without custom document types or entities.');
  const parser = new DOMParser({ locator: true, onError: onWarningStopParsing });
  const root = parser.parseFromString(xml, 'application/xml').documentElement;
  if (!root || root.nodeName !== 'Workspace') throw Error('Choose a QLC+ .qxw workspace.');
  const engine = single(root, 'Engine');
  const fixtures = children(engine, 'Fixture');
  if (!fixtures.length || fixtures.length > 8192) throw Error('Choose a workspace with 1–8,192 fixtures.');
  // The parser reports positions after XML newlines are normalized. Build original offsets
  // so edits leave BOM, CRLF, indentation, vendor metadata and function bytes alone.
  const lines = [bom];
  for (const m of xml.matchAll(/\r\n?|\n/g)) {
    if (lines.length > 1_000_000) throw Error('Too many lines in the workspace.');
    lines.push(bom + m.index + m[0].length);
  }
  function numeric(el: Element, tag: string, max: number): Span {
    const part = single(el, tag);
    const value = field(el, tag);
    if (!/^\d{1,10}$/.test(value) || Number(value) > max) throw Error('Invalid QLC+ ' + tag + '.');
    const startLine = lines[(part.lineNumber ?? 0) - 1];
    const offset = startLine + (part.columnNumber ?? 0) - 1;
    const re = new RegExp('<' + tag + '\\s*>(\\s*)([0-9]+)\\s*</' + tag + '\\s*>', 'y');
    re.lastIndex = offset;
    const m = re.exec(text);
    if (!m || m[2] !== value || m.index !== offset)
      throw Error('Cannot identify an unambiguous ' + tag + ' field.');
    const start = offset + m[0].indexOf('>') + 1 + m[1].length;
    return { start, end: start + value.length, value: Number(value) };
  }
  const ids = new Set<number>(),
    names = new Set<string>(),
    occupied = new Map<number, Uint8Array>();
  let repeated = false,
    overlap = false;
  const rows = fixtures.map((f) => {
    if (
      children(f, 'CrossUniverse').some(
        (x) => !['false', '0'].includes(x.textContent?.trim().toLowerCase() ?? ''),
      )
    )
      throw Error('Split QLC+ fixtures require separate review.');
    const id = numeric(f, 'ID', 0xfffffffe).value;
    if (ids.has(id)) throw Error('Duplicate QLC+ fixture ID ' + id + '.');
    ids.add(id);
    const name = field(f, 'Name'),
      manufacturer = field(f, 'Manufacturer'),
      model = field(f, 'Model'),
      mode = field(f, 'Mode');
    if (!name || !manufacturer || !model || !mode)
      throw Error('Each fixture needs a name and profile details.');
    if (names.has(key(name))) repeated = true;
    names.add(key(name));
    const universe = numeric(f, 'Universe', MAX_UNIVERSE - 1),
      channel = numeric(f, 'Address', 511);
    const width = numeric(f, 'Channels', 512).value;
    if (!width || channel.value + width > 512)
      throw Error('QLC+ fixture ' + name + ' crosses a universe or has no slots.');
    const slots = occupied.get(universe.value) ?? new Uint8Array(512);
    occupied.set(universe.value, slots);
    const start = channel.value;
    for (let i = start; i < start + width; i++) {
      if (slots[i]) overlap = true;
      slots[i] = 1;
    }
    return {
      id,
      name,
      type: [manufacturer, model, mode].join(' '),
      universe,
      channel,
      width,
      address: address(universe.value + 1, channel.value + 1),
    };
  });
  const functions = children(engine, 'Function').length;
  const warnings = [
    'Match unique fixture names and exact slot counts. Verify the manufacturer and mode manually. Inventory numbers show QLC+ ID plus one.',
    functions + ' workspace functions remain in the QLC+ copy. Only fixture addresses transfer to Studio.',
    'Saved copies preserve any output settings, scripts, links and absolute DMX references. Review trusted files offline before opening on a connected system.',
  ];
  if (repeated) warnings.push('Duplicate names prevent matching. Rename fixtures in QLC+ first.');
  if (overlap) warnings.push('Overlapping fixture addresses prevent exchange.');
  return { text, rows, warnings, repeated, overlap, root, engine, fixtures };
}

export function scanQlc(bytes: Uint8Array) {
  const { rows, warnings } = readQlc(bytes);
  return {
    rows: rows.length,
    unpatched: 0,
    warnings,
    preview: rows.map(({ id, name, type, address, width }) => ({
      number: id + 1,
      name,
      type,
      address,
      width,
    })),
  };
}
function match(show: Show, bytes: Uint8Array, saving: boolean) {
  const { text, rows, warnings, repeated, overlap } = readQlc(bytes);
  if (repeated || overlap) throw Error('Resolve repeated names and address overlaps in QLC+ first.');
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error('Check the Studio patch. ' + patch.errors[0]);
  const lookup = new Map<string, number>();
  const fixtures = show.fixtures.slice();
  for (const [i, f] of fixtures.entries()) {
    const k = key(f.name);
    lookup.set(k, lookup.has(k) ? -1 : i);
  }
  const changes: { span: Span; next: number }[] = [];
  const preview: DeskChange[] = [];
  for (const row of rows) {
    const i = lookup.get(key(row.name));
    if (i === undefined || i === -1)
      throw Error('Match the unique QLC+ name “' + row.name.slice(0, 90) + '” in Studio.');
    const { fixture: f, channels, spans } = patch.rows[i];
    if (channels !== row.width || spans.length !== 1)
      throw Error(
        'Check the mode and footprint for ' +
          f.name +
          '. QLC+ uses ' +
          row.width +
          ' slots. Studio requires ' +
          channels +
          ' in one universe.',
      );
    const before = address(f.dmxUniverse, f.dmxChannel);
    const profile = f.personality
      ? [f.personality.manufacturer, f.personality.name, f.personality.mode].join(' ')
      : f.profile;
    preview.push({ number: i + 1, name: f.name, type: row.type, profile, before, after: row.address });
    if (before === row.address) continue;
    if (!saving)
      fixtures[i] = { ...f, dmxUniverse: row.universe.value + 1, dmxChannel: row.channel.value + 1 };
    else
      for (const [span, next] of [
        [row.universe, f.dmxUniverse - 1],
        [row.channel, f.dmxChannel - 1],
      ] as const)
        if (span.value !== next) changes.push({ span, next });
  }
  if (fixtures.length !== rows.length)
    warnings.push(
      fixtures.length - rows.length + ' Studio fixtures have no QLC+ counterpart and remain unchanged.',
    );
  if (!saving) {
    const next = buildPatch(fixtures);
    if (!next.valid) throw Error('Address exchange stopped. ' + next.errors[0]);
  }
  const review = {
    show: { ...show, fixtures },
    rows: preview.length,
    changed: preview.filter((r) => r.before !== r.after).length,
    warnings,
    preview,
  };
  return {
    review,
    save() {
      const chunks: string[] = [];
      let pos = 0;
      for (const { span, next } of changes.sort((a, b) => a.span.start - b.span.start)) {
        if (span.start < pos) throw Error('Ambiguous workspace patch fields.');
        chunks.push(text.slice(pos, span.start), String(next));
        pos = span.end;
      }
      const result = new TextEncoder().encode(chunks.join('') + text.slice(pos));
      if (result.length > maxBytes) throw Error('The new workspace exceeds 16 MiB.');
      return result;
    },
  };
}
export function reviewQlc(show: Show, bytes: Uint8Array) {
  return match(show, bytes, false).review;
}
export function saveQlc(show: Show, bytes: Uint8Array) {
  return match(show, bytes, true).save();
}

export function newQlc(show: Show) {
  const patch = buildPatch(show.fixtures);
  if (!patch.valid || !patch.rows.length)
    throw Error('Check the patch before saving a QLC+ dimmer workspace.');
  const rows = patch.rows.map(({ fixture: f, channels, spans }, i) => {
    if (f.personality || f.profile !== 'dimmer' || spans.length !== 1)
      throw Error(
        'Fresh QLC+ files require single-universe generic dimmer fixtures. For other profiles use a matching QLC+ workspace.',
      );
    const name = f.name.trim().replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    return (
      '  <Fixture><Manufacturer>Generic</Manufacturer><Model>Generic</Model><Mode>Generic</Mode><ID>' +
      i +
      '</ID><Name>' +
      name +
      '</Name><Universe>' +
      (f.dmxUniverse - 1) +
      '</Universe><Address>' +
      (f.dmxChannel - 1) +
      '</Address><Channels>' +
      channels +
      '</Channels></Fixture>'
    );
  });
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE Workspace>',
    '<Workspace>',
    ' <Creator><Name>Open Ambilight</Name><Version>1</Version><Author>Studio</Author></Creator>',
    ' <Engine>',
    ...rows,
    ' </Engine>',
    '</Workspace>',
    '',
  ].join('\n');
  const bytes = new TextEncoder().encode(xml);
  if (reviewQlc(show, bytes).changed) throw Error('Check QLC+ address translation.');
  return bytes;
}
