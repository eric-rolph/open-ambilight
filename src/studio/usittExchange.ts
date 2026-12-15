import { type Cue, type Show, type Fixture, validateShow } from './model';
import { createShow, fixture, makeLayer } from './presets';
import { buildPatch } from './patch';
import type { Window } from './transition';

const bytesLimit = 16 * 1024 * 1024;
const slotLimit = 32768 * 512;
const maxLevels = 200000;
const lead = 'usitt:standby',
  patchOnly = 'usitt:patch';
type Direction = { duration: number; delay: number };
type RecordCue = {
  number: string;
  label?: string;
  up?: Direction;
  down?: Direction;
  follow?: number;
  levels: Map<number, number>;
};
type Assignment = { channel: number; dimmer: number; scale: number; token: string };

function positive(s: string, limit: number, what: string) {
  if (!/^\d+$/.test(s) || +s < 1 || +s > limit) throw Error('Invalid ' + what + ' in the USITT file.');
  return Number(s);
}
function level(s: string) {
  if (/^H[\da-f]{1,2}$/i.test(s)) return parseInt(s.slice(1), 16) / 255;
  if (/^FL$/i.test(s)) return 1;
  if (/^\d{1,3}$/.test(s) && +s <= 100) return Number(s) / 100;
  throw Error('Use 0–100%, FL or a hexadecimal H00–HFF intensity.');
}
function seconds(s: string) {
  if (!/^(?:\d+:){0,2}(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) throw Error('Expected seconds or a clock time.');
  const parts = s.split(':').map(Number);
  if (parts.slice(1).some((v) => v >= 60)) throw Error('Check the minutes or seconds in this time.');
  const value = parts.reduce((a, b) => a * 60 + b, 0);
  if (!Number.isFinite(value) || value > 7200) throw Error('Use times up to 7,200 seconds.');
  return value;
}
function numberOf(s: string) {
  if (!/^\d{1,4}(?:\.\d{1,3})?$/.test(s) || +s <= 0)
    throw Error('Use one stack with numbered cues and no cue parts.');
  return s;
}
function duration(c: RecordCue) {
  return Math.max(...[c.up, c.down].map((x) => (x ? x.delay + x.duration : 0)));
}

// Standard CHAN rows are complete snapshots. Proprietary tracking-only
// commands have different semantics and must never silently become blackouts.
function parse(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > bytesLimit) throw Error('Choose a USITT ASCII file up to 16 MiB.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\x1a\s*$/, '');
  if (/[^\x20-\x7e\t\r\n]/.test(text)) throw Error('Use plain USITT ASCII text.');
  const cues: RecordCue[] = [];
  const patch: Assignment[] = [];
  const dims = new Set<number>(),
    channels = new Set<number>(),
    extra = new Set<string>();
  let cue: RecordCue | undefined,
    ended = false,
    ignoring = false,
    defaultPatch = false,
    declared = 0,
    identified = false;
  let negative = 0,
    collision = 0,
    items = 0,
    offset = 0,
    line = 0;
  while (offset < text.length) {
    line++;
    const start = offset;
    while (offset < text.length && text[offset] !== '\n' && text[offset] !== '\r') offset++;
    const raw = text.slice(start, offset);
    if (text[offset++] === '\r' && text[offset] === '\n') offset++;
    if (raw.length > 4096) throw Error('Split long ASCII commands onto separate lines.');
    const clean = raw.split('!', 1)[0].trim();
    if (!clean) continue;
    try {
      if (ended) throw Error('Unexpected commands after EndData.');
      const parsed = /^([a-z$]+)(.*)$/i.exec(clean);
      if (!parsed && ignoring) continue;
      if (!parsed) throw Error('Expected a USITT command.');
      const command = parsed[1].toUpperCase();
      const rest = parsed[2].trim(),
        args = rest.split(/[\s,><=@/]+/).filter(Boolean);
      if (command === 'ENDDATA') {
        ended = true;
        continue;
      }
      if (command === 'IDENT') {
        if (identified || patch.length || cues.length || !/^3[.:]0$/.test(rest))
          throw Error('Expected Ident 3:0 at the start.');
        identified = true;
        continue;
      }
      if (command === 'CONSOLE' || command === 'MANUFACTURER') continue;
      if (command === 'CLEAR') {
        if (patch.length || cues.length || defaultPatch) throw Error('Unexpected CLEAR after show data.');
        continue;
      }
      if (command === 'SET') {
        const option = args[0]?.toUpperCase();
        if (option === 'CHANNELS') declared = positive(args[1], 99999, 'channel count');
        else if (option === 'PATCH') {
          if (rest.toUpperCase() !== 'PATCH DEFAULT') throw Error('Only Set Patch Default is supported.');
          defaultPatch = true;
        } else if (!['MANUFACTURER', 'CONSOLE', 'DIMMERS'].includes(option)) extra.add('settings');
        continue;
      }
      if (command === 'PATCH') {
        if (args.shift() !== '1' || !args.length || args.length % 3)
          throw Error('Use patch page 1 and channel/dimmer/level triples.');
        cue = undefined;
        ignoring = false;
        for (let i = 0; i < args.length; i += 3) {
          const ch = positive(args[i], 99999, 'channel');
          const token = args[i + 2].toUpperCase(),
            scale = level(token);
          if (!scale) throw Error('A zero softpatch proportion needs separate review.');
          const d = Number(args[i + 1]);
          if (!/^-?\d+$/.test(args[i + 1]) || !d || d > slotLimit)
            throw Error('Expected a one-based dimmer address.');
          if (d < 0) negative++;
          if (dims.has(d)) collision++;
          dims.add(d);
          if (dims.size > 250000) throw Error('Too many dimmer addresses. Use MVR/GDTF.');
          channels.add(ch);
          if (patch.length < 8192) patch.push({ channel: ch, dimmer: d, scale, token });
        }
        continue;
      }
      if (command === 'CUE') {
        if (rest.includes('/') || args.length !== 1)
          throw Error('Multiple cue lists or multipart records require an explicit console export.');
        const number = numberOf(args[0]);
        if (cues.length && Number(number) <= Number(cues.at(-1)!.number))
          throw Error('Use unique ascending cue numbers.');
        if (cues.length >= 512) throw Error('Limit the export to 512 cues.');
        cue = { number, levels: new Map() };
        cues.push(cue);
        ignoring = false;
        continue;
      }
      if (['GROUP', 'SUB'].includes(command) || (command.startsWith('$') && !command.startsWith('$$'))) {
        if (['$CUE', '$PATCH', '$CUELIST', '$PART'].includes(command))
          throw Error(
            'Export one standard USITT cue stack and patch. Proprietary Eos records need a separate transfer.',
          );
        extra.add(
          command === 'GROUP'
            ? 'groups'
            : command === 'SUB'
              ? 'submasters'
              : command.startsWith('$ML')
                ? 'moving-light definitions'
                : 'vendor sections',
        );
        ignoring = true;
        cue = undefined;
        continue;
      }
      if (ignoring) continue;
      if (command === '$$SOFTWAREVERSION') continue;
      if (!cue) throw Error('Unexpected ' + command + ' outside a cue.');
      if (command === 'CHAN') {
        // ETC Expression emits a bare CHAN instruction on a blackout cue.
        if (args.length % 2 || (rest && !args.length)) throw Error('CHAN needs channel/level pairs.');
        for (let i = 0; i < args.length; i += 2) {
          const ch = positive(args[i], 99999, 'channel');
          if (cue.levels.has(ch)) throw Error('Repeated channel ' + ch + ' in one cue.');
          if (++items > maxLevels) throw Error('Choose up to 200,000 level instructions.');
          cue.levels.set(ch, level(args[i + 1]));
          channels.add(ch);
        }
      } else if (command === 'UP' || command === 'DOWN') {
        const k = command === 'UP' ? 'up' : 'down';
        if (!args.length || args.length > 2 || cue[k])
          throw Error('Use one fade and optional delay per direction.');
        const duration = seconds(args[0]),
          delay = args[1] ? seconds(args[1]) : 0;
        if (duration + delay > 120) throw Error('Each delay plus fade must fit within 120 seconds.');
        cue[k] = { duration, delay };
      } else if (command === 'TEXT') {
        if (cue.label !== undefined || rest.length > 256) throw Error('Use one short text label per cue.');
        cue.label = rest;
      } else if (command === 'FOLLOWON') {
        if (cue.follow !== undefined || args.length !== 1 || seconds(rest) < 0.05)
          throw Error('Use one FollowOn from 0.05 to 7,200 seconds.');
        cue.follow = seconds(rest);
      } else if (command === '$$CUEBLOCK') extra.add('console block flags');
      else throw Error(command + ' cannot be represented by a single dimmer stack.');
    } catch (e) {
      throw Error('USITT line ' + line + ' · ' + (e as Error).message);
    }
  }
  const count = dims.size + collision;
  if (negative || collision || count > 8192)
    throw Error(
      'USITT patch stopped. ' +
        count +
        ' assignments, ' +
        negative +
        ' negative addresses, ' +
        collision +
        ' repeated dimmers. Use MVR/GDTF for a multi-channel rig or split a verified dimmer patch.',
    );
  if (defaultPatch) {
    if (!declared || declared > 8192 || patch.length)
      throw Error('Set Patch Default needs a channel count up to 8,192 and no additional patch rows.');
    for (let i = 1; i <= declared; i++) {
      patch.push({ channel: i, dimmer: i, scale: 1, token: '100' });
      channels.add(i);
      dims.add(i);
    }
  }
  if (!channels.size || channels.size > 8192)
    throw Error('Choose a standard patch or CHAN stack with 1–8,192 used channels.');
  if (cues.at(-1)?.follow !== undefined) throw Error('Last cue has FollowOn but no destination.');
  const warnings = [
    'Rehearsal only. All fixtures are disabled. The plot is schematic. Channel values are scalar, including any console attributes.',
  ];
  if (extra.size) warnings.push('Excluded from this conversion – ' + Array.from(extra).join(', ') + '.');
  const assigned = new Set(patch.map((p) => p.channel)),
    patched = patch.length;
  for (const channel of channels)
    if (!assigned.has(channel)) patch.push({ channel, dimmer: 0, scale: 1, token: '100' });
  if (patch.length > 8192 || patch.length * cues.length > maxLevels)
    throw Error('Use up to 8,192 dimmers and 200,000 dimmer/cue combinations.');
  if (patch.length > patched)
    warnings.push(
      patch.length -
        patched +
        ' channels lack a standard patch. Reserved placeholder addresses are omitted from ASCII output.',
    );
  if (patched > assigned.size)
    warnings.push(
      'Ganged dimmers have separate tracked values. Maintain their programmed proportions when editing.',
    );
  if (cues.some((c) => !c.up && !c.down))
    warnings.push('Cues with no fade time use zero. Check the original console defaults.');
  return { patch, patched, channels: channels.size, dims, cues, warnings };
}

function black(id: string, name: string, time = 0): Cue {
  return {
    id,
    name,
    time,
    fade: 0,
    notes: '',
    focus: {},
    layers: [
      makeLayer({
        effect: 'solid',
        name: 'Tracked dimmers',
        colors: ['#ffffff', '#ffffff', '#ffffff'],
        level: 0,
        signal: 'off',
        amount: 0,
      }),
    ],
  };
}

export function readUsitt(bytes: Uint8Array) {
  const { patch, patched, channels, dims, cues, warnings } = parse(bytes);
  const show = createShow('blank');
  show.name = 'USITT dimmer study';
  show.master = 1;
  show.cues = [];
  let spare = 1;
  const columns = Math.ceil(Math.sqrt(patch.length * 2));
  const rows = Math.ceil(patch.length / columns);
  show.fixtures = patch.map(({ channel, dimmer, token }, i) => {
    while (dims.has(spare)) spare++;
    const address = dimmer || spare++;
    const id = 'usitt:' + channel + ':' + dimmer + ':' + token;
    return fixture(
      'spot',
      'truss',
      ((i % columns) + 0.5) / columns,
      (Math.floor(i / columns) + 0.5) / rows,
      0.5,
      {
        id,
        name: 'Channel ' + channel + (dimmer ? ' · Dimmer ' + dimmer : ' · Unpatched'),
        profile: 'dimmer',
        enabled: false,
        watts: 0,
        dmxUniverse: Math.floor((address - 1) / 512) + 1,
        dmxChannel: 1 + ((address - 1) % 512),
        mvr: { sourceId: id, fixtureIdNumeric: channel, fixtureId: String(channel) },
      },
    );
  });
  let time = 0;
  if (!cues.length) {
    show.cues.push(black(patchOnly, 'Patch only'));
    warnings.push('Patch only. No cue levels were found.');
  } else {
    warnings.push(
      'Manual GO spacing is illustrative. Use the Live stack for FollowOn calls and manual timing.',
    );
    if (duration(cues[0]) > 0) {
      if (cues.length === 512) throw Error('Reserve one of the 512 cue positions for initial darkness.');
      show.cues.push(black(lead, 'Black standby'));
      time = 1;
      warnings.push('An initial black standby precedes the first fade.');
    }
  }
  const preview = cues.map((entry, i) => {
    const name = entry.label || 'Cue ' + entry.number;
    const cue = black('usitt:cue:' + entry.number, name, time);
    const fade = duration(entry);
    cue.fade = fade;
    const from = cues[i - 1]?.follow;
    if (from !== undefined) cue.trigger = { kind: 'time', value: from };
    if (fade && entry.up && entry.down) {
      const lane = (x: Direction): Window => ({
        start: x.delay / fade,
        end: (x.delay + x.duration) / fade,
        ease: 'linear',
      });
      cue.transition = { up: lane(entry.up), down: lane(entry.down) };
    } else if (fade && (entry.up ?? entry.down)?.delay) {
      const start = (entry.up ?? entry.down)!.delay / fade;
      cue.transition = { up: { start, end: 1, ease: 'linear' }, down: { start, end: 1, ease: 'linear' } };
    }
    const tracking: NonNullable<Cue['tracking']> = {};
    patch.forEach(({ channel, scale }, j) => {
      const value = entry.levels.get(channel) ?? 0;
      // Missing desk channels are explicit zeroes. Preserve them as independent
      // boundaries so changing an earlier level cannot light a later dark cue.
      tracking[show.fixtures[j].id] = { level: { kind: 'move', owner: 'operator', value: value * scale } };
    });
    if (Object.keys(tracking).length) cue.tracking = tracking;
    show.cues.push(cue);
    time += entry.follow ?? Math.max(5, fade + 1);
    return {
      number: entry.number,
      name,
      fade,
      lit: Array.from(entry.levels.values()).filter((v) => v > 0).length,
    };
  });
  show.duration = Math.max(1, time);
  if (!buildPatch(show.fixtures).valid) throw Error('Check the imported dimmer patch.');
  return { show: validateShow(show), rows: cues.length, channels, patched, warnings, preview };
}

function mapping(f: Fixture, i: number) {
  const metadata = /^usitt:(\d+):(\d+):(H[0-9A-F]{1,2}|FL|\d{1,3})$/.exec(f.id);
  const channel = metadata ? +metadata[1] : (f.mvr?.fixtureIdNumeric ?? i + 1);
  positive(String(channel), 99999, 'channel');
  const token = metadata?.[3] ?? '100',
    scale = level(token);
  if (!scale) throw Error('Check the dimmer proportion.');
  const dimmer = metadata && +metadata[2] === 0 ? 0 : (f.dmxUniverse - 1) * 512 + f.dmxChannel;
  return { channel, dimmer, token, scale };
}

function intensity(value: number) {
  const decimal = Math.round(value * 100),
    byte = Math.round(value * 255);
  if (value < 0 || value > 1 + 1e-10) throw Error('A level exceeds its softpatch proportion.');
  if (Math.abs(value - decimal / 100) < 1e-10) return String(decimal);
  if (Math.abs(value - byte / 255) < 1e-10) return 'H' + byte.toString(16).toUpperCase().padStart(2, '0');
  throw Error('Use whole percentages or 8-bit levels for USITT exchange.');
}
function append(lines: string[], prefix: string, items: string[]) {
  let row = prefix;
  for (const item of items) {
    if (row.length + item.length + 1 > 80) {
      lines.push(row);
      row = prefix;
    }
    row += ' ' + item;
  }
  if (row !== prefix) lines.push(row);
}
function clock(n: number) {
  const value = n.toFixed(8).replace(/\.?0+$/, '');
  if (Math.abs(Number(value) - n) > 1e-10)
    throw Error('Use USITT times with at most eight fractional digits.');
  return value;
}
export function saveUsitt(show: Show): Uint8Array<ArrayBuffer> {
  validateShow(structuredClone(show));
  if (
    !show.fixtures.length ||
    show.fixtures.some((f) => f.profile !== 'dimmer' || f.personality || f.ledCount !== 1)
  )
    throw Error('USITT needs a conventional dimmer rig. Transfer moving heads and pixels with MVR/GDTF.');
  if (!buildPatch(show.fixtures).valid) throw Error('Check the dimmer patch before export.');
  const settings = show.fixtures.map(mapping);
  const output = [
    'Ident 3:0',
    '! Conventional dimmer patch and main stack only. Review offline.',
    'Set Channels ' + Math.max(...settings.map((x) => x.channel)),
  ];
  const addresses = settings.filter((x) => x.dimmer);
  if (addresses.length) {
    output.push('Set Dimmers ' + Math.max(...addresses.map((x) => x.dimmer)));
    append(
      output,
      'Patch 1',
      addresses.map(({ channel, dimmer, token }) => channel + '<' + dimmer + '@' + token),
    );
  }
  if (show.effects?.length || show.take?.length || show.executors?.length || show.lyrics?.length)
    throw Error('Choose a dimmer show without independent effects, lyrics or playbacks.');
  const levels = new Map<string, number>();
  const cues = show.cues.filter((c, i) => {
    if (c.id !== lead && c.id !== patchOnly) return true;
    if (
      i ||
      c.tracking ||
      c.transition ||
      c.trigger ||
      c.fade ||
      c.arc ||
      c.balance ||
      c.pixels ||
      c.marks ||
      c.pixelTracks?.length ||
      Object.keys(c.focus).length ||
      c.layers.some((l) => l.enabled && l.level)
    )
      throw Error('Clear edits to the synthetic opening placeholder before export.');
    return false;
  });
  if (!cues.length && !addresses.length) throw Error('Include at least one patch assignment or cue.');
  if (cues.length === 512 && cues[0].fade > 0)
    throw Error('Reserve one of the 512 cue positions for initial darkness.');
  if (cues.length * show.fixtures.length > maxLevels)
    throw Error('Limit the file to 200,000 dimmer/cue combinations.');
  let previous = 0;
  cues.forEach((c, i) => {
    if (
      c.arc ||
      c.pixels ||
      c.pixelTracks?.length ||
      c.balance ||
      c.marks ||
      Object.keys(c.focus).length ||
      c.layers.some(
        (l) => l.enabled && (l.effect !== 'solid' || l.level || l.links || l.choreography || l.focusPath),
      ) ||
      Object.values(c.tracking ?? {}).some((row) => Object.keys(row).some((k) => k !== 'level'))
    )
      throw Error(
        'Use scalar level tracking over a black base. Effects and other attributes require the Studio file.',
      );
    const number = numberOf(/^usitt:cue:(.+)$/.exec(c.id)?.[1] ?? String(i + 1));
    if (+number <= previous) throw Error('Keep source cue numbers in ascending order.');
    previous = +number;
    if (!/^[\x20-\x7e]{1,72}$/.test(c.name) || c.name.includes('!') || c.name !== c.name.trim())
      throw Error('Use up to 72 ASCII characters without ! or surrounding spaces in cue labels.');
    output.push('Cue ' + number, '   Text ' + c.name);
    if (Object.keys(c.transition ?? {}).some((k) => !['up', 'down'].includes(k)))
      throw Error('Only linear Up and Down fades can be exported.');
    for (const direction of ['up', 'down'] as const) {
      const lane = c.transition?.[direction] ?? { start: 0, end: 1, ease: 'linear' };
      if (lane.ease !== 'linear') throw Error('Only linear dimmer fades can be exported.');
      const delay = lane.start * c.fade;
      output.push(
        '   ' +
          (direction === 'up' ? 'Up ' : 'Down ') +
          clock((lane.end - lane.start) * c.fade) +
          (delay ? ' ' + clock(delay) : ''),
      );
    }
    if (i === 0 && c.trigger) throw Error('The first cue must be a manual GO.');
    const trigger = cues[i + 1]?.trigger;
    if (trigger) {
      if (trigger.kind !== 'time' && trigger.kind !== 'follow')
        throw Error('Use manual GO or elapsed-time triggers.');
      const t = trigger.value + (trigger.kind === 'follow' ? c.fade : 0);
      if (t < 0.05 || t > 7200) throw Error('Use a FollowOn time of 0.05–7,200 seconds.');
      output.push('   FollowOn ' + clock(t));
    }
    for (const [id, row] of Object.entries(c.tracking ?? {})) levels.set(id, row.level?.value ?? 0);
    const table = new Map<number, number>();
    settings.forEach(({ channel, scale }, j) => {
      const v = (levels.get(show.fixtures[j].id) ?? 0) / scale;
      if (table.has(channel) && Math.abs(table.get(channel)! - v) > 1e-10)
        throw Error(
          'Dimmer levels on channel ' + channel + ' no longer agree with the softpatch proportions.',
        );
      table.set(channel, v);
    });
    append(
      output,
      '   Chan',
      Array.from(table, ([ch, v]) => ch + '@' + intensity(v)),
    );
  });
  output.push('EndData', '');
  return new TextEncoder().encode(output.join('\r\n'));
}
