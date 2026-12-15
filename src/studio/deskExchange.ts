import type { Fixture, Show } from './model';
import { buildPatch, MAX_UNIVERSE } from './patch';

// Read an Eos spreadsheet as an envelope. Only rewrite the numeric address spans
// so unsupported sections, quoting, labels, line endings and encoding survive.
export type Cell = {
  text: string;
  start: number;
  end: number;
  /** Whole field, including any quotes. Addresses use the trimmed inner span above. */
  fieldStart: number;
  fieldEnd: number;
  quoted: boolean;
};
type Address = {
  universe: number;
  channel: number;
  width?: number;
  field: Cell;
  absolute: boolean;
  endUniverse: boolean;
};
type Entry = { number: number; name: string; type: string; patch?: Address };
export interface DeskChange {
  number: number;
  name: string;
  type: string;
  profile: string;
  before: string;
  after: string;
}
const label = (universe: number, channel: number) => universe + '/' + channel;

export function spreadsheet(bytes: Uint8Array) {
  if (bytes.length > 16 * 1024 * 1024) throw Error('Choose an Eos CSV up to 16 MiB.');
  const le = bytes[0] === 255 && bytes[1] === 254,
    be = bytes[0] === 254 && bytes[1] === 255;
  const utf8 = bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191;
  const start = le || be ? 2 : utf8 ? 3 : 0;
  const source = bytes.subarray(start);
  let raw = false;
  let text: string;
  try {
    text = new TextDecoder(le ? 'utf-16le' : be ? 'utf-16be' : 'utf-8', {
      fatal: true,
      ignoreBOM: true,
    }).decode(source);
  } catch {
    if (start) throw Error('Check the character encoding of this Eos CSV.');
    // The older Latin-1 format maps one byte to one character.
    raw = true;
    text = '';
    for (let i = 0; i < source.length; i += 8192)
      text += String.fromCharCode(...source.subarray(i, i + 8192));
  }
  if (text.includes('\0')) throw Error('Expected a CSV text export. Include a BOM for UTF-16 files.');
  const write = (value: string) => {
    if (raw && /[^\u0000-\u00ff]/.test(value))
      throw Error('The edited text does not fit Latin-1. Export a UTF-8 or UTF-16 CSV from Eos.');
    const data =
      le || be
        ? new Uint8Array(value.length * 2)
        : raw
          ? new Uint8Array(value.length)
          : new TextEncoder().encode(value);
    if (le || be) {
      const view = new DataView(data.buffer);
      for (let i = 0; i < value.length; i++) view.setUint16(i * 2, value.charCodeAt(i), le);
    } else if (raw) for (let i = 0; i < value.length; i++) data[i] = value.charCodeAt(i);
    const result = new Uint8Array(start + data.length);
    result.set(bytes.subarray(0, start));
    result.set(data, start);
    if (result.length > 16 * 1024 * 1024)
      throw Error('The result exceeds 16 MiB. Export fewer sections from Eos.');
    return result;
  };
  return { text, write };
}

export function* records(s: string) {
  let i = 0;
  while (i < s.length) {
    const row: Cell[] = [];
    for (;;) {
      if (row.length >= 1024) throw Error('Too many columns in this CSV.');
      const quoted = s[i] === '"';
      if (quoted) i++;
      const start = i;
      if (quoted) {
        while (i < s.length) {
          if (s[i] !== '"') {
            i++;
            continue;
          }
          if (s[i + 1] !== '"') break;
          i += 2;
        }
        if (i >= s.length) throw Error('Unclosed quote in Eos CSV.');
      } else {
        while (i < s.length && !',\r\n'.includes(s[i])) {
          if (s[i] === '"') throw Error('Unexpected quote in Eos CSV.');
          i++;
        }
      }
      const end = i;
      const value = s.slice(start, end);
      const text = (quoted ? value.replaceAll('""', '"') : value).trim();
      row.push({
        text,
        fieldStart: quoted ? start - 1 : start,
        fieldEnd: quoted ? end + 1 : end,
        quoted,
        start: start + (value.length - value.trimStart().length),
        end: start + value.trimEnd().length,
      });
      if (quoted) {
        i++;
        while (s[i] === ' ' || s[i] === '\t') i++;
      }
      if (i === s.length || s[i] === '\r' || s[i] === '\n') break;
      if (s[i++] !== ',') throw Error('Expected comma-separated Eos data.');
    }
    while (s[i] === '\r' || s[i] === '\n') i++;
    if (row.some((cell) => cell.text)) yield row;
  }
}

function readAddress(field: Cell, n: number): Address {
  const match = /^(?:(\d+)\/)?(\d+)(?:<(?:(\d+)\/)?(\d+))?$/.exec(field.text);
  if (!match)
    throw Error('Check the address for Eos channel ' + n + '. Use a single start or one continuous range.');
  const absolute = !match[1],
    a = Number(match[2]);
  const universe = absolute ? Math.floor((a - 1) / 512) + 1 : Number(match[1]);
  const channel = absolute ? ((a - 1) % 512) + 1 : a;
  const end = match[4] ? Number(match[4]) - (absolute && !match[3] ? (universe - 1) * 512 : 0) : channel;
  if (
    universe < 1 ||
    universe > MAX_UNIVERSE ||
    channel < 1 ||
    channel > 512 ||
    (match[3] && Number(match[3]) !== universe) ||
    end < channel ||
    end > 512
  )
    throw Error('Invalid or split address on Eos channel ' + n + '. Check the original patch.');
  return {
    universe,
    channel,
    absolute,
    field,
    endUniverse: !!match[3],
    width: match[4] ? end - channel + 1 : undefined,
  };
}

function parse(bytes: Uint8Array) {
  const { text, write } = spreadsheet(bytes);
  const entries: Entry[] = [];
  const numbers = new Set<number>();
  const headers = new Map<string, number>();
  let started = false,
    ended = false,
    other = false;
  for (const row of records(text)) {
    const tag = row[0].text.toUpperCase();
    if (tag === 'START_CHANNELS') {
      if (started) throw Error('Duplicate START_CHANNELS in Eos CSV.');
      started = true;
      continue;
    }
    if (tag === 'END_CHANNELS') {
      if (!started || ended) throw Error('Unexpected END_CHANNELS in Eos CSV.');
      ended = true;
      continue;
    }
    if (!started || ended) {
      other = true;
      continue;
    }
    if (!headers.size) {
      row.forEach(({ text }, i) => {
        const name = text.toUpperCase();
        if (!name) return;
        if (headers.has(name)) throw Error('Duplicate column in Eos patch.');
        headers.set(name, i);
      });
      if (!['CHANNEL', 'FIXTURE_TYPE', 'ADDRESS'].every((h) => headers.has(h)))
        throw Error('Expected CHANNEL, FIXTURE_TYPE and ADDRESS in the Eos patch.');
      continue;
    }
    if (entries.length >= 8192) throw Error('Choose a patch with up to 8,192 Eos channels.');
    const value = (name: string) => row[headers.get(name)!]?.text || '';
    const number = Number(value('CHANNEL'));
    if (
      !/^\d{1,9}$/.test(value('CHANNEL')) ||
      number < 1 ||
      ['PART', 'PART_NUMBER', 'CHANNEL_PART'].some((k) => value(k) && value(k) !== '1')
    )
      throw Error('Export whole, single-part Eos channels. Cell and part records need separate review.');
    if (numbers.has(number)) throw Error('Duplicate or multipart Eos channel ' + number + '.');
    numbers.add(number);
    const field = row[headers.get('ADDRESS')!];
    if (!field) throw Error('Missing ADDRESS column for Eos channel ' + number + '.');
    const type = [value('MANUFACTURER'), value('FIXTURE_TYPE')].filter(Boolean).join(' ');
    entries.push({
      number,
      name: value('LABEL'),
      type,
      patch: field.text ? readAddress(field, number) : undefined,
    });
  }
  if (!ended || !entries.length)
    throw Error('Choose an Eos CSV export with a complete START_CHANNELS / END_CHANNELS patch.');
  const unpatched = entries.filter((e) => !e.patch).length;
  const warnings = [
    'Only addresses are exchanged. Check the mode of every channel on both systems before using the patch.',
  ];
  if (other)
    warnings.push(
      'Other sections are preserved in the saved CSV. Select only Patch when importing into an offline Eos copy.',
    );
  if (unpatched) warnings.push(unpatched + ' unpatched channels stay unchanged.');
  return { text, write, entries, warnings, unpatched };
}

export function scanDesk(file: Uint8Array) {
  const { entries, warnings, unpatched } = parse(file);
  return {
    rows: entries.length,
    unpatched,
    warnings,
    preview: entries.map(({ number, name, type, patch }) => ({
      number,
      name,
      type,
      address: patch ? label(patch.universe, patch.channel) : '',
      width: patch?.width,
    })),
  };
}

export function fixtureNumbers(fixtures: Fixture[]) {
  const index = new Map<number, number>();
  let imported = 0;
  fixtures.forEach((f, i) => {
    const m = f.mvr?.sourceId === f.id ? f.mvr : undefined;
    const external =
      m?.fixtureIdNumeric ?? (m?.fixtureId && /^\d+$/.test(m.fixtureId) ? Number(m.fixtureId) : undefined);
    const n = external ?? i + 1;
    if (!Number.isSafeInteger(n) || n < 1 || index.has(n))
      throw Error('Ambiguous fixture numbers. Resolve duplicate or invalid MVR IDs first.');
    if (external !== undefined) imported++;
    index.set(n, i);
  });
  return { index, imported };
}

function match(show: Show, file: Uint8Array, saving: boolean) {
  const { entries, text, write, warnings } = parse(file);
  const { index, imported } = fixtureNumbers(show.fixtures);
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error('Check the current Studio patch. ' + patch.errors[0]);
  const fixtures = show.fixtures.slice();
  const preview: DeskChange[] = [];
  let inferred = 0;
  const output: string[] = [];
  let cursor = 0;
  for (const { number, type, patch: p } of entries) {
    if (!p) continue;
    const i = index.get(number);
    if (i === undefined)
      throw Error(
        'Eos channel ' + number + ' has no matching fixture. Load a rig with matching channel numbers.',
      );
    const { fixture: f, channels, spans } = patch.rows[i];
    if (spans.length !== 1)
      throw Error('Studio fixture ' + number + ' spans multiple universes. Use MVR to review split patches.');
    if (p.width !== undefined && p.width !== channels)
      throw Error(
        'Eos channel ' + number + ' uses ' + p.width + ' slots. The Studio profile uses ' + channels + '.',
      );
    if (!p.width) inferred++;
    const before = label(f.dmxUniverse, f.dmxChannel),
      after = label(p.universe, p.channel);
    const profile = f.personality
      ? [f.personality.manufacturer, f.personality.name, f.personality.mode].join(' ')
      : f.profile;
    preview.push({ number, name: f.name, type, profile, before, after });
    if (before === after) continue;
    if (!saving) fixtures[i] = { ...f, dmxUniverse: p.universe, dmxChannel: p.channel };
    else {
      const offset = (f.dmxUniverse - 1) * 512;
      const start = p.absolute ? String(offset + f.dmxChannel) : before;
      const last = f.dmxChannel + channels - 1;
      const end = p.endUniverse ? label(f.dmxUniverse, last) : String((p.absolute ? offset : 0) + last);
      output.push(text.slice(cursor, p.field.start), start + (p.width ? '<' + end : ''));
      cursor = p.field.end;
    }
  }
  if (!preview.length) throw Error('No patched Eos channels to exchange.');
  if (!saving) {
    const next = buildPatch(fixtures);
    if (!next.valid) throw Error('Address exchange stopped. ' + next.errors[0]);
    const split = next.rows.findIndex((row, i) => row.spans.length !== 1 && fixtures[i] !== show.fixtures[i]);
    if (split !== -1) throw Error('The new start splits fixture ' + (split + 1) + ' between universes.');
  }
  warnings.push(
    imported
      ? 'Channels use numeric MVR fixture IDs where available, then Studio fixture numbers.'
      : 'Eos channel numbers match one-based Studio fixture order. Confirm the rig order.',
  );
  if (inferred)
    warnings.push(inferred + ' addresses omit the end. The overlap check assumes the Studio slot counts.');
  if (preview.length < fixtures.length)
    warnings.push(
      fixtures.length - preview.length + ' Studio fixtures have no patched Eos row and stay unchanged.',
    );
  return {
    review: {
      show: { ...show, fixtures },
      rows: preview.length,
      changed: preview.filter((c) => c.before !== c.after).length,
      warnings,
      preview,
    },
    save: () => write(output.join('') + text.slice(cursor)),
  };
}

/** Merge only the addressed rows. No electrical, optical, show or patch ownership changes. */
export function reviewDesk(show: Show, file: Uint8Array) {
  return match(show, file, false).review;
}

/** An Eos template owns column layout, quoting, character set, profiles and all non-patch data. */
export function saveDesk(show: Show, template: Uint8Array) {
  return match(show, template, true).save();
}
