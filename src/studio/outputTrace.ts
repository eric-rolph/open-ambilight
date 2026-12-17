import { cueAt, type Fixture, type Show } from './model';
import { recordingAnalysis } from './nightfallRecording';
import { encodeDmx, type Patch, type PatchRow } from './patch';
import { PlayerCore } from './playerCore';
import { PLAYER_RATE } from './playerPackage';
import { playerSignal } from './playerRenderer';
import type { Attribute } from './outputReview';

export type TraceScope = 'frame' | 'cue' | 'show';
export type TraceSource = 'measured' | 'recording' | 'nightfall' | 'clock';
export type TraceRequest = {
  before: Show; after: Show; scope: TraceScope; at: number;
  audio: TraceSource; sensitivity: number; bins?: Uint8Array;
};
export type TracePeak = {
  at: number; universe: number; channel: number; from: number; to: number;
  beforeSlot: number; afterSlot: number; beforeOwner: number; afterOwner: number;
};
function channelClass(f: Fixture, slot: number): Attribute {
  if (!f.personality) {
    if (f.profile === 'head') return slot < 4 ? 'position' : slot === 4 ? 'intensity' : 'color';
    return f.profile === 'dimmer' ? 'intensity' : 'color';
  }
  switch (f.personality.channels[slot].role) {
    case 'shutterOpen': case 'strobe': case 'strobeDuration': return 'shutter';
    case 'fixed': case 'off': return 'control';
    case 'dimmer': case 'dimmerFine': case 'beamDimmer': return 'intensity';
    case 'pan': case 'panFine': case 'tilt': case 'tiltFine': case 'panSpin': case 'tiltSpin': return 'position';
    case 'red': case 'redFine': case 'green': case 'greenFine': case 'blue': case 'blueFine':
    case 'cyan': case 'cyanFine': case 'magenta': case 'magentaFine': case 'yellow': case 'yellowFine':
    case 'white': case 'whiteFine': case 'wheel': return 'color';
    default: return 'beam';
  }
}
export type TraceRow = {
  id: string; before: number; after: number;
  attributes: Partial<Record<Attribute,TracePeak>>;
  slots: number; frames: number; first: number; last: number; peak?: TracePeak;
  patch: 'added' | 'removed' | 'repatched' | 'mode' | '';
};
export type TraceBin = { at: number; count: number; delta: number };
export type TraceCue = { cue: number; at: number; count: number; first: number; last: number; frames: number; changed: number };
export type TraceReport = {
  scope: TraceScope; start: number; end: number; frames: number; rate: number;
  audio: TraceSource; slots: number; universes: number[];
  assigned: number; released: number; reassigned: number;
  rows: TraceRow[]; bins: TraceBin[]; changed: number; compared: number;
  cues: TraceCue[];
};
export type TraceUpdate = { done: number; total: number };

export type TraceMusicData = Pick<TraceRequest,'audio'|'bins'|'sensitivity'>;
export function traceSignal(show: Show, q: TraceMusicData) {
  if (q.audio === 'recording' && !q.bins?.length) throw Error('The audio analysis is missing.');
  const audio = q.audio;
  return audio === 'measured' ? (t: number) => recordingAnalysis(t,q.sensitivity)
    : playerSignal({show,mode:'timeline',audio,sensitivity:q.sensitivity},q.bins ?? new Uint8Array());
}

export function tracePlayer(show: Show, q: TraceMusicData, start: number) {
  // The wall must see the exact onset envelope consumed by the player.
  // Sampling a second probe after a seek would lose long replay history.
  const signal = traceSignal(show, q);
  let analysis: ReturnType<typeof signal> | undefined;
  const player = new PlayerCore(show, 'timeline', time => analysis = signal(time));
  player.command('go',0);
  if (start) player.command('seek',0,Math.min(show.duration,start));
  let packet: Uint8Array<ArrayBuffer> | undefined;
  let output: ReturnType<PlayerCore['tick']>;
  return {
    patch: player.patch, player,
    get output() { return output; },
    get analysis() { return analysis; },
    read(ms: number, probe?: import('./renderProbe').RenderProbe) {
      const frame = output = player.tick(ms, undefined, probe);
      return packet = encodeDmx(player.patch,frame.rgb,player.status().blackout,frame.aim,packet);
    },
  };
}

export function traceWindow(q: TraceRequest) {
  const duration = Math.max(q.before.duration,q.after.duration);
  if (!Number.isFinite(q.at) || q.at < 0 || q.at >= duration) throw Error('Choose a position in the show.');
  const cue = cueAt(q.after.cues,q.at);
  const start = q.scope === 'cue' ? q.after.cues[cue].time : 0;
  const end = q.scope === 'cue' ? q.after.cues[cue+1]?.time ?? q.after.duration : duration;
  if (q.scope === 'frame') return { start:q.at, end:q.at, frames:1 };
  // A cue check starts right on its GO, even between two regular song ticks.
  return {start,end,frames:Math.max(1,Math.ceil((end-start)*PLAYER_RATE-1e-9))};
}

function route(a?: PatchRow,b?: PatchRow): TraceRow['patch'] {
  if (!a) return 'added';
  if (!b) return 'removed';
  const x = a.fixture, y = b.fixture;
  if (x.dmxChannel !== y.dmxChannel || x.dmxUniverse !== y.dmxUniverse) return 'repatched';
  if (x.profile !== y.profile || x.ledCount !== y.ledCount ||
    JSON.stringify(x.personality) !== JSON.stringify(y.personality)) return 'mode';
  return '';
}

type Segment = {
  offset: number; end: number; channel: number; row: TraceRow; local: number; fixture: Fixture;
};
function segments(patch: Patch, rows: Map<string,TraceRow>) {
  const result = new Map<number,Segment[]>();
  for (const f of patch.rows) {
    // Span counts are whole emitters for generic pixels and whole modes
    // for personalities. Universe padding does not belong to a fixture.
    const width = f.custom ? f.channels : f.channels / f.fixture.ledCount;
    let local = 0;
    for (const span of f.spans) {
      const slots = span.count * width;
      const parts = result.get(span.universe) ?? [];
      parts.push({offset:span.offset,channel:span.channel,end:span.channel+slots,
        row:rows.get(f.id)!,local,fixture:f.fixture});
      result.set(span.universe,parts);
      local += slots;
    }
  }
  for (const parts of result.values()) parts.sort((a,b) => a.channel-b.channel);
  return result;
}

type Range = {
  universe: number; channel: number; count: number; x: Segment; y: Segment; seen: Uint8Array;
};

// Join spans at physical universe/channel boundaries, never by packet index.
// A released address has no proposed value. Do not call it a zero or a fade.
function comparePatch(a: Patch,b: Patch, report: Pick<TraceReport,'compared'|'released'|'assigned'|'reassigned'>) {
  const rows = new Map<string,TraceRow>();
  const next = new Map(b.rows.map((r,i) => [r.id,i]));
  function add(id: string, before: number) {
    const after = next.get(id) ?? -1;
    rows.set(id,{id,before,after,slots:0,frames:0,first:-1,last:-1,attributes:{},
      patch:route(a.rows[before],b.rows[after])});
  }
  a.rows.forEach((r,i) => add(r.id,i));
  b.rows.forEach(r => { if (!rows.has(r.id)) add(r.id,-1); });
  const left = segments(a,rows), right = segments(b,rows);
  const ranges: Range[] = [];
  for (const [universe, list] of left) {
    const other = right.get(universe);
    if (!other) continue;
    let i = 0, j = 0;
    while (i < list.length && j < other.length) {
      const x = list[i], y = other[j];
      const channel = Math.max(x.channel,y.channel);
      const count = Math.min(x.end,y.end)-channel;
      if (count > 0) {
        const seen = new Uint8Array(count);
        ranges.push({universe,channel,count,x,y,seen});
        report.compared += count;
        if (x.row !== y.row || x.local-x.channel !== y.local-y.channel) report.reassigned += count;
      }
      if (x.end <= y.end) i++;
      if (y.end <= x.end) j++;
    }
  }
  report.assigned = b.channels-report.compared;
  report.released = a.channels-report.compared;
  return {ranges,rows};
}

function hit(row: TraceRow, at: number, unseen: boolean) {
  if (unseen) row.slots++;
  let first = false;
  if (row.last !== at) {
    if (!row.frames) row.first = at;
    row.frames++;
    row.last = at;
    first = true;
  }
  return first ? 1 : 0;
}

function stronger(delta: number, peak?: TracePeak) {
  return !peak || delta > Math.abs(peak.to-peak.from);
}

// Track each end of a reassigned address independently. A small shutter
// change should still be inspectable when a larger color change masks it.
function remember(range: Range, index: number, at: number, from: number, to: number) {
  const {universe,channel,x,y} = range;
  const beforeSlot = x.local+channel+index-x.channel, afterSlot = y.local+channel+index-y.channel;
  const a = channelClass(x.fixture,beforeSlot), b = channelClass(y.fixture,afterSlot);
  const delta = Math.abs(to-from);
  const old = stronger(delta,x.row.attributes[a]), next = stronger(delta,y.row.attributes[b]);
  if (!old && !next) return;
  const peak = {at,universe,channel:channel+index,from,to,beforeOwner:x.row.before,afterOwner:y.row.after,
    beforeSlot,afterSlot};
  if (old) x.row.attributes[a] = peak;
  if (next) y.row.attributes[b] = peak;
  if (stronger(delta,x.row.peak)) x.row.peak = peak;
  if (stronger(delta,y.row.peak)) y.row.peak = peak;
}

/** Compare the same physical slots as a full trace, but keep only this instant.
 * Repatching remains visible even when no channel level has changed. */
export function instantTrace(a: Patch, b: Patch) {
  const layout = { compared: 0, released: 0, assigned: 0, reassigned: 0 };
  const { ranges } = comparePatch(a,b,layout);
  return (left: Uint8Array, right: Uint8Array, at: number) => {
    let changed = 0, delta = 0;
    let peak: TracePeak | undefined;
    for (const { x,y,channel,universe,count } of ranges) {
      const ix = x.offset + channel-x.channel, iy = y.offset + channel-y.channel;
      for (let i=0; i<count; i++) {
        const from = left[ix+i], to = right[iy+i];
        if (from === to) continue;
        changed++;
        if (Math.abs(to-from) <= delta) continue;
        delta = Math.abs(to-from);
        peak = {at, universe, channel:channel+i, from, to, beforeOwner:x.row.before, afterOwner:y.row.after,
          beforeSlot:x.local+channel+i-x.channel, afterSlot:y.local+channel+i-y.channel};
      }
    }
    return {...layout, changed, peak};
  };
}

/** Render the two detached timelines with the playback engine and real
 * encoder. Retain one strongest example per fixture, never a frame history. */
export function traceOutput(q: TraceRequest, update?: (state: TraceUpdate) => void): TraceReport {
  const {start,end,frames} = traceWindow(q);
  if (q.audio === 'recording' && !q.bins?.length) throw Error('The audio analysis is missing.');
  const a = tracePlayer(q.before,q,start), b = tracePlayer(q.after,q,start);
  const bins = Array.from({length:Math.min(48,frames)}, () => ({at:-1,count:0,delta:0}));
  const report: TraceReport = {scope:q.scope,start,end,frames,rate:PLAYER_RATE,audio:q.audio,
    slots:0,universes:[],assigned:0,released:0,reassigned:0,compared:0,rows:[],changed:0,bins,cues:[]};
  const {ranges,rows} = comparePatch(a.patch,b.patch,report);
  const universes = new Set<number>();
  let last = -Infinity;
  for (let frame = 0; frame < frames; frame++) {
    const at = start + frame/PLAYER_RATE;
    const ms = frame * (1000/PLAYER_RATE);
    const left = a.read(ms), right = b.read(ms);
    let count = 0, delta = 0;
    for (const range of ranges) {
      const {x,y,channel,seen} = range;
      const ix = x.offset + channel-x.channel, iy = y.offset + channel-y.channel;
      for (let i = 0; i < range.count; i++) {
        const from = left[ix+i], to = right[iy+i];
        if (from === to) continue;
        delta += Math.abs(to-from);
        const fresh = !seen[i];
        if (fresh) {
          seen[i] = 1;
          report.slots++;
          universes.add(range.universe);
        }
        count += hit(x.row,at,fresh);
        if (x.row !== y.row) count += hit(y.row,at,fresh);
        remember(range,i,at,from,to);
      }
    }
    const bin = bins[Math.floor(frame*bins.length/frames)];
    if (bin.at < 0 || delta > bin.delta) { bin.at = at; bin.count = count; bin.delta = delta; }
    const index = at >= q.after.duration ? -1 : cueAt(q.after.cues,at);
    let cue = report.cues.at(-1);
    if (!cue || cue.cue !== index) {
      cue = {cue:index,at,count,frames:0,changed:0,first:-1,last:-1};
      report.cues.push(cue);
    }
    cue.frames++;
    if (count) {
      if (!cue.changed) cue.first = at;
      cue.changed++;
      cue.last = at;
      if (count > cue.count) { cue.at = at; cue.count = count; }
    }
    if (update && (frame === frames-1 || performance.now()-last >= 120)) {
      last = performance.now();
      update({done:frame+1,total:frames});
    }
  }
  report.rows = [...rows.values()].filter(r => r.frames || r.patch);
  report.rows.sort((x,y) => x.first-y.first || y.slots-x.slots || x.after-y.after);
  report.changed = report.rows.filter(r => r.frames).length;
  report.universes = [...universes].sort((a,b) => a-b);
  return report;
}
