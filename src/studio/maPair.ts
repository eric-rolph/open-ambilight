import type { Element } from '@xmldom/xmldom';
import type { Changes } from './fileExchange';
import { maXmlCopy, parseMaObjectXml } from './maObjects';
import { validateCueStack, type Show } from './model';

function fail(message: string): never {
  throw Error('grandMA3 pair · ' + message);
}
const attrs = (el: Element, key: string) => el.getAttribute(key) ?? '';
const canonical = (name: string) => name.trim().normalize().toLowerCase();
const unique = (names: string[]) => new Set(names.map(canonical)).size === names.length;
// Secondary commands can use a numeric object address or the full pool
// path. Compare components, including zero-padded numeric aliases, without
// mistaking the neighboring sequence 440 for sequence 44.
function address(value: string) {
  const raw = canonical(value);
  if (!/^\d+(?:\.\d+)*$/.test(raw)) return raw;
  return raw.split('.').map((part) => part.replace(/^0+(?=\d)/, '')).join('.');
}

// A paired edit changes both the key used by the single-object timecode
// reader and the value it resolves to. Bind both files before any editing.
// Only use the observed numeric reference shape when corroborated by the
// target, cue number, display name and every other event in the track.
function pair(seq: Uint8Array, tc: Uint8Array) {
  const source = parseMaObjectXml(seq);
  const timeline = parseMaObjectXml(tc);
  if (source?.kind !== 'sequence' || timeline?.kind !== 'timecode')
    return fail('Choose one Sequence and its matching Timecode XML.');
  const version = (el: Element) => el.ownerDocument!.documentElement!.getAttribute('DataVersion');
  if (version(source.object) !== version(timeline.object))
    fail('Export both objects from the same console version.');
  const name = attrs(source.object, 'Name');
  if (!name.trim() || name !== name.trim() || name.includes('.Sequences.') || name.length > 256)
    fail('Use an unambiguous named sequence.');
  const labels = [...source.labels].sort((a, b) => a.number - b.number);
  if (labels.some((l) => !l.value)) fail('Pairing needs named whole-number cues. Fill blank labels first.');
  if (!unique(labels.map((l) => l.value))) fail('Give each numbered cue a unique label.');
  const numbered = new Set(labels.map((l) => l.fields[0]));
  for (const el of Array.from(source.object.getElementsByTagName('Cue'))) {
    if (numbered.has(el)) continue;
    const no = attrs(el, 'No').trim();
    if ((!no && attrs(el, 'Name') === 'OffCue') || /^0+(?:\.0+)?$/.test(no)) continue;
    fail('Pairing needs named whole-number cues. Use a single export for partial matches.');
  }
  const sameTarget = Array.from(timeline.object.getElementsByTagName('Track')).filter((el) => {
    const match = /^ShowData\.DataPools\.([^.]+)\.Sequences\.(.+)$/.exec(attrs(el, 'Target'));
    // A numeric target might refer to the same sequence. Avoid a copy with
    // stale addresses in a second unresolved track.
    if (!match || /^\d+$/.test(match[2].trim())) fail('Unresolved track target. Export a named sequence track.');
    return canonical(match[2]) === canonical(name);
  });
  if (sameTarget.length !== 1 || !attrs(sameTarget[0], 'Target').endsWith('.Sequences.' + name))
    fail('Exactly one named track target must match the sequence name.');
  const track = sameTarget[0];
  const tracks = timeline.tracks.filter((t) => track.contains(t.events[0].field));
  const events = tracks[0]?.events;
  if (
    !events ||
    events.length !== labels.length ||
    events.length !== track.getElementsByTagName('CmdEvent').length ||
    events.length !== track.getElementsByTagName('RealtimeCmd').length ||
    events.some((event) => !event.destination)
  )
    fail(
      'Pairing needs one explicit Goto per numbered cue in a single supported range. Go+ or mixed commands cannot be paired.',
    );
  let prefix = '';
  for (const [i, event] of events.entries()) {
    const label = labels[i];
    if (event.destination !== label.value || (i && event.at <= events[i - 1].at))
      fail('Check destination names and order. Each sequence cue needs one distinct Goto time in cue order.');
    const commands = event.field.getElementsByTagName('RealtimeCmd');
    if (commands.length !== 1) fail('Ambiguous command on cue ' + label.number + '.');
    const cmd = commands[0];
    const ref = /^((?:\d{1,10}\.){2}(?:\d{1,10}\.\d{1,10}\.)?\d{1,10})\.(\d{1,10})$/.exec(
      attrs(cmd, 'ValCueDestination'),
    );
    if (
      !ref ||
      ref[2] !== String(label.number * 1000) ||
      (prefix && prefix !== ref[1]) ||
      (cmd.hasAttribute('Object') && attrs(cmd, 'Object') !== ref[1])
    )
      fail('Missing or conflicting numeric destination for cue ' + label.number + '.');
    prefix = ref[1];
  }
  const owned = new Set(events.map((e) => e.field.getElementsByTagName('RealtimeCmd')[0]));
  const paths = [prefix, attrs(track, 'Target')].map(address);
  for (const cmd of Array.from(timeline.object.getElementsByTagName('RealtimeCmd'))) {
    if (owned.has(cmd)) continue;
    for (const key of ['ValCueDestination', 'Object']) {
      const ref = address(attrs(cmd, key));
      if (paths.some((path) => ref === path || ref.startsWith(path + '.')))
        fail('Another command references this sequence. Export a single dedicated track.');
    }
  }
  return { source, timeline, labels, tracks };
}

export function scanMaPair(sequence: Uint8Array, timecode: Uint8Array) {
  const { labels, tracks } = pair(sequence, timecode);
  return {
    tracks: tracks.map(({ name, count }) => ({ name, count })),
    count: labels.length,
    warnings: [
      'Cue numbers map to Studio positions. Copies update cue names, matching part names, Goto labels and times. Verify the original pool and sequence on the desk.',
      'Studio never runs commands. Copies retain all commands and external references. Check both trusted files together offline before use.',
      ...(labels[0].number === 1 && tracks.length > 1
        ? ['Choose first event = 0 s to retain the console lead-in before Studio cue 1.']
        : []),
    ],
  };
}

function bind(show: Show, seq: Uint8Array, tc: Uint8Array, track?: string) {
  const data = pair(seq, tc);
  const selected =
    (track === undefined ? data.tracks[0] : data.tracks.find((t) => t.name === track)) ??
    fail('Select a clock from this pair.');
  if (data.labels.some((l) => l.number > show.cues.length))
    fail('A source cue number is missing from the Studio stack.');
  const first = data.labels[0].number;
  if ((first === 1) !== (selected.origin === selected.events[0].at))
    fail('Cue 1 must be at zero. Check the first-event clock and source cue numbers.');
  return { ...data, selected };
}

export function reviewMaPair(show: Show, seq: Uint8Array, tc: Uint8Array, track?: string): Changes {
  const { selected, labels } = bind(show, seq, tc, track);
  const cues = [...show.cues];
  let changed = 0;
  const preview = labels.map(({ value, number }, i) => {
    const cue = cues[number - 1];
    const ms = selected.events[i].at - selected.origin;
    const fileTime = ms / 1000;
    const time = Math.round(cue.time * 1000) === ms ? cue.time : fileTime;
    if (fileTime >= show.duration)
      fail('Cue ' + number + ' exceeds the Studio duration. Check the selected clock.');
    if (value !== cue.name || cue.time !== time) {
      cues[number - 1] = { ...cue, name: value, time };
      changed++;
    }
    return {
      number,
      name: cue.name,
      before: cue.name + ' · ' + Math.round(cue.time * 1000) / 1000 + ' s',
      after: value + ' · ' + fileTime + ' s',
      fileTime,
      fileName: value,
    };
  });
  const next = { ...show, cues };
  const covered = new Set(labels.map((l) => l.number));
  const incoming = new Set(labels.map((l) => canonical(l.value)));
  if (cues.some((cue, i) => !covered.has(i + 1) && incoming.has(canonical(cue.name))))
    fail('A destination also names an unpaired Studio cue. Give it a distinct name.');
  validateCueStack(next);
  const warnings =
    labels.length !== cues.length
      ? [cues.length - labels.length + ' Studio cues outside this pair stay unchanged.']
      : [];
  return { show: next, changed, rows: preview.length, warnings, preview };
}

export function saveMaPair(show: Show, seq: Uint8Array, tc: Uint8Array, track?: string) {
  validateCueStack(show);
  const { source, timeline, selected, labels } = bind(show, seq, tc, track);
  if (!unique(labels.map((l) => show.cues[l.number - 1].name)))
    fail('Resolve repeated Studio names before writing a pair.');
  const names = maXmlCopy(source.raw),
    times = maXmlCopy(timeline.raw);
  const matches = new Map(labels.map((l, i) => [l.number - 1, selected.events[i]]));
  for (const [i, l] of labels.entries()) {
    const name = show.cues[l.number - 1].name;
    names.label(l, name);
    times.destination(selected.events[i], name);
  }
  times.timing(selected, matches, show);
  const sequence = names.finish(),
    timecode = times.finish();
  const check = reviewMaPair(show, sequence, timecode, track);
  if (check.changed || check.rows !== labels.length) fail('Could not verify both copies.');
  return { sequence, timecode };
}
