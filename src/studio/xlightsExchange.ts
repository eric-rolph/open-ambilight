import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom';
import { validateCueStack, type Show } from './model';

const limit = 16 * 1024 * 1024;
const children = (node: Element, tag: string) =>
  Array.from(node.childNodes).filter((item): item is Element => item.nodeType === 1 && item.nodeName === tag);
function single(node: Element, tag: string) {
  const items = children(node, tag);
  if (items.length !== 1) throw Error('Expected one ' + tag + ' in the xLights sequence.');
  return items[0];
}

function parse(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > limit) throw Error('Choose an xLights sequence up to 16 MiB.');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const bom = text.startsWith('\uFEFF') ? 1 : 0;
  const source = text.slice(bom);
  const encoding = source.match(/^<\?xml\s+[^?]*encoding\s*=\s*["']([^"']+)["']/i)?.[1];
  if ((encoding && !/^utf-?8$/i.test(encoding)) || /<!ENTITY|<!DOCTYPE|\x00/i.test(source))
    throw Error('Choose UTF-8 sequence XML without DTDs or entities.');
  const doc = new DOMParser({ locator: true, onError: onWarningStopParsing }).parseFromString(
    source,
    'application/xml',
  );
  const root = doc.documentElement;
  if (!root || root.nodeName !== 'xsequence' || root.getAttribute('FixedPointTiming') !== '1')
    throw Error('Choose a fixed-point xLights .xsq sequence.');
  const head = single(root, 'head'),
    display = single(root, 'DisplayElements'),
    effects = single(root, 'ElementEffects');
  const seconds = single(head, 'sequenceDuration').textContent?.trim() ?? '';
  const frame = Number(
    single(head, 'sequenceTiming')
      .textContent?.trim()
      .match(/^(\d{1,4})\s*ms$/i)?.[1],
  );
  if (!/^\d+(?:\.\d+)?$/.test(seconds) || !(+seconds > 0 && +seconds <= 86400 && frame >= 1 && frame <= 1000))
    throw Error('Check the xLights duration and frame interval in milliseconds.');
  const duration = Math.round(+seconds * 1000);
  const used = new Set<string>(),
    timing = new Set<string>(),
    tracks = new Map<string, Element[]>();
  for (const block of [display, effects]) {
    for (const el of children(block, 'Element')) {
      const name = el.getAttribute('name') ?? '';
      used.add(name.toLowerCase());
      if (block !== effects || el.getAttribute('type') !== 'timing') continue;
      if (!name.trim() || name.length > 256 || timing.has(name))
        throw Error('Name every xLights timing track uniquely.');
      timing.add(name);
      const layers = children(el, 'EffectLayer');
      if (layers.length === 1 && !el.hasAttribute('fixed')) tracks.set(name, children(layers[0], 'Effect'));
    }
  }
  return { text, bom, tracks, used, duration, frame, display, effects, root };
}

/** Offer regular, single-layer timing tracks. Lyrics, models and fixed grids are kept in the original. */
export function scanXlights(bytes: Uint8Array) {
  return Array.from(parse(bytes).tracks, ([name, items]) => ({ name, count: items.length }));
}
function millis(item: Element, key: string) {
  const value = item.getAttribute(key) ?? '';
  if (!/^\d{1,9}$/.test(value)) throw Error('Check the xLights timing marks in milliseconds.');
  return Number(value);
}

export function reviewXlights(show: Show, bytes: Uint8Array, name: string) {
  const { tracks, duration, frame } = parse(bytes);
  const marks = tracks.get(name);
  if (!marks) throw Error('Choose one named, single-layer xLights timing track.');
  if (marks.length !== show.cues.length)
    throw Error(
      'Match one timing mark to each cue. This track has ' +
        marks.length +
        ' for ' +
        show.cues.length +
        ' cues.',
    );
  let previous = 0,
    changed = 0;
  const warnings = [
    'Marks match by row order. Studio keeps cue names and triggers.',
  ];
  if (Math.abs(show.duration * 1000 - duration) > frame)
    warnings.push('Sequence and show lengths differ. Times are absolute from zero and are never scaled.');
  const cues = marks.map((mark, index) => {
    const start = millis(mark, 'startTime'),
      end = millis(mark, 'endTime');
    if (index === 0 && start !== 0) throw Error('The first xLights timing mark must start at zero.');
    if (
      start < previous ||
      end <= start ||
      end > duration + frame ||
      start >= duration ||
      start / 1000 >= show.duration
    )
      throw Error('Use increasing, non-overlapping timing marks with all starts inside both timelines.');
    previous = end;
    const cue = show.cues[index];
    if (Math.abs(cue.time - start / 1000) < 1e-9) return cue;
    changed++;
    return { ...cue, time: start / 1000 };
  });
  const result = { ...show, cues };
  validateCueStack(result);
  if (cues.some((cue, i) => cue.time + cue.fade > (cues[i + 1]?.time ?? show.duration)))
    warnings.push('Some fades extend past the new boundaries. Check the transitions before playback.');
  const preview = cues.map((cue, i) => ({
    number: i + 1,
    name: cue.name,
    fileName: marks[i].getAttribute('label') ?? undefined,
    before: show.cues[i].time.toFixed(4) + ' s',
    after: cue.time.toFixed(4) + ' s',
  }));
  return { show: result, rows: cues.length, changed, warnings, preview };
}

const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export function saveXlights(show: Show, bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  validateCueStack(show);
  const { text, bom, used, frame, duration, display, effects } = parse(bytes);
  if (show.duration * 1000 > duration + 0.0001)
    throw Error('Choose a sequence at least as long as this show.');
  const stem = 'Open Ambilight cues';
  let name = stem;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = stem + ' ' + i;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const starts = show.cues.map((c) => Math.round((c.time * 1000) / frame) * frame);
  starts.push(
    Math.min(Math.round((show.duration * 1000) / frame) * frame, Math.floor(duration / frame) * frame),
  );
  const marks = show.cues.map((cue, i) => {
    if (starts[i + 1] <= starts[i])
      throw Error('Two boundaries collapse on this frame grid. Use a faster xLights sequence.');
    if (/[\ud800-\udfff\ufffe\uffff]/u.test(cue.name)) throw Error('Check the XML characters in cue names.');
    return (
      '<Effect label="' +
      escape(cue.name) +
      '" startTime="' +
      starts[i] +
      '" endTime="' +
      starts[i + 1] +
      '"/>'
    );
  });
  // Insert by the parser's original line/column. XML serialization would rewrite vendor data.
  const lines = [bom];
  for (const m of text.matchAll(/\r\n?|\n/g)) lines.push(m.index + m[0].length);
  function insert(parent: Element, content: string) {
    const offset = lines[(parent.lineNumber ?? 0) - 1] + (parent.columnNumber ?? 0) - 1;
    const tag = parent.nodeName;
    const opening = new RegExp('<' + tag + '\\s*(/?)>', 'y');
    opening.lastIndex = offset;
    const matched = opening.exec(text);
    if (!matched || matched.index !== offset)
      throw Error('Unable to locate ' + tag + ' in the source sequence.');
    return {
      offset,
      end: opening.lastIndex,
      fragment:
        (matched[1] ? '<' + tag + '>' : matched[0]) +
        nl +
        '    ' +
        content +
        (matched[1] ? nl + '  </' + tag + '>' : ''),
    };
  }
  const inserts = [
    insert(
      display,
      '<Element collapsed="0" type="timing" name="' + name + '" visible="1" views="Master View" active="0"/>',
    ),
    insert(
      effects,
      '<Element type="timing" name="' +
        name +
        '">' +
        nl +
        '      <EffectLayer>' +
        nl +
        '        ' +
        marks.join(nl + '        ') +
        nl +
        '      </EffectLayer>' +
        nl +
        '    </Element>',
    ),
  ].sort((a, b) => b.offset - a.offset);
  let result = text;
  for (const { offset, end, fragment } of inserts)
    result = result.slice(0, offset) + fragment + result.slice(end);
  const out = new TextEncoder().encode(result);
  if (parse(out).tracks.get(name)?.length !== show.cues.length)
    throw Error('Could not verify the new timing track.');
  return out;
}

export const xlightsScope = 'xLights frame grid, timing tracks and marks, model effects, display and sequence settings';

// Match regular timing tracks by name. Preserve all other elements, including
// effect and palette databases, in order. Never serialize their content into a report.
export function xlightsInventory(bytes: Uint8Array) {
  const { root, tracks, duration, frame, display, effects } = parse(bytes);
  type Row = [string, unknown];
  const rows: Row[] = [['Sequence duration and frame interval (ms)', [duration, frame]]];
  const guards: Row[] = [];
  const marks = new Set<Element>();
  const separate = new Set<Element>();
  let ordinal = 0;
  for (const [name, items] of tracks) {
    for (const [i, item] of items.entries()) {
      if (++ordinal > 100000) throw Error('Use up to 100,000 timing marks per sequence.');
      const key = 'Track ' + JSON.stringify(name) + ' / mark ' + (i + 1);
      rows.push([key, [millis(item, 'startTime'), millis(item, 'endTime')]]);
      guards.push(['Settings / ' + key + ' label', item.getAttribute('label')]);
      marks.add(item);
    }
  }
  // Skip only the three fields already checked above. Preserve the order of
  // the timing tracks in the guard, including their display and layer settings.
  function collect(el: Element, depth: number): unknown {
    if (depth > 128) throw Error('xLights XML nesting exceeds 128 levels.');
    const attrs = Array.from(el.attributes)
      .filter(a => !marks.has(el) || !['startTime', 'endTime', 'label'].includes(a.name))
      .map(a => [a.name, a.value])
      .sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0);
    const parts: unknown[] = [el.nodeName, attrs];
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1) {
        if (!separate.has(c as Element)) parts.push(collect(c as Element, depth + 1));
      }
      else if (c.nodeType !== 8 && (c.nodeType !== 3 || c.nodeValue?.trim()))
        parts.push([c.nodeType, c.nodeName, c.nodeValue]);
    }
    return parts;
  }
  // A new timing lane must not claim unrelated palette or model changes.
  // Keep non-timing ordinals stable when inserting lanes ahead of models.
  for (const [table, part] of [[display, 'Display'], [effects, 'Effects']] as const) {
    let index = 0;
    const order: string[] = [];
    for (const el of children(table, 'Element')) {
      const name = el.getAttribute('name') ?? '';
      const timing = el.getAttribute('type') === 'timing' && tracks.has(name);
      const label = timing ? 'track ' + JSON.stringify(name) : 'element ' + ++index;
      separate.add(el);
      order.push(label);
      guards.push(['Settings / ' + part + ' / ' + label, collect(el, 0)]);
    }
    guards.push(['Settings / ' + part + ' order', order]);
  }
  guards.push(['Settings / Sequence structure, effects and metadata', collect(root, 0)]);
  return { scope: xlightsScope, rows, guards };
}
