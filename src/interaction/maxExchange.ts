/** Local rehearsal graphs. Read named boxes and their cords as data only. */
import { decode, encode, limit, shapes, sources, targets, zones, type Lane, type Surface } from './routes';

type Rect = [number, number, number, number];
interface Box {
  id: string;
  maxclass: string;
  varname?: string;
  text?: string;
  patcher?: Graph;
  [key: string]: unknown;
}
interface Cord {
  source: [string, number];
  destination: [string, number];
  disabled?: number;
}
interface Graph {
  boxes: { box: Box }[];
  lines: { patchline: Cord }[];
}
const expressions = {
  linear: 'expr $f1',
  slow: 'expr $f1 * $f1',
  fast: 'expr sqrt($f1)',
  soft: 'expr $f1 * $f1 * (3. - 2. * $f1)',
};
const mint = [0.4, 0.9, 0.8, 1],
  lavender = [0.75, 0.65, 1, 1],
  ink = [0.09, 0.105, 0.15, 1],
  paper = [0.95, 0.96, 1, 1],
  dim = [0.7, 0.74, 0.85, 1];
const version = 'oa_signals_v1';
const key = (row: number, field: string) => 'oa_' + row + '_' + field;
export const maxPatchSize = 5 * 1024 * 1024;

function graph(surface: Surface, lanes: Lane[]) {
  const boxes: Graph['boxes'] = [],
    lines: Graph['lines'] = [];
  const map = new Map<string, string>();
  function box(
    name: string,
    maxclass: string,
    patching_rect: Rect,
    numinlets: number,
    outlettype: string[],
    attrs: Record<string, unknown> = {},
    presentation?: Rect,
  ) {
    const id = 'obj-' + (boxes.length + 1);
    map.set(name, id);
    boxes.push({
      box: {
        id,
        maxclass,
        varname: name,
        patching_rect,
        numinlets,
        numoutlets: outlettype.length,
        ...(outlettype.length ? { outlettype } : {}),
        ...attrs,
        ...(presentation ? { presentation: 1, presentation_rect: presentation } : {}),
      },
    });
    return name;
  }
  function wire(from: string, to: string, out = 0, input = 0) {
    lines.push({ patchline: { source: [map.get(from)!, out], destination: [map.get(to)!, input] } });
  }
  function chain(...names: string[]) {
    for (let i = 1; i < names.length; i++) wire(names[i - 1], names[i]);
  }
  function label(name: string, text: string, face: Rect, fontsize = 13, textcolor = dim, bold = false) {
    box(
      name,
      'comment',
      [face[0], face[1] + 1350, face[2], face[3]],
      1,
      [],
      { text, fontsize, textcolor, fontface: bold ? 1 : 0 },
      face,
    );
  }
  const notes = lanes.filter((l) => l.source === 'note');
  // The keyboard sends only in-patch pitch and velocity lists. No MIDI port,
  // computer audio, network, script or lighting output is present.
  if (notes.length) {
    box(
      'oa_keys',
      'kslider',
      [20, 55, 700, 70],
      2,
      ['int', 'int'],
      { mode: 2, offset: 0, range: 128, selectioncolor: mint },
      [26, 90, 760, 72],
    );
    box('oa_notes', 'newobj', [20, 142, 86, 22], 2, [''], { text: 'pack i i' });
    wire('oa_keys', 'oa_notes', 1, 1);
    wire('oa_keys', 'oa_notes');
  }
  const top = notes.length ? 185 : 92;
  const height = top + lanes.length * 69 + 80;
  box(version, 'comment', [20, 10, 340, 24], 1, [], {
    text: 'Signals 1 ' + surface + ' ' + lanes.length,
    textcolor: mint,
  });
  box('oa_help', 'comment', [380, 10, 740, 24], 1, [], {
    text: 'Edit scale endpoints and route settings. Keep scripting names, decimal points and connections intact.',
    textcolor: paper,
  });
  label(
    'oa_title',
    'Signals    /    ' + (surface === 'wall' ? 'Video wall' : 'Stage'),
    [24, 13, 475, 39],
    23,
    paper,
    true,
  );
  label('oa_mode', 'LOCAL PREVIEW     •     NO OUTPUT', [525, 24, 270, 23], 12, mint, true);
  label(
    'oa_intro',
    notes.length
      ? 'Play a key or move a slider to test each mapping. MIDI ports stay disconnected.'
      : 'Move a slider to simulate a source and inspect the mapped value. No ports are connected.',
    [24, 54, 770, 25],
  );
  lanes.forEach((l, i) => {
    const n = (field: string) => key(i + 1, field);
    const x = 20 + i * 365,
      y = top + i * 69;
    const obj = (field: string, text: string, at: number, ins = 1, out = [''], offset = 0, width = 170) =>
      box(n(field), 'newobj', [x + offset, at, width, 23], ins, out, { text });
    const note = l.source === 'note',
      midi = note || l.source === 'cc';
    const source = sources[l.source] + (midi ? ' ' + l.number + ' · Ch ' + l.channel : '');
    label(n('title'), i + 1 + '   ' + source, [24, y, 212, 24], 14, l.on ? paper : dim, true);
    label(
      n('destination'),
      targets[l.target] + '  /  ' + (surface === 'stage' ? zones[l.zone] : 'Wall'),
      [24, y + 23, 220, 22],
      12,
    );
    label(
      n('legend'),
      (l.on ? '' : 'Off  ·  ') +
        shapes[l.shape] +
        '    ' +
        l.low +
        ' → ' +
        l.high +
        (l.target === 'hue' ? '°' : '%'),
      [256, y + 25, 290, 21],
      12,
      dim,
    );
    const settings = [
      l.source,
      l.target,
      l.zone,
      l.shape,
      l.on ? 1 : 0,
      l.channel,
      note ? 'pitch' : l.number,
    ].join(' ');
    box(n('route'), 'comment', [x, 192, 350, 23], 1, [], {
      text: 'Route ' + settings,
      textcolor: mint,
      fontsize: 14,
    });
    box(n('help'), 'comment', [x, 217, 350, 23], 1, [], {
      text: 'Input / target / group / shape / on / channel / CC or pitch',
      textcolor: dim,
    });
    const slider = box(
      n('input'),
      'slider',
      [x, 260, 146, 22],
      1,
      [''],
      {
        orientation: 1,
        size: midi ? 128 : 100,
        floatoutput: midi ? 0 : 1,
        bgcolor: [0.18, 0.21, 0.3, 1],
        elementcolor: lavender,
      },
      [256, y, 295, 23],
    );
    let raw = slider;
    if (midi) {
      const percent = obj('percent', 'scale 0. 127. 0. 100.', 310, 6);
      wire(slider, percent);
      raw = percent;
      if (note) {
        const pitch = obj('pitch', 'route ' + l.number, 260, 1, ['', ''], 190, 102);
        chain('oa_notes', pitch, percent);
      }
    }
    const input = obj('calibration', 'scale ' + l.inLow + '. ' + l.inHigh + '. 0. 1.', 350, 6);
    const clip = obj('clip', 'clip 0. 1.', 390, 3);
    chain(raw, input, clip);
    // All four curves share the same linear endpoints. Gate and one-shot
    // shapes supply a binary input, so the curve still returns 0 or 1.
    let shaped = clip;
    const timer = obj(
      'timing',
      'loadmess ' + [l.threshold, l.reset, l.hold, l.cooldown].join(' '),
      450,
      1,
      [''],
      155,
      191,
    );
    box(n('timing_label'), 'comment', [x + 155, 425, 201, 22], 1, [], {
      text: 'High / low %   hold / rest ms',
      textcolor: dim,
    });
    const unpack = obj('times', 'unpack f f i i', 488, 1, ['float', 'float', 'int', 'int'], 155, 170);
    wire(timer, unpack);
    if (l.shape !== 'follow') {
      const pct = obj('level', '* 100.', 450, 2, ['float'], 0, 105);
      const up = obj('rise', 'if $f1 >= $f2 then 1', 530, 2, [''], 0, 160);
      const down = obj('fall', 'if $f1 <= $f2 then 0', 530, 2, [''], 178, 160);
      const change = obj('threshold', 'change -1', 570, 1, ['int', 'int', 'int']);
      chain(clip, pct, up, change);
      chain(pct, down, change);
      wire(unpack, up, 0, 1);
      wire(unpack, down, 1, 1);
      shaped = change;
      if (l.shape === 'pulse') {
        const hit = obj('hit', 'sel 1', 610, 2, ['bang', '']);
        const once = obj('once', 'onebang 1', 650, 2, ['bang', 'bang']);
        const order = obj('start', 't b b b', 690, 1, ['bang', 'bang', 'bang']);
        const hold = obj('hold', 'delay 100', 730, 2, ['bang'], 105, 86);
        const rest = obj('rest', 'delay 100', 730, 2, ['bang'], 240, 86);
        const one = obj('on', 't 1', 730, 1, ['int'], 0, 70);
        const zero = obj('off', 't 0', 765, 1, ['int'], 105, 70);
        const result = obj('pulse', 'i', 799, 2, ['int']);
        chain(change, hit, once, order, rest);
        wire(order, one, 2);
        wire(order, hold, 1);
        wire(unpack, hold, 2, 1);
        wire(unpack, rest, 3, 1);
        wire(rest, once, 0, 1);
        chain(hold, zero, result);
        wire(one, result);
        shaped = result;
      }
    }
    const shift = l.shape === 'follow' ? 540 : l.shape === 'gate' ? 625 : 840;
    const curve = obj('curve', expressions[l.curve], shift, 1, [''], 0, 280);
    const dir = obj('direction', 'if $f1 >= $f2 then $f1 else out2 $f1', shift + 40, 2, ['', ''], 0, 270);
    const attack = obj('attack', 'pack 0. ' + l.attack, shift + 80, 2, [''], 0, 135);
    const release = obj('release', 'pack 0. ' + l.release, shift + 80, 2, [''], 165, 135);
    const ramp = obj('ramp', 'line 0. 10', shift + 120, 3, ['float', 'bang']);
    chain(shaped, curve, dir, attack, ramp);
    wire(dir, release, 1);
    wire(release, ramp);
    wire(ramp, dir, 0, 1);
    const meter = box(
      n('response'),
      'slider',
      [x + 194, shift + 165, 126, 22],
      1,
      [''],
      {
        orientation: 1,
        size: 1,
        floatoutput: 1,
        ignoreclick: 1,
        bgcolor: [0.18, 0.21, 0.3, 1],
        elementcolor: mint,
      },
      [576, y, 127, 22],
    );
    const output = obj('output', 'scale 0. 1. ' + l.low + '. ' + l.high + '.', shift + 165, 6);
    const value = box(n('result'), 'flonum', [x, shift + 210, 97, 23], 1, ['', 'bang'], { ignoreclick: 1 }, [
      714,
      y,
      74,
      24,
    ]);
    chain(ramp, output, value);
    wire(ramp, meter);
    label(n('time'), l.attack + ' ms ↑    ' + l.release + ' ms ↓', [576, y + 25, 210, 24], 12, mint);
  });
  label(
    'oa_footer',
    'Each route runs solo, including muted routes. Max uses linear ramps. Studio restores the blend and source timing.',
    [24, height - 66, 778, 22],
    12,
  );
  label(
    'oa_edit',
    'Unlock to edit the route boxes and scales. Save as .maxpat and reopen in Signals.',
    [24, height - 42, 778, 22],
    12,
    lavender,
  );
  return {
    fileversion: 1,
    appversion: { major: 9, minor: 0, revision: 8, architecture: 'x64', modernui: 1 },
    classnamespace: 'box',
    rect: [70, 70, 820, height],
    openinpresentation: 1,
    default_fontsize: 12,
    default_fontname: 'Arial',
    bgcolor: ink,
    autosave: 0,
    boxes,
    lines,
  };
}
export function exportMax(surface: Surface, lanes: Lane[]) {
  if (lanes.some(l=>l.target==='composition')) throw Error('Pattern pairs need a Signals session. Save the session to keep the two looks.');
  return JSON.stringify({ patcher: graph(surface, decode(encode(surface, lanes), surface)) }, null, 2);
}

// Some older .maxpat files write floats as 10. outside strings. A character
// scan keeps decimal points in object texts, escaped quotes and paths intact.
function patchJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    const parts: string[] = [];
    let quoted = false,
      from = 0;
    for (let i = 0; i < text.length; i++) {
      if (quoted && text[i] === '\\') {
        i++;
        continue;
      }
      if (text[i] === '"') quoted = !quoted;
      if (!quoted && text[i] === '.' && /\d/.test(text[i - 1]) && /[\s,\]}]/.test(text[i + 1])) {
        parts.push(text.slice(from, i + 1), '0');
        from = i + 1;
      }
    }
    parts.push(text.slice(from));
    return JSON.parse(parts.join(''));
  }
}
function parse(text: string) {
  if (!text || text.length > maxPatchSize || new TextEncoder().encode(text).length > maxPatchSize)
    throw Error('Choose a Max patch up to 5 MiB.');
  const g: Graph = patchJson(text)?.patcher;
  const buckets = new Map<string, number>();
  let objects = 0,
    lines = 0,
    nested = 0,
    detached = 0;
  function visit(p: Graph, depth: number) {
    if (!Array.isArray(p?.boxes) || !Array.isArray(p.lines ?? []) || depth > 24)
      throw Error('Invalid or deeply nested Max patch.');
    if ((objects += p.boxes.length) > 12000 || (lines += p.lines?.length ?? 0) > 24000)
      throw Error('Max patch exceeds the inspection budget.');
    const ids = new Set<string>();
    for (const row of p.boxes) {
      const b = row?.box;
      if (!b || typeof b.id !== 'string' || !b.id || ids.has(b.id) || typeof b.maxclass !== 'string')
        throw Error('Invalid or duplicate Max object.');
      ids.add(b.id);
      if (b.patcher) {
        nested++;
        visit(b.patcher, depth + 1);
      }
      const c =
        b.maxclass === 'newobj' && typeof b.text === 'string' ? b.text.trim().split(/\s+/, 1)[0] : b.maxclass;
      const group = /^(notein|ctlin|midiin|bendin|pgmin|polyin|touchin)$/.test(c)
        ? 'MIDI inputs'
        : /^(noteout|ctlout|midiout|bendout|pgmout)$/.test(c)
          ? 'MIDI outputs'
          : /^(udpsend|udpreceive|oscformat|oscparse|OpenSoundControl|osc-route)$/.test(c)
            ? 'UDP / OSC'
            : /^(js|jsui|v8|v8ui|node\.script)$/.test(c)
              ? 'Scripts'
              : c.startsWith('jit.')
                ? 'Jitter'
                : c.endsWith('~')
                  ? 'Audio'
                  : /^(slider|kslider|toggle|button|dial|flonum|number|live\.)/.test(c)
                    ? 'Controls & meters'
                    : c === 'comment'
                      ? 'Comments'
                      : 'Other objects';
      buckets.set(group, (buckets.get(group) ?? 0) + 1);
    }
    for (const item of p.lines ?? []) {
      const cord = item?.patchline;
      for (const endpoint of [cord?.source, cord?.destination]) {
        if (
          !Array.isArray(endpoint) ||
          endpoint.length !== 2 ||
          typeof endpoint[0] !== 'string' ||
          !Number.isSafeInteger(endpoint[1]) ||
          endpoint[1] < 0
        )
          throw Error('Invalid Max patch cord.');
        if (!ids.has(endpoint[0])) detached++;
      }
    }
  }
  visit(g, 0);
  return {
    g,
    objects,
    lines,
    nested,
    detached,
    tracks: [...buckets].map(([name, count]) => ({ name, count })),
  };
}

function settings(g: Graph) {
  const byName = new Map<string, Box>();
  const names = new Map<string, string>();
  for (const { box: b } of g.boxes) {
    if (typeof b.varname !== 'string' || !b.varname.startsWith('oa_')) continue;
    if (byName.has(b.varname)) throw Error('Duplicate Signals scripting name.');
    byName.set(b.varname, b);
    names.set(b.id, b.varname);
  }
  function words(name: string) {
    const value = byName.get(name)?.text;
    if (typeof value !== 'string' || value.length > 256) throw Error('Missing Signals box ' + name + '.');
    return value.trim().split(/\s+/);
  }
  if (!byName.has(version)) throw Error('Only route patches exported from Signals can be opened here.');
  const header = words(version),
    surface = header[2] as Surface,
    count = Number(header[3]);
  if (
    header.length !== 4 ||
    header[0] !== 'Signals' ||
    header[1] !== '1' ||
    !['stage', 'wall'].includes(surface) ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > limit
  )
    throw Error('Invalid Signals header.');
  function integer(s: string) {
    if (!/^-?\d{1,5}(?:\.0*)?$/.test(s)) throw Error('Use whole numbers in Signals settings.');
    return Number(s);
  }
  const lanes = Array.from({ length: count }, (_, i) => {
    const terms = (id: string) => words(key(i + 1, id));
    const [tag, source, target, zone, shape, on, channel, number, ...extra] = terms('route');
    if (
      tag !== 'Route' ||
      extra.length ||
      !['1', '0'].includes(on) ||
      (source === 'note' && number !== 'pitch')
    )
      throw Error('Invalid Signals route ' + (i + 1) + '.');
    const input = terms('calibration'),
      output = terms('output'),
      times = terms('timing');
    const expr = terms('curve').join(' ');
    const curve = Object.entries(expressions).find(([, v]) => expr === v)?.[0];
    if (!curve) throw Error('Unsupported response curve on route ' + (i + 1) + '.');
    return {
      source,
      target,
      zone,
      shape,
      on: on === '1',
      channel: integer(channel),
      number: source === 'note' ? integer(terms('pitch')[1]) : integer(number),
      inLow: integer(input[1]),
      inHigh: integer(input[2]),
      low: integer(output[3]),
      high: integer(output[4]),
      threshold: integer(times[1]),
      reset: integer(times[2]),
      hold: integer(times[3]),
      cooldown: integer(times[4]),
      attack: integer(terms('attack')[2]),
      release: integer(terms('release')[2]),
      curve,
    } as Lane;
  });
  // Rebuild from validated scalar values only. Require the declared routes
  // to be the ones actually wired, allowing Max to reorder or renumber boxes.
  const valid = decode(encode(surface, lanes), surface);
  const expected = graph(surface, valid);
  const expectedNames = new Map(expected.boxes.map(({ box: b }) => [b.id, b.varname!]));
  for (const { box: b } of expected.boxes) {
    const found = byName.get(b.varname!);
    if (!found || found.maxclass !== b.maxclass || found.patcher)
      throw Error('Missing or changed Signals object ' + b.varname + '.');
    if (
      b.maxclass === 'slider' &&
      (Number(found.size ?? 128) !== b.size ||
        Number(found.floatoutput ?? 0) !== b.floatoutput ||
        Number(found.min ?? 0) !== 0 ||
        Number(found.mult ?? 1) !== 1)
    )
      throw Error('Keep the original slider ranges on ' + b.varname + '.');
    if (b.maxclass === 'kslider' && (found.mode !== 2 || found.range !== 128 || (found.offset ?? 36) !== 0))
      throw Error('Keep the original touchscreen keyboard range and mode.');
    if (b.maxclass === 'newobj' && words(b.varname!).join(' ') !== b.text)
      throw Error(
        'Unsupported Max edit on ' + b.varname + '. Keep the original structure and decimal points.',
      );
  }
  const cords = (p: Graph, ids: Map<string, string>) =>
    (p.lines ?? [])
      .map(({ patchline: l }) => {
        const [a, x] = l.source,
          [b, y] = l.destination;
        if (!ids.has(a) || !ids.has(b) || l.disabled) throw Error('Unsupported or disabled Max connection.');
        return JSON.stringify([ids.get(a), x, ids.get(b), y]);
      })
      .sort();
  if (
    byName.size !== expected.boxes.length ||
    g.boxes.some(({ box: b }) => b.patcher || (!names.has(b.id) && b.maxclass !== 'comment')) ||
    JSON.stringify(cords(g, names)) !== JSON.stringify(cords(expected, expectedNames))
  )
    throw Error('The Max graph has changed. Keep the original Signals wiring and objects.');
  return { surface, lanes: valid };
}

export function readMax(text: string, surface: Surface): Lane[] {
  const data = settings(parse(text).g);
  if (data.surface !== surface)
    throw Error('Open this patch in ' + (data.surface === 'stage' ? 'Stage' : 'Wall Studio') + ' Signals.');
  return data.lanes;
}
export function scanMax(text: string) {
  const { g, objects, lines, nested, detached, tracks } = parse(text);
  const warnings: string[] = [];
  let surface: Surface | undefined;
  let title = 'Max patch · Inventory';
  const counted = (n: number, label: string) => n + ' ' + label + (n === 1 ? '' : 's');
  const info = [counted(objects, 'object'), counted(lines, 'cord'), counted(nested, 'embedded patcher')];
  try {
    const data = settings(g);
    surface = data.surface;
    title = 'Signals · ' + (surface === 'stage' ? 'Stage' : 'Wall Studio');
    info.unshift(counted(data.lanes.length, 'route'));
    warnings.push(
      surface === 'stage'
        ? 'Open in Signals to review routes in bypass.'
        : 'Open this patch in Wall Studio → Signals.',
    );
  } catch (e) {
    warnings.push('Inventory only. ' + (e instanceof Error ? e.message : 'Unsupported Max structure.'));
  }
  if (detached)
    warnings.push(
      counted(detached, 'patch cord endpoint') +
        (detached === 1 ? ' has' : ' have') +
        ' no corresponding box.',
    );
  warnings.push('No Max code runs here. External dependencies, devices and ports stay disconnected.');
  return { title, info: info.join(' · '), warnings, tracks, surface };
}
