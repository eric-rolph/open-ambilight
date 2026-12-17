import { agentLabel } from './agentInspect';
import { activeFixtureIds, virtualReplacements } from './cadProduction';
import { customChannels, wireRoles } from './controlPatch';
import { catalogGobo, splitWheel } from './goboSlots';
import type { Aim } from './heads';
import { cueAt, type Show } from './model';
import { tracePlayer, type TraceMusicData } from './outputTrace';
import type { PatchRow } from './patch';
import { replayTime } from './playbackPair';
import { PLAYER_RATE } from './playerPackage';
import { check, checkReplayInput } from './replayInput';
import { readWheels } from './wheelReadback';

type ModeByte = {
  slot: number; universe: number; channel: number; role: string; name: string;
  part: 'coarse' | 'fine' | 'selector' | 'drive' | 'driveFine'; value: number;
};
export type ModeReading = {
  bytes: ModeByte[];
  state: 'mapped' | 'held' | 'fixed' | 'off';
  detent?: { token: string; label: string; identity: string };
  /** Rotation byte count, independent of the selector. */
  drive?: number;
};
export type ModeRow = {
  fixture: number; id: string; label: string; control: string; cell?: number;
  change: 'missing' | 'added' | 'reduced' | 'expanded' | 'translated' | 'value' | 'moved' | 'same';
  before?: ModeReading; after?: ModeReading;
};
export type ModeRehearsal = {
  cue: number; time: number; requestedTime: number;
  history: { start: number; frames: number; rate: number };
  audio: TraceMusicData['audio']; sensitivity: number;
  fixtures: number; active: number; muted: number;
  controls: number; changed: number; missingDrives: number; reduced: number; translated: number;
  total: number; start: number; nextStart: number | null; rows: ModeRow[]; notes: string[];
};
export type ModeOptions = {
  fixture?: number; start?: number; count?: number; progress?: (done: number, total: number) => void;
};

/** The proposal has already passed cadReplacements. Retain the original render
 * order as well as identity. Several phasers distribute by fixture order. */
function pair(before: Show, muted: Show, indices: readonly number[]) {
  const selection = new Set(indices);
  check(!!indices.length && selection.size === indices.length &&
    indices.every(i => Number.isInteger(i) && i >= 0 && i < before.fixtures.length),
    'Choose distinct fixtures from the current patch.');
  check(before.duration === muted.duration && before.bpm === muted.bpm &&
    before.cues.length === muted.cues.length &&
    before.cues.every((c, i) => c.id === muted.cues[i].id && c.time === muted.cues[i].time),
    'A mode rehearsal requires the same cue timeline.');
  const ids = new Set(before.fixtures.map(f => f.id));
  const byId = new Map(muted.fixtures.map(f => [f.id, f]));
  check(ids.size === before.fixtures.length && byId.size === muted.fixtures.length &&
    ids.size === byId.size && [...ids].every(id => !!id && byId.has(id)),
    'Both patches must have the same unique fixture IDs.');
  const changes: number[] = [];
  const fixtures = before.fixtures.map((f, i) => {
    const g = byId.get(f.id)!;
    check(f.dmxChannel === g.dmxChannel && f.dmxUniverse === g.dmxUniverse && f.ledCount === g.ledCount,
      'Mode rehearsal cannot move a fixture address or change its cell count.');
    if (f.personality?.catalog !== g.personality?.catalog) {
      check(selection.has(i) && !!g.personality?.catalog && g.enabled === false,
        'Rehearse only selected, muted factory replacements.');
      changes.push(i);
    } else {
      check(f.enabled === g.enabled, 'Unchanged fixtures must retain their enabled state.');
    }
    return g;
  });
  check(!!changes.length, 'Choose a different fixture mode to rehearse.');
  const staged = { ...muted, fixtures };
  const after = virtualReplacements(activeFixtureIds(before), staged, new Set(changes.map(i => fixtures[i].id)));
  return { changes, after };
}

/** Private rendering copy only. Never store this in a show or connect it to a transport. */
export function previewMode(before: Show, muted: Show, indices: readonly number[]): Show {
  return structuredClone(pair(before, muted, indices).after);
}

type Entry = { control: string; cell?: number; reading: ModeReading };
function readings(row: PatchRow, wire: Uint8Array) {
  const entries = new Map<string, Entry>();
  function add(control: string, cell: number | undefined, state: ModeReading['state'], byte: ModeByte) {
    const key = [cell, state, control].join(':');
    let entry = entries.get(key);
    if (!entry) {
      entry = { control, cell, reading: { state, bytes: [] } };
      entries.set(key, entry);
    }
    entry.reading.bytes.push(byte);
    return entry.reading;
  }

  const { custom, fixture, spans } = row;
  if (!custom) {
    const roles = wireRoles[fixture.profile];
    // A single generic RGB pixel is the fixture colour, like a JDC1's
    // unnumbered RGB channels. Only separate emitters need an addressable cell.
    const pixels = fixture.ledCount > 1 && (fixture.profile === 'rgb' || fixture.profile === 'rgbw');
    let cell = 0, slot = 0;
    for (const span of spans) {
      for (let i = 0; i < span.count; i++) {
        cell++;
        roles.forEach((role, j) => {
          const offset = i * roles.length + j;
          add(role.replace(/Fine$/, ''), pixels ? cell : undefined, 'mapped', {
            slot: ++slot, universe: span.universe, channel: span.channel + offset, role,
            name: (role[0].toUpperCase() + role.slice(1)).replace('Fine', ' fine'),
            part: role.endsWith('Fine') ? 'fine' : 'coarse', value: wire[span.offset + offset],
          });
        });
      }
    }
    return entries;
  }

  const { mode, wheels } = custom;
  const base = spans[0].offset;
  const aim: Aim = { pan: 0, tilt: 0 };
  if (wheels && mode.catalog) readWheels(aim, wire, base, mode.catalog, wheels);
  const repeats = new Map<string, number>();
  for (const c of customChannels(row)) {
    const wheel = wheels?.get(c.slot - 1);
    let control = c.control ?? c.role.replace(/Fine$/, '');
    if (c.state !== 'mapped') {
      // Repeated fixed/reserved slots are separate addresses, not a 16-bit parameter.
      const key = [c.cell, c.state, c.name].join(':');
      const n = 1 + (repeats.get(key) ?? 0);
      repeats.set(key, n);
      control = c.name + (n > 1 ? ' ' + n : '');
    }
    const fine = c.part === 'fine' || c.coarseSlot !== undefined;
    const reading = add(control, c.cell ?? undefined, c.state, {
      slot: c.slot, universe: c.universe, channel: c.channel, role: c.role, name: c.name,
      part: wheel ? 'selector' : c.selectorSlot ? fine ? 'driveFine' : 'drive' : fine ? 'fine' : 'coarse',
      value: wire[base + c.slot - 1],
    });
    if (!wheel) continue;
    reading.drive = wheel.drive;
    // Decode the selector AND its actual quantized rotation bytes. A cue token
    // alone would miss rounding, takes and operator overrides in the player.
    const token = aim[wheel.key];
    if (!token || !fixture.enabled) continue;
    const detent = catalogGobo(wheel.key, splitWheel(token));
    if (!detent) continue;
    reading.detent = {
      token, label: catalogGobo(wheel.key, token)?.label ?? detent.label,
      identity: [mode.manufacturer, mode.name, wheel.key, detent.byte, detent.label].join(' · '),
    };
  }
  return entries;
}

function difference(a: ModeReading | undefined, b: ModeReading | undefined, translated: boolean): ModeRow['change'] {
  if (!a) return 'added';
  if (!b) return 'missing';
  if (a.bytes.length !== b.bytes.length) return a.bytes.length > b.bytes.length ? 'reduced' : 'expanded';
  if (a.detent?.identity !== b.detent?.identity) return 'value';
  if (translated) return 'translated';
  const byPart = a.bytes.map(byte => b.bytes.find(x => x.part === byte.part));
  if (a.bytes.some((x, i) => x.value !== byPart[i]?.value)) return 'value';
  if (a.bytes.some((x, i) => x.channel !== byPart[i]?.channel || x.universe !== byPart[i]?.universe)) return 'moved';
  return 'same';
}

// Keep lost drives, changed wheel artwork, and active detents visible even
// when a mode also moves dozens of otherwise identical slots.
function priority(row: ModeRow) {
  const { change, before: a, after: b } = row;
  if (change === 'same') return 10;
  if ((a ?? b)?.state !== 'mapped') return 9;
  if (change === 'missing' || a?.drive && !b?.drive) return 0;
  if (a?.detent && b?.detent && a.detent.identity !== b.detent.identity) return 1;
  const wheel = a?.detent ?? b?.detent;
  if (wheel && !splitWheel(wheel.token).endsWith(':0')) return 2;
  if (change === 'translated') return 3;
  if (change === 'reduced') return 4;
  if (change === 'value') return 5;
  if (change === 'expanded') return 6;
  if (change === 'added') return 7;
  return 8;
}

/** Compare software encoder frames only. Input times are seconds. Indices
 * are zero-based in the original patch, public fixture/page numbers one-based.
 * A fresh player per side isolates motor history, fades and recorded takes. */
export function rehearseMode(before: Show, muted: Show, indices: readonly number[], time: number,
  music: TraceMusicData, options: ModeOptions = {}): ModeRehearsal {
  checkReplayInput(music, before, muted);
  check(Number.isFinite(time) && time >= 0 && time < before.duration, 'Choose a time within the show.');
  const { changes, after } = pair(before, muted, indices);
  const { fixture, start = 1, count = 12, progress } = options;
  check(fixture === undefined || changes.includes(fixture - 1) && Number.isInteger(fixture),
    'Select a fixture whose mode changed.');
  check(Number.isInteger(start) && start >= 1 && Number.isInteger(count) && count > 0 && count <= 50,
    'Use a one-based start and request 1 to 50 controls.');
  const cue = cueAt(before.cues, time);
  const go = before.cues[cue].time;
  const end = before.cues[cue + 1]?.time ?? before.duration;
  const at = replayTime(go, time, go, end);
  check(at !== undefined && go <= time, 'No rehearsal frame exists at this cue.');
  const steps = Math.round((at - go) * PLAYER_RATE);
  const tick = 1000 / PLAYER_RATE;
  progress?.(0, steps + 1);
  const a = tracePlayer(before, music, go);
  const b = tracePlayer(after, music, go);
  // Encoding is stateless. Advance every player tick but only build the two
  // packets at the requested point. Never open a bridge or return a raw packet.
  let lastUpdate = performance.now();
  for (let i = 0; i < steps; i++) {
    a.player.tick(i * tick);
    b.player.tick(i * tick);
    if (progress && performance.now() - lastUpdate >= 120) {
      progress(i + 1, steps + 1);
      lastUpdate = performance.now();
    }
  }
  const left = a.read(steps * tick);
  const right = b.read(steps * tick);
  const active = changes.filter(i => before.fixtures[i].enabled).length;
  const report: ModeRehearsal = {
    cue: cue + 1, time: at, requestedTime: time,
    history: { start: go, frames: steps + 1, rate: PLAYER_RATE },
    audio: music.audio, sensitivity: music.sensitivity,
    fixtures: changes.length, active, muted: changes.length - active,
    controls: 0, changed: 0, missingDrives: 0, reduced: 0, translated: 0,
    total: 0, start, nextStart: null, rows: [],
    notes: [
      'Software playback from cue GO. No hardware output or physical verification.',
      'Only previously active fixtures run in the private comparison. Proposed substitutions stay muted.',
      'A missing drive is a lost direct channel role. A different color system may still reproduce the look.',
      'Translated counts include matching open positions. A rotation drive can also lose precision.',
    ],
  };
  const buckets: ModeRow[][] = Array.from({ length: 11 }, () => []);
  const limit = start - 1 + count;
  for (const i of changes) {
    const f = before.fixtures[i];
    const leftRows = readings(a.patch.rows[i], left);
    const rightRows = readings(b.patch.rows[i], right);
    const id = agentLabel(f.id, 128), label = agentLabel(f.name);
    for (const key of new Set([...leftRows.keys(), ...rightRows.keys()])) {
      const x = leftRows.get(key), y = rightRows.get(key);
      const prior = x?.reading, next = y?.reading;
      const equivalent = !!(prior?.detent && next?.detent && prior.detent.identity === next.detent.identity &&
        splitWheel(prior.detent.token) !== splitWheel(next.detent.token));
      const change = difference(prior, next, equivalent);
      report.controls++;
      if (change !== 'same') report.changed++;
      if (prior?.state === 'mapped' && (!next || prior.drive && !next.drive)) report.missingDrives++;
      if (change === 'reduced') report.reduced++;
      if (equivalent) report.translated++;
      if (fixture !== undefined && i + 1 !== fixture) continue;
      report.total++;
      const { control, cell } = x ?? y!;
      const row = { fixture: i + 1, id, label, control, cell, change, before: prior, after: next };
      const bucket = buckets[priority(row)];
      if (bucket.length < limit) bucket.push(row);
    }
  }
  check(start <= report.total, 'Choose a start within the available controls.');
  report.rows = buckets.flat().slice(start - 1, limit);
  report.nextStart = limit < report.total ? limit + 1 : null;
  progress?.(steps + 1, steps + 1);
  return report;
}
