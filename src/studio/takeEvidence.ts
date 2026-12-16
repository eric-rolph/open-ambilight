import { agentLabel } from './agentInspect';
import { callNumber } from './callNumbers';
import { wireRoles } from './controlPatch';
import { explainOutput, type ExplainQuery } from './explainOutput';
import type { Show } from './model';
import { lanes, targetForSlot } from './outputLanes';
import { addressOf, attributeLabels, type Attribute } from './outputReview';
import { traceOutput, type TraceMusicData, type TracePeak, type TraceReport, type TraceScope, type TraceUpdate } from './outputTrace';
import { MAX_UNIVERSE } from './patch';
import { PLAYER_RATE } from './playerPackage';
import { check, checkReplayInput } from './replayInput';

type Progress = (update: TraceUpdate) => void;
type Compare = {
  kind: 'compare'; before: Show; after: Show; music: TraceMusicData; scope: TraceScope; at: number;
  fixture?: number; side?: 'before' | 'after'; attribute?: Attribute; start?: number; count?: number; cueStart?: number;
};
type Explain = {
  kind: 'explain'; show: Show; music: TraceMusicData; query: ExplainQuery; replayFrom: number;
  expected?: {universe: number; channel: number; value: number};
};

function ordinal(n: number, max = Number.MAX_SAFE_INTEGER) {
  return Number.isInteger(n) && n >= 1 && n <= max;
}
const label = (s: string) => agentLabel(s.replace(/[\p{Cc}\p{Cf}<>]/gu, ' ')).trim().replace(/[\uD800-\uDBFF]…$/, '…');

// Trim identities and player state here, before anything reaches the tool.
// A peak belongs to a physical address. Its two owners can be different
// fixtures or completely different attributes after a repatch.
function peakRecord(q: Compare, r: TraceReport, p: TracePeak) {
  function role(show: Show, owner: number, local: number) {
    const f = show.fixtures[owner], roles = wireRoles[f.profile];
    return f.personality ? f.personality.channels[local].role : roles[local % roles.length];
  }
  function target(show: Show, owner: number, local: number) {
    const slot = local + 1;
    return {fixture: owner + 1, slot, ...targetForSlot(show.fixtures[owner], slot)};
  }
  return {
    time: p.at, replayFrom: r.start, frames: Math.round((p.at - r.start) * r.rate) + 1, rate: r.rate,
    universe: p.universe, channel: p.channel, from: p.from, to: p.to,
    beforeRole: role(q.before, p.beforeOwner, p.beforeSlot), afterRole: role(q.after, p.afterOwner, p.afterSlot),
    before: target(q.before, p.beforeOwner, p.beforeSlot), after: target(q.after, p.afterOwner, p.afterSlot),
    ...(p.at >= q.before.duration && {beforeEnded: true}), ...(p.at >= q.after.duration && {afterEnded: true}),
  };
}

function page(q: Compare, r: TraceReport) {
  const {before, after, start = 1, count = 8, cueStart = 1, side = 'before', fixture, attribute} = q;
  const filtered = r.rows.filter(row => (fixture === undefined || row[side] === fixture - 1) &&
    (attribute === undefined || row.attributes[attribute]));
  const rows = filtered.slice(start - 1, start - 1 + count).map(row => {
    const a = before.fixtures[row.before], b = after.fixtures[row.after];
    const attributes = Object.fromEntries(Object.entries(row.attributes).map(([attr, p]) => [attr, peakRecord(q, r, p)]));
    return {
      before: a ? row.before + 1 : null, after: b ? row.after + 1 : null,
      beforeName: a && label(a.name), afterName: b && label(b.name),
      beforeAddress: a && addressOf(a), afterAddress: b && addressOf(b),
      first: row.frames ? row.first : null, last: row.frames ? row.last : null,
      frames: row.frames, slots: row.slots, patch: row.patch, attributes,
      peak: attribute ? attributes[attribute] : row.peak && peakRecord(q, r, row.peak),
    };
  });
  const changes = r.cues.filter(c => c.changed > 0);
  const cues = changes.slice(cueStart - 1, cueStart - 1 + 25).map(c => {
    const cue = after.cues[c.cue];
    return {cue: cue ? c.cue + 1 : null, call: cue && callNumber(cue, c.cue), name: cue && label(cue.name),
      at: c.at, count: c.count, first: c.first, last: c.last, frames: c.frames, changed: c.changed};
  });
  const patchRows = r.rows.filter(row => row.patch).length;
  const attributeCounts = Object.fromEntries((Object.keys(attributeLabels) as Attribute[])
    .map(key => [key, r.rows.filter(row => row.attributes[key]).length]));
  return {
    scope: r.scope, history: {start: r.start, end: r.end, rate: r.rate, frames: r.frames},
    replayFrom: r.start, audio: r.audio, sensitivity: q.music.sensitivity,
    take: {before: !!before.take?.length, after: !!after.take?.length},
    outcome: r.changed ? 'changed' : patchRows ? 'patch' : 'unchanged',
    compared: r.compared, assigned: r.assigned, released: r.released, reassigned: r.reassigned, patchRows,
    slots: r.slots, universes: r.universes.slice(0, 256), omittedUniverses: Math.max(0, r.universes.length - 256),
    changed: r.changed, attributeCounts, first: changes[0]?.first ?? null, last: changes.at(-1)?.last ?? null,
    changedFrames: changes.reduce((n, c) => n + c.changed, 0),
    total: filtered.length, start, nextStart: start + rows.length <= filtered.length ? start + rows.length : null, rows,
    changedCues: changes.length, cueStart, nextCueStart: cueStart + cues.length <= changes.length ? cueStart + cues.length : null,
    cues,
    notes: [
      'Simulated timeline output including recorded actions. No live input, external media, safety or hardware verification.',
      'Only shared addresses have comparable bytes. Assigned and released addresses have no implied value.',
      'Filters limit fixture rows and total. Changed counts and cue windows cover the entire rig. Cue numbers refer to the proposed timeline.',
      'Pass a peak side, time and replayFrom to explain_output. Verify the same universe and channel with from for before or to for after.',
      ...(attributeCounts.shutter || attributeCounts.control ?
        ['Review changed shutter or fixed channels against the fixture mode. The inspection lane may be level. Check role and related before attributing the byte to that lane.'] : []),
      ...(before.duration === after.duration ?
        ['An ended timeline outputs blackout. A peak with beforeEnded or afterEnded has no cue to replay on that side.'] : []),
    ],
  };
}

// Only this worker's host can supply a cached trace of the exact same
// immutable revisions, audio and time window. Filters never affect sampling.
export function compareEvidence(q: Compare, update?: Progress, cached?: TraceReport) {
  const {before, after, music, scope, at, start = 1, count = 8, cueStart = 1, side = 'before', fixture, attribute} = q;
  checkReplayInput(music, before, after);
  check(['cue', 'show', 'frame'].includes(scope) && Number.isFinite(at) && at >= 0 &&
    at < (scope === 'cue' ? after.duration : Math.max(before.duration, after.duration)),
    'Choose a valid scope and time inside its timeline.');
  check(ordinal(start) && ordinal(cueStart) && ordinal(count, 25), 'Use positive page positions and request 1 to 25 fixtures.');
  check((side === 'before' || side === 'after') && (fixture === undefined || ordinal(fixture, q[side].fixtures.length)),
    'Choose a fixture on the requested side.');
  check(attribute === undefined || (typeof attribute === 'string' && Object.hasOwn(attributeLabels, attribute)),
    'Choose a supported output attribute.');
  const trace = cached ?? traceOutput({before, after, scope, at,
    audio: music.audio, sensitivity: music.sensitivity, bins: music.bins}, update);
  if (cached) update?.({done: trace.frames, total: trace.frames});
  return {result: page(q, trace), trace};
}

export function explainEvidence(q: Explain, update?: Progress) {
  const {show, music, query, replayFrom, expected} = q;
  checkReplayInput(music, show);
  check(ordinal(query?.fixture, show.fixtures.length) && lanes.includes(query.attr),
    'Choose an existing fixture and lane.');
  const f = show.fixtures[query.fixture - 1];
  const slots = f.personality?.channels.length ?? f.ledCount * wireRoles[f.profile].length;
  check((query.cell === undefined || ordinal(query.cell, f.ledCount)) &&
    (query.slot === undefined || ordinal(query.slot, slots)), 'Choose a cell and optional slot inside the fixture.');
  const {time} = query;
  const steps = Math.round((time - replayFrom) * PLAYER_RATE);
  check(Number.isFinite(time) && Number.isFinite(replayFrom) && replayFrom >= 0 && replayFrom <= time &&
    time < show.duration && replayFrom + steps / PLAYER_RATE < show.duration &&
    Math.abs(replayFrom + steps / PLAYER_RATE - time) <= 1e-7,
    'Use a time on a sampled frame inside the show, relative to replayFrom.');
  if (expected !== undefined)
    check(ordinal(expected?.universe, MAX_UNIVERSE) && ordinal(expected.channel, 512) &&
      Number.isInteger(expected.value) && expected.value >= 0 && expected.value <= 255,
      'Expected output needs a valid universe, channel and byte.');
  const sample = explainOutput(show, query, music, {start: replayFrom,
    progress: update && ((done, total) => update({done, total}))});
  update?.({done: steps + 1, total: steps + 1});
  if (!expected) return {...sample, replayFrom};
  const {universe, channel, value} = expected;
  const observed = sample.channels.find(c => c.universe === universe && c.channel === channel &&
    (query.slot === undefined || c.slot === query.slot))?.value ?? null;
  return {...sample, replayFrom, expected: {universe, channel, value}, observed, verified: observed === value};
}
