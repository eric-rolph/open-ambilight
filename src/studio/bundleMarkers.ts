import { frameDescription } from './framing';
import { fixturePoint, localPoint } from './hanging';
import { pathTargets } from './pathEdit';
import { isHousePath } from './aerial';
import { focusPathFrame } from './focusPath';
import { validateEffects } from './fx';
import { fixtureNumbers, numberIn, validateShow, type Cue, type Show } from './model';
import { modes, mixes, pageSize, resolveSequence, type Executor } from './executors';
import { cueDuration, detailLanes } from './transition';
import { individualClocks, partOwners, partRows, stepScale } from './partClocks';
import { allUses, libraryKinds, type LibraryEntry } from './library';
import { balanceZones } from './balance';
import { balanceRows } from './bundleBalance';
import { planMarks } from './marks';
import { stackMargins } from './markReports';
import { labelPriority } from './playbackRules';
import { attributeLabel } from './tracking';

function clips(show: Show) {
  if (!numberIn(show.duration, 1, 86400) || !numberIn(show.bpm, 40, 240))
    throw Error('Check duration and BPM.');
  validateEffects(show.effects ?? [], show.duration);
  return (show.effects ?? [])
    .map((clip, i) => ({ clip, label: 'FX ' + (i + 1) }))
    .sort((a, b) => a.clip.start - b.clip.start);
}

function quote(v: string | number) {
  if (typeof v === 'number') return String(v);
  const prefix = /^(?:'|\s*[=+\-@＝＋－＠]|\s*[\t\r\n])/u.test(v) ? "'" : '';
  return '"' + prefix + v.replaceAll('"', '""') + '"';
}
function csv(header: string, rows: (string | number)[][]) {
  return '\uFEFF' + [header, ...rows.map((row) => row.map(quote).join(',')), ''].join('\r\n');
}

const fixed = (v: number) => +v.toFixed(6);

/** Positions are fixture centers. Cable lengths are entered values, not calculated routes. */
export function hangingPositionsCsv(show: Show, limit = Infinity): string | undefined {
  if (!show.set?.some((p) => p.hung)) return '';
  validateShow(show);
  const index = new Map(show.fixtures.map((f, i) => [f.id, i]));
  const rows = [
    '\uFEFFPiece,Position,Position ID,Hang order,Fixture number,Fixture name,Fixture ID,Kind,Group,Enabled,Across m,Height m,Upstage m,Local X m,Local Y m,Local Z m,Universe,Channel,Circuit,Watts,Cable m',
  ];
  let size = rows[0].length + 2;
  for (const [i, p] of show.set.entries()) {
    if (!p.hung) continue;
    for (const [slot, id] of p.hung.entries()) {
      const j = index.get(id);
      if (j === undefined)
        throw Error('Repair missing fixtures on “' + p.name + '” before downloading the sheet.');
      const f = show.fixtures[j];
      const world = fixturePoint(f, show.venue);
      const row = [
        i + 1,
        p.name,
        p.id,
        slot + 1,
        j + 1,
        f.name,
        id,
        f.kind,
        f.group,
        f.enabled ? 'Yes' : 'No',
        ...world.map(fixed),
        ...localPoint(p, world).map(fixed),
        f.dmxUniverse,
        f.dmxChannel,
        f.circuit,
        f.watts,
        f.cable,
      ]
        .map(quote)
        .join(',');
      size += row.length + 2;
      if (size > limit) return;
      rows.push(row);
    }
  }
  return rows.join('\r\n') + '\r\n';
}

/** Retain requested settings even when a call is skipped. A blocked mark has
 * no movement timestamps. An unresolved defined source keeps its stored ID. */
export function marksCsv(show: Show, limit = Infinity): string | undefined {
  validateShow(show);
  const calls = planMarks(show);
  if (!calls.length) return '';
  const stack = stackMargins(show);
  const indices = new Map(show.cues.map((cue, i) => [cue.id, i]));
  const rows = [
    '\uFEFFDestination cue,Destination name,Destination ID,Destination s,Fixture number,Fixture name,Fixture ID,Mode,Attributes,First dark cue,Source cue,Source name,Source ID,Delay s,Duration s,Settle s,Start s,End s,Ready s,Margin s,Status,Reason,Auto stack margin s,Dark at s',
  ];
  let size = rows[0].length + 2;
  for (const p of calls) {
    const dest = show.cues[p.target];
    const index = p.mark.from ? (indices.get(p.mark.from) ?? -1) : p.source;
    const source = show.cues[index];
    const margin = stack(p);
    const row = [
      p.target + 1,
      dest.name,
      dest.id,
      fixed(dest.time),
      p.fixture + 1,
      show.fixtures[p.fixture].name,
      p.id,
      p.mark.mode,
      p.mark.lanes.join(', '),
      p.dark < 0 ? '' : p.dark + 1,
      source ? index + 1 : '',
      source?.name ?? '',
      p.mark.from ?? source?.id ?? '',
      fixed(p.mark.delay),
      fixed(p.mark.duration),
      fixed(p.mark.settle),
      ...[p.start, p.end, p.ready, p.margin].map((n) => (p.status === 'blocked' ? '' : fixed(n))),
      p.status,
      p.reason,
      margin === undefined ? '' : fixed(margin),
      p.status === 'blocked' ? '' : fixed(p.blackAt),
    ]
      .map(quote)
      .join(',');
    size += row.length + 2;
    if (size > limit) return;
    rows.push(row);
  }
  return rows.join('\r\n') + '\r\n';
}

/** Preserve the editable times as well as the actual windows after chase compression. */
export function cuePartsCsv(show: Show, limit = Infinity): string | undefined {
  validateShow(show);
  const rows = [
    '\uFEFFCue,Playback slot,Step,Look,Part,Part name,Fixture numbers,Attributes,Easing,Base fade s,Stored delay s,Stored duration s,Window start s,Window duration s,Window end s,Transition end s',
  ];
  let size = rows[0].length + 2;
  for (const { number, slot, cue, part, scale, fixtures } of partRows(show)) {
    const row = [
      slot === undefined ? number : '',
      slot ?? '',
      slot === undefined ? '' : number,
      cue.name,
      part.number,
      part.name,
      fixtures,
      part.lanes.join(', '),
      part.ease,
      fixed(cue.fade),
      fixed(part.delay),
      fixed(part.duration),
      fixed(scale * part.delay),
      fixed(scale * part.duration),
      fixed(scale * (part.delay + part.duration)),
      fixed(scale * cueDuration(cue)),
    ]
      .map(quote)
      .join(',');
    size += row.length + 2;
    if (size > limit) return;
    rows.push(row);
  }
  return rows.length > 1 ? rows.join('\r\n') + '\r\n' : '';
}

/** Only authored overrides. Times apply on an incoming fade, not on an initial GO.
 * A chase step cannot fade longer than its beat span. */
export function individualTimingCsv(show: Show, limit = Infinity): string | undefined {
  validateShow(show);
  const numbers = new Map(show.fixtures.map((f, i) => [f.id, i + 1]));
  const multipart =
    show.cues.some((c) => c.transition?.parts) ||
    show.executors?.some((x) => x.steps.some((c) => c.transition?.parts));
  const rows = [
    '\uFEFFCue,Playback slot,Step,Name,Fixture number,Fixture ID,Fixture name,Attribute,Easing,Start %,End %,Fade s,Delay s,Duration s' +
      (multipart ? ',Part,Applies to,Window start s' : ''),
  ];
  let size = rows[0].length + 2;
  function collect(cues: Cue[], playback?: Executor) {
    for (const [i, cue] of cues.entries()) {
      const timing = cue.transition?.individual;
      if (!timing) continue;
      const owners = partOwners(cue.transition);
      const scale = stepScale(cue, show.bpm, playback);
      const ids = Object.keys(timing).sort((a, b) => numbers.get(a)! - numbers.get(b)!);
      for (const id of ids) {
        const n = numbers.get(id)!;
        for (const key of detailLanes) {
          const w = timing[id][key];
          if (!w) continue;
          const start = w.ease === 'hold' ? w.end : w.start;
          const clocks = individualClocks(cue, id, key, owners);
          // Preserve a fully overridden family on the sheet as stored data.
          // Its child rows alone carry the effective timing.
          if (!clocks.length) clocks.push({ delay: 0, duration: cue.fade, lanes: [] });
          for (const { part, delay, duration, lanes } of clocks) {
            const fade = scale * duration;
            const row = [
              playback ? '' : i + 1,
              playback?.slot ?? '',
              playback ? i + 1 : '',
              cue.name,
              n,
              id,
              show.fixtures[n - 1].name,
              key,
              w.ease,
              fixed(100 * w.start),
              fixed(100 * w.end),
              fixed(fade),
              lanes.length || !multipart ? fixed(scale * delay + fade * start) : '',
              lanes.length || !multipart ? fixed(fade * (w.end - start)) : '',
              ...(multipart
                ? [part?.number ?? '', lanes.join(', ') || 'Overridden', fixed(scale * delay)]
                : []),
            ]
              .map(quote)
              .join(',');
            size += row.length + 2;
            if (size > limit) return false;
            rows.push(row);
          }
        }
      }
    }
    return true;
  }
  if (!collect(show.cues)) return;
  for (const x of show.executors ?? []) if (!collect(x.steps, x)) return;
  return rows.length > 1 ? rows.join('\r\n') + '\r\n' : '';
}

/** Stored adjustments only. A zone is evaluated against the current rig on playback. */
export function balanceCsv(show: Show): string {
  validateShow(show);
  return csv(
    'Cue,Playback slot,Step,Name,Zone,Gain (x),Saturation (x),Hue (degrees)',
    Array.from(balanceRows(show), ({ number, slot, cue, zone, grade }) => [
      slot === undefined ? number : '',
      slot ?? '',
      slot === undefined ? '' : number,
      cue.name,
      balanceZones[zone],
      grade.gain,
      grade.saturation,
      grade.hue,
    ]),
  );
}

/** Resolved references use the fixture numbers in the patch sheet. */
export function libraryCsv(show: Show): string {
  validateShow(show);
  const entries = show.library ?? [];
  const usage = new Map(
    entries.map((entry) => [entry.id, { cues: new Set<number>(), steps: new Set<string>(), count: 0 }]),
  );
  const cueNumbers = new Map(show.cues.map((cue, i) => [cue, i + 1]));
  for (const { layer, cue, executor, step } of allUses(show)) {
    for (const id of Object.values(layer.links ?? {})) {
      const u = usage.get(id)!;
      u.count++;
      // The prefix prevents spreadsheet software from treating 1/2 as a date.
      if (executor) u.steps.add('Slot ' + executor.slot + ' step ' + (step! + 1));
      else u.cues.add(cueNumbers.get(cue)!);
    }
  }
  const pct = (n: number) => Number((n * 100).toFixed(3)) + '%';
  function describe({ kind, values: v }: LibraryEntry) {
    switch (kind) {
      case 'group':
        return v.mask!.length ? 'Fixtures ' + fixtureNumbers(v.mask!, show.fixtures) : 'No fixtures';
      case 'color':
        return v.colors!.join(' · ');
      case 'move':
        return [
          v.movement ?? 'Default movement',
          'Speed ' + v.speed,
          v.travel === undefined ? '' : 'Travel ' + pct(v.travel),
          v.phase === undefined ? '' : 'Phase ' + pct(v.phase),
        ]
          .filter(Boolean)
          .join(' · ');
      case 'level':
        return [pct(v.level!), v.signal, 'Amount ' + pct(v.amount!)].join(' · ');
      case 'point':
        return 'X ' + pct(v.point!.x) + ' · Y ' + pct(v.point!.y) + ' · Depth ' + pct(v.point!.depth);
      case 'beam':
        return [
          v.zoom === undefined ? 'Default zoom' : v.zoom + '°',
          v.gobo ?? 'Default gobo',
          v.framing ? 'Frame ' + frameDescription(v.framing) : '',
          v.iris === undefined ? '' : 'Iris ' + Math.round(v.iris * 100) + '%',
          v.frost === undefined ? '' : 'Frost ' + Math.round(v.frost * 100) + '%',
        ]
          .filter(Boolean)
          .join(' · ');
    }
  }
  return csv(
    'Palette,Type,Settings,Linked layers,Cues,Playback steps',
    entries.map((e) => {
      const u = usage.get(e.id)!;
      return [
        e.name,
        libraryKinds[e.kind],
        describe(e),
        u.count,
        [...u.cues].join(', '),
        [...u.steps].join(', '),
      ];
    }),
  );
}

/** Passive crew sheet. Include counts for recorded takes, never an event stream. */
export function playbacksCsv(show: Show): string {
  validateShow(show);
  const counts = new Map<string, number>();
  for (const { executor } of show.take ?? []) counts.set(executor, (counts.get(executor) ?? 0) + 1);
  const numbers = new Map(show.fixtures.map((fixture, i) => [fixture.id, i + 1]));
  const bank = [...(show.executors ?? [])].sort((a, b) => a.slot - b.slot);
  const multipart = bank.some((x) => x.steps.some((c) => c.transition?.parts));
  const linked = bank.some((x) => x.sequenceSource);
  const tracked = bank.some(x=>x.trackingPriority!==undefined);
  function rules(x:Executor,cue:Cue) {
    if (!tracked) return [];
    if (x.trackingPriority===undefined) return ['','',''];
    const a=cue.assert;
    const scope=x.assertAll?'Every step':a==='all'?'Whole step':[
      ...(a?.parts??[]).map(n=>'Part '+n),
      ...Object.entries(a?.fixtures??{}).map(([id,attrs])=>
        '#'+numbers.get(id)+' '+(attrs==='all'?'All':attrs.map(attributeLabel).join(' / '))),
    ].join(' | ');
    return [labelPriority(x), !x.priorityClass?'Crossfade all':x.priorityClass==='htp'?'HTP':
      x.hardLtp?'Hard LTP':'Soft LTP',scope||'New moves only'];
  }
  return csv(
    'Page,Slot,Playback,Mode,Beats per step,Level (%),Attack (s),Release (s),Blend,Motion,Exclusive group,Step,Scene,Layer targets,Focus (pan / tilt),Notes,Take events per playback' +
      (multipart ? ',Cue parts,Stored transition s,Step transition s' : '') +
      (tracked ? ',Priority,Intensity master,Stored Assert' : '') + (linked ? ',Sequence source slot' : ''),
    bank.flatMap((x) =>
      resolveSequence(x, bank).steps.map((cue, i) => [
        Math.ceil(x.slot / pageSize),
        x.slot,
        x.name,
        modes[x.mode],
        x.mode === 'manual' ? '' : x.beat,
        Number((x.level * 100).toFixed(3)),
        x.attack,
        x.release,
        x.trackingPriority === undefined ? mixes[x.blend] : 'Tracked moves',
        x.trackingPriority === undefined ? (x.motion ? 'Yes' : 'No') : 'By parameter',
        x.exclusive || '',
        i + 1,
        cue.name,
        x.trackingPriority !== undefined ? '' : cue.layers
          .map((layer) => {
            const target =
              layer.mask === undefined
                ? layer.target
                : layer.mask.length
                  ? '#' + fixtureNumbers(layer.mask, show.fixtures)
                  : 'none';
            return (layer.enabled ? '' : '[Muted] ') + layer.name + ' → ' + target;
          })
          .join(' | '),
        x.trackingPriority !== undefined ? '' : Object.entries(cue.focus)
          .map(([id, aim]) => '#' + numbers.get(id) + ' ' + aim.pan + '° / ' + aim.tilt + '°')
          .join(' | '),
        cue.notes,
        counts.get(x.id) ?? 0,
        ...(multipart
          ? [
              cue.transition?.parts?.length ?? 0,
              fixed(cueDuration(cue)),
              fixed(cueDuration(cue) * stepScale(cue, show.bpm, x)),
            ]
          : []),
        ...rules(x,cue),
        ...(linked ? [bank.find((e) => e.id === x.sequenceSource)?.slot ?? x.slot] : []),
      ]),
    ),
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
function elapsed(ms: number) {
  return (
    [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60].map(pad).join(':') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  );
}

export function effectsCsv(show: Show): string {
  return csv(
    'ID,Clip,Visibility,Type,In,Out,In (s),Out (s),Length (s),Fade in (s),Fade out (s),Intensity,Volume,Spread,Speed,Color,X,Y,Depth,Count,Pattern,Seed',
    clips(show).map(({ clip: c, label }) => [
      label,
      c.name,
      c.enabled ? 'Preview' : 'Muted',
      c.kind,
      elapsed(Math.round(c.start * 1000)),
      elapsed(Math.round((c.start + c.duration) * 1000)),
      c.start,
      c.start + c.duration,
      c.duration,
      c.fadeIn,
      c.fadeOut,
      c.intensity,
      c.volume,
      c.spread,
      c.speed,
      c.color,
      c.x,
      c.y,
      c.depth,
      c.count,
      c.pattern,
      c.seed,
    ]),
  );
}

export function powerCsv(show: Show): string {
  return csv(
    'Fixture No.,Fixture,Circuit,Load (W),Cable (m)',
    show.fixtures.map((f, i) => [i + 1, f.name, f.circuit, f.watts, f.cable]),
  );
}

export function circuitsCsv(show: Show): string {
  // Keep empty rows distinct from any real circuit called "Unassigned".
  const circuits = new Map<string, { count: number; watts: number; cable: number }>();
  for (const f of show.fixtures) {
    const row = circuits.get(f.circuit) ?? { count: 0, watts: 0, cable: 0 };
    row.count++;
    row.watts += f.watts;
    row.cable += f.cable;
    circuits.set(f.circuit, row);
  }
  return csv(
    'Circuit,Fixtures,Load (W),Cable (m)',
    Array.from(circuits, ([name, c]) => [name, c.count, c.watts, c.cable]),
  );
}

/** Caption track. WebVTT allows overlapping cues here, unlike chapter tracks. */
export function effectsVtt(show: Show): string {
  let text = 'WEBVTT\n\n';
  for (const { clip: c, label } of clips(show)) {
    if (!c.enabled) continue;
    const start = Math.round(c.start * 1000);
    const end = Math.max(start + 1, Math.round((c.start + c.duration) * 1000));
    const title = (label + ' · ' + c.name + ' (' + c.kind + ')')
      .replace(/[\r\n]+/g, ' ')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
    text += elapsed(start) + ' --> ' + elapsed(end) + '\n' + title + '\n\n';
  }
  return text;
}

// Standard MIDI File variable-length quantities occupy one to four bytes.
function variable(n: number) {
  if (!Number.isInteger(n) || n < 0 || n > 0x0fffffff)
    throw Error('Marker time is outside MIDI file limits.');
  const bytes = [n & 127];
  while ((n >>>= 7)) bytes.unshift(128 | (n & 127));
  return bytes;
}

/** Format 0. Only Set Tempo, Marker and End-of-Track meta events, no MIDI messages. */
export function effectsMidi(show: Show): Uint8Array<ArrayBuffer> {
  const entries = clips(show);
  const division = 480,
    tempo = Math.round(60000000 / show.bpm);
  const tick = (seconds: number) => Math.round((seconds * 1000000 * division) / tempo);
  const track = [0, 255, 81, 3, tempo >>> 16, (tempo >>> 8) & 255, tempo & 255];
  const markers = entries.flatMap(({ clip: c, label }) => {
    if (!c.enabled) return [];
    const title = label + ' ' + c.name + ' (' + c.kind + ')';
    return [
      { t: tick(c.start), title: 'IN ' + title },
      { t: tick(c.start + c.duration), title: 'OUT ' + title },
    ];
  });
  let previous = 0;
  for (const m of markers.sort((a, b) => a.t - b.t)) {
    const text = m.title
      .normalize('NFKD')
      .replace(/\p{Mark}/gu, '')
      .replace(/[^\x20-\x7e]/gu, '?');
    track.push(
      ...variable(m.t - previous),
      255,
      6,
      ...variable(text.length),
      ...Array.from(text, (c) => c.charCodeAt(0)),
    );
    previous = m.t;
  }
  track.push(...variable(Math.max(0, tick(show.duration) - previous)), 255, 47, 0);
  const output = new Uint8Array(22 + track.length);
  output.set([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, division >> 8, division & 255, 77, 84, 114, 107]);
  new DataView(output.buffer).setUint32(18, track.length);
  output.set(track, 22);
  return output;
}

/** Each entry refers to the plot as currently drawn. Timecode and live GO
 * share the same local offsets. Fixture numbers follow the patch CSV. */
export function focusPathsCsv(show: Show, limit = Infinity): string | undefined {
  validateShow(show);
  const rows = [
    '\uFEFFCue,Playback slot,Step,Look,Layer,Layer name,State,Fixture numbers,Individual focus,Higher paths,Key,From GO s,Timeline s,Across m,Height m,Upstage m,To next key,Unreachable at key',
  ];
  const v = show.venue;
  let size = rows[0].length + 2;
  function collect(cues: Cue[], playback?: Executor) {
    const section = { ...show, cues };
    for (const [i, cue] of cues.entries()) {
      for (const [j, layer] of cue.layers.entries()) {
        const path = layer.focusPath;
        if (!path) continue;
        const state =
          !layer.enabled || !layer.level
            ? 'Layer off'
            : !path.active
              ? 'Inactive'
              : isHousePath(layer.movement)
                ? 'House override'
                : playback && !playback.motion
                  ? 'Motion off'
                  : 'Active';
        const { available, pinned, covered } = pathTargets(section, { cue: i, layer: j });
        const list = (heads: typeof available) =>
          fixtureNumbers(
            heads.map((f) => f.id),
            show.fixtures,
          );
        const base = [
          playback ? '' : i + 1,
          playback?.slot ?? '',
          playback ? i + 1 : '',
          cue.name,
          j + 1,
          layer.name,
          state,
          list(available),
          list(pinned),
          covered,
        ]
          .map(quote)
          .join(',');
        for (const [k, key] of path.keys.entries()) {
          const solve = focusPathFrame(path, key.time);
          const missed = available.filter((f) => !solve(f, v));
          const line =
            base +
            ',' +
            [
              k + 1,
              fixed(key.time),
              playback ? '' : fixed(cue.time + key.time),
              fixed(key.x * v.width),
              fixed((1 - key.y) * v.height),
              fixed(key.depth * v.depth),
              k < path.keys.length - 1 ? key.curve : 'End',
              missed.length ? list(missed) : '',
            ]
              .map(quote)
              .join(',');
          size += line.length + 2;
          if (size > limit) return false;
          rows.push(line);
        }
      }
    }
    return true;
  }
  if (!collect(show.cues)) return;
  for (const x of show.executors ?? []) if (!collect(x.steps, x)) return;
  return rows.length > 1 ? rows.join('\r\n') + '\r\n' : '';
}
