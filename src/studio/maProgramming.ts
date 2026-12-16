import type { Element, Node } from '@xmldom/xmldom';

type Row = [string, unknown];
type Inventory = { scope: string; rows: Row[]; guards: Row[]; notes: string[] };
const children = (parent: Element) =>
  Array.from(parent.childNodes).filter((child): child is Element => child.nodeType === 1);
const is = (node: Element, name: string) => !node.namespaceURI && node.nodeName === name;
const attr = (node: Element, key: string) => node.getAttribute(key) ?? '';
const canonicalId = (raw: string) => {
  const v = raw.trim();
  return /^\d{1,9}(?:\.\d{1,3})?$/.test(v) ? String(Number(v)) : undefined;
};
// Preserve exact decimal precision without rounding absolute values or slot IDs.
function decimal(raw: string) {
  if (raw.length > 128) return raw;
  const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(raw.trim());
  if (!m) return raw;
  const whole = m[2].replace(/^0+(?=\d)/, ''),
    frac = m[3]?.replace(/0+$/, '');
  return (m[1] === '-' && (whole !== '0' || frac) ? '-' : '') + whole + (frac ? '.' + frac : '');
}
function time(raw: string) {
  const m = /^(?:(\d{1,3})d)?(?:(\d{1,4})h)?(?:(\d{1,5})m)?(\d{1,8})(\.\d{1,9})?$/.exec(raw.trim());
  if (
    !m ||
    (m[1] && +m[2] >= 24) ||
    ((m[1] || m[2]) && +m[3] >= 60) ||
    ((m[1] || m[2] || m[3]) && +m[4] >= 60)
  )
    return raw;
  return decimal(
    String(((+(m[1] || 0) * 24 + +(m[2] || 0)) * 60 + +(m[3] || 0)) * 60 + +m[4]) + (m[5] || ''),
  );
}

type Lane = { cue: string; owner: string; through: string; key: string };
const timing =
  /^(?:(?:Cue|In|Out|Snap|Cmd|Command|MIB|Individual)?(?:Fade|Delay)|TrigTime|TriggerTime|Duration|Time)$/;
const numeric =
  /^(?:Absolute|AbsolutePhys|Relative|RelativePhys|Trans|Width|Accel|Decel|Speed|Phase|Measure)$/;
const isOn = (text: string) => /^(?:yes|true|1)$/i.test(text.trim());
const guidLink =
  /^(?:Target|Source|Parent|Reference|Ref|Part|Cue|Sequence|Timecode|Track|Range|Event)Guid$/i;

function resolveGuid(guids: Map<string, string | null>, value: string) {
  const key = value.trim().toUpperCase();
  if (!guids.has(key)) return value;
  const linked = guids.get(key);
  if (!linked) throw Error('Ambiguous reference to a repeated grandMA3 GUID.');
  return { link: linked };
}

// Keep the editable Goto count separate from a structural check of the entire
// timecode export. An unchanged destination name cannot establish which cue a
// RealtimeCmd addresses, which clock advances it or what other tracks execute.
type TimecodeTrack = {
  origin: number;
  events: readonly { field: Element; destination?: string }[];
};

export function maTimecodeGuards(timeline: Element, tracks: readonly TimecodeTrack[]): Row[] {
  const wrapper = timeline.parentNode as Element;
  if (!is(timeline, 'Timecode') || !wrapper || !is(wrapper, 'GMA3'))
    throw Error('Expected a grandMA3 timecode export.');
  const guards: Row[] = [];
  // The public inventory reports clocks and resolved Goto names in sorted
  // playback order. Bind that ordinal back to its XML position, so changing
  // the order cannot silently reassign the associated command payload.
  const playback = new Map<Element, { index: number; named: boolean }>();
  for (const track of tracks)
    if (!track.origin)
      track.events.forEach((e, index) =>
        playback.set(e.field, { index, named: e.destination !== undefined }),
      );
  const known = new Map<Element, string>();
  const guids = new Map<string, string | null>();
  const chain = new Map<string, string[]>([
    ['Timecode', ['TrackGroup']],
    ['TrackGroup', ['MarkerTrack', 'Track']],
    ['Track', ['TimeRange']],
    ['TimeRange', ['CmdSubTrack']],
    ['CmdSubTrack', ['CmdEvent']],
  ]);
  function bind(el: Element, path: string) {
    known.set(el, path);
    const guid = attr(el, 'Guid').trim().toUpperCase();
    if (guid) guids.set(guid, guids.has(guid) ? null : path);
    const tags = chain.get(el.nodeName);
    if (!tags) return;
    const positions = new Map<string, number>();
    for (const child of children(el)) {
      if (child.namespaceURI || !tags.includes(child.nodeName)) continue;
      const n = (positions.get(child.nodeName) ?? 0) + 1;
      positions.set(child.nodeName, n);
      bind(child, path + ' / ' + child.nodeName + ' ' + n);
    }
  }
  bind(timeline, 'Timecode');
  function visit(el: Element, depth = 0): unknown {
    if (depth > 64) throw Error('Review a shallower grandMA3 timecode export (up to 64 levels).');
    const path = known.get(el);
    const event = playback.get(el);
    const properties: [string, unknown][] = [];
    for (const a of Array.from(el.attributes)) {
      let value: unknown = a.value;
      if (!a.namespaceURI) {
        if ((path && a.name === 'Guid') || (el === wrapper && a.name === 'DataVersion')) continue;
        if (event && (a.name === 'Time' || (event.named && a.name === 'CueDestination'))) continue;
        if (!el.namespaceURI && guidLink.test(a.name)) value = resolveGuid(guids, a.value);
        if (
          path &&
          ((is(el, 'CmdEvent') && a.name === 'Time') ||
            ((el === timeline || is(el, 'TimeRange')) && a.name === 'Duration'))
        )
          value = time(a.value);
      }
      properties.push([a.name, value]);
    }
    properties.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const contents: unknown[] = [];
    let text = '';
    const flush = () => {
      if (text.trim() || (text && !el.firstChild?.nextSibling)) contents.push(text);
      text = '';
    };
    for (let node: Node | null = el.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 3 || node.nodeType === 4) text += node.nodeValue ?? '';
      if (node.nodeType !== 1) continue;
      flush();
      contents.push(visit(node as Element, depth + 1));
    }
    flush();
    const record = [el.nodeName, Object.fromEntries(properties), contents, event?.index];
    if (!path) return record;
    guards.push([path, record]);
    return { owner: path };
  }
  guards.push(['Timecode file dependencies and extra records', visit(wrapper)]);
  return guards;
}

/** Reconcile an already parsed grandMA3 Sequence. The public count stays at
 * positive integer slots. Out-of-band records go into the comparison guards.
 * No command, recipe, dependency or external reference is ever executed. */
export function maProgramming(sequence: Element, inherited: string[] = []): Inventory {
  if (!is(sequence, 'Sequence')) throw Error('Expected a grandMA3 sequence.');
  const rows: Row[] = [],
    guards: Row[] = [],
    notes = inherited.slice();
  const guids = new Map<string, string | null>();
  const identifiers = new Map<Element, string>();
  const cueIds = new Set<string>();
  let anonymous = 0;
  function bind(el: Element, key: string) {
    identifiers.set(el, key);
    const guid = attr(el, 'Guid').trim().toUpperCase();
    if (!guid) return;
    guids.set(guid, guids.has(guid) ? null : key);
  }
  bind(sequence, 'Sequence');
  const cues = children(sequence).filter((c) => is(c, 'Cue'));
  for (const cue of cues) {
    const id = canonicalId(attr(cue, 'No'));
    const key =
      id !== undefined
        ? 'Cue ' + id
        : !attr(cue, 'No') && attr(cue, 'Name') === 'OffCue'
          ? 'OffCue'
          : 'Unnumbered cue ' + ++anonymous;
    if (cueIds.has(key)) throw Error('Duplicate sequence slot ' + key + '.');
    cueIds.add(key);
    bind(cue, key);
    const parts = new Set<string>();
    for (const [i, part] of children(cue)
      .filter((p) => is(p, 'Part'))
      .entries()) {
      const no = canonicalId(attr(part, 'No'));
      const name = key + ' / Part ' + (no ?? '#' + (i + 1));
      if (parts.has(name)) throw Error('Duplicate ' + name + '.');
      parts.add(name);
      bind(part, name);
    }
  }

  let commands = 0,
    opaque = 0,
    orphan = 0,
    steps = 0,
    recipes = 0,
    phasers = 0,
    unresolved = 0;
  const lanes = new Map<Element, Lane>();
  let carried = 0;
  function attributes(el: Element, omit: string[] = [], native = false) {
    const entries: [string, unknown][] = [];
    for (const a of Array.from(el.attributes)) {
      const key = a.name;
      let value: unknown = a.value;
      if (!a.namespaceURI && omit.includes(key)) continue;
      if (!a.namespaceURI && native) {
        if (timing.test(key)) value = time(a.value);
        if ((is(el, 'Step') || is(el, 'Phaser')) && numeric.test(key)) value = decimal(a.value);
        if (key === 'Command' && a.value) commands++;
      }
      // Dependencies may also live beside Sequence at the file root. A
      // formerly local reference left dangling after renumbering is a change.
      if (!a.namespaceURI && !el.namespaceURI && guidLink.test(key)) value = resolveGuid(guids, a.value);
      entries.push([key, value]);
    }
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries);
  }

  // Keep namespaced tags, unknown properties, descendants, significant text,
  // anonymous members, repeated keys and child order. Only layout whitespace
  // between XML elements and serialization details are insignificant.
  function content(el: Element, native: boolean, depth = 0, skip?: (child: Element) => boolean): unknown[] {
    if (depth > 64) throw Error('Review a shallower grandMA3 sequence (up to 64 levels).');
    const out: unknown[] = [];
    let pending = '';
    let run: string[] = [];
    const flushRun = () => {
      if (run.length) out.push(['Phaser references', run.sort()]);
      run = [];
    };
    const flush = () => {
      if (pending.trim() || (!out.length && !el.firstChild?.nextSibling && pending)) {
        flushRun();
        out.push(pending);
      }
      pending = '';
    };
    for (let child: Node | null = el.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3 || child.nodeType === 4) pending += child.nodeValue ?? '';
      if (child.nodeType !== 1) continue;
      flush();
      const item = child as Element;
      if (skip?.(item)) continue;
      const known =
        native &&
        !item.namespaceURI &&
        /^(PresetData|Phaser|Step|PhaserRecipe|PhaserRecipeSteps|PhaserRecipeStep|PhaserRecipeValueSource|DependencyExport|Dependency|NullChild)$/.test(
          item.nodeName,
        );
      if (!known && native) opaque++;
      if (known && is(item, 'PhaserRecipe')) recipes++;
      if (known && is(item, 'Step')) steps++;
      const settings = attributes(item, [], known);
      const values = content(item, known, depth + 1);
      const lane = lanes.get(item);
      if (lane) {
        const identifier = lane.owner + ' / Phaser ' + lane.key;
        if (lane.through !== lane.cue) carried++;
        guards.push([identifier, { through: lane.through, settings, values }]);
        // Retain the owning container in the part record. Two independently
        // keyed fixture values in the same block may trade XML storage order.
        run.push(lane.key);
      } else {
        flushRun();
        out.push([item.nodeName, settings, values]);
      }
    }
    flush();
    flushRun();
    return out;
  }
  function guard(key: string, el: Element, omit: string[], skip: (child: Element) => boolean) {
    const properties = attributes(el, omit, true);
    const body = content(el, true, 0, skip);
    if (Object.keys(properties).length || body.length) guards.push([key, { properties, body }]);
  }

  // Compare stored values directly. Under explicit forward tracking, also
  // report how far a clearly identified move can carry before replacement
  // or release. No inference across recipes, patch personalities or wrap.
  const tracking = isOn(attr(sequence, 'Tracking'));
  const active = new Map<string, Lane>();
  let previous = '';
  const finish = () => {
    for (const move of active.values()) move.through = previous;
    active.clear();
  };
  const ordered = cues
    .filter((c) => Number(canonicalId(attr(c, 'No'))) > 0)
    .sort((a, b) => Number(attr(a, 'No')) - Number(attr(b, 'No')));
  for (const cue of ordered) {
    const key = identifiers.get(cue)!;
    if (!tracking || isOn(attr(cue, 'Release'))) finish();
    const taken = new Map<string, Element>();
    for (const part of children(cue).filter((p) => is(p, 'Part'))) {
      const owner = identifiers.get(part)!;
      const blocks = children(part).filter((data) => is(data, 'PresetData'));
      const direct = children(part).filter((data) => is(data, 'Phaser'));
      for (const phaser of [
        ...direct,
        ...blocks.flatMap((block) => children(block).filter((p) => is(p, 'Phaser'))),
      ]) {
        phasers++;
        const ids = ['IDType', 'ID', 'Attribute', 'Selective', 'Subfixture'].map((k) =>
          attr(phaser, k).trim(),
        );
        if (!ids[1] || !ids[2] || ids.some((v) => v.length > 128)) {
          unresolved++;
          continue;
        }
        const lane = JSON.stringify(ids);
        if (taken.has(lane)) {
          unresolved++;
          lanes.delete(taken.get(lane)!);
          active.delete(lane);
          continue;
        }
        taken.set(lane, phaser);
        const prior = active.get(lane);
        if (prior) prior.through = previous;
        active.delete(lane);
        const move = { cue: key, owner, through: key, key: lane };
        lanes.set(phaser, move);
        if (tracking && !isOn(attr(phaser, 'Release'))) active.set(lane, move);
      }
    }
    previous = key;
  }
  finish();

  if (attr(sequence, 'Name')) notes.push('Sequence pool label · ' + attr(sequence, 'Name').slice(0, 160));
  guard('Sequence settings and unassigned data', sequence, ['Guid', 'Name'], (child) => is(child, 'Cue'));
  const root = sequence.parentNode;
  if (root?.nodeType === 1) {
    const wrapper = root as Element;
    const extras = content(wrapper, false, 0, (child) => child === sequence);
    const metadata = attributes(wrapper, ['DataVersion']);
    if (extras.length || Object.keys(metadata).length) {
      guards.push(['Sequence file dependencies and extra records', [metadata, extras]]);
      orphan++;
    }
  }
  for (const cue of cues) {
    const key = identifiers.get(cue)!;
    const id = canonicalId(attr(cue, 'No'));
    const parts = children(cue).filter((p) => is(p, 'Part'));
    const positive = id !== undefined && Number.isInteger(+id) && +id > 0;
    if (parts.every((p) => canonicalId(attr(p, 'No')) !== undefined))
      parts.sort((p, q) => Number(attr(p, 'No')) - Number(attr(q, 'No')));
    const labels = [
      attr(cue, 'Name'),
      parts.map((p) => [canonicalId(attr(p, 'No')) ?? null, attr(p, 'Name')]),
    ];
    (positive ? rows : guards).push([key, labels]);
    const omit = ['Guid', 'Name'];
    if (id !== undefined) omit.push('No');
    guard(key + ' / Cue settings', cue, omit, (child) => is(child, 'Part'));
    for (const part of parts) {
      const omit = ['Guid', 'Name'];
      if (canonicalId(attr(part, 'No')) !== undefined) omit.push('No');
      guard(identifiers.get(part)!, part, omit, () => false);
    }
  }
  if (phasers || recipes || steps)
    notes.push(
      phasers +
        ' direct phasers · ' +
        steps +
        ' stored steps · ' +
        recipes +
        ' recipes. Stored values compared without simulating the desk.',
    );
  if (carried)
    notes.push(
      carried +
        ' direct moves may track forward. Spans end before a replacement or release, excluding wrap and other playbacks.',
    );
  if (unresolved)
    notes.push(
      unresolved + ' phaser rows lack an unambiguous tracking key. Check their stored data separately.',
    );
  if (opaque || orphan || anonymous)
    notes.push(
      'Additional or unassigned XML retained for structural comparison. Review external links on the desk.',
    );
  if (commands) notes.push(commands + ' command fields compared as text only.');
  return { scope: 'Sequence cues, parts, timing, tracking and stored programming', rows, guards, notes };
}
