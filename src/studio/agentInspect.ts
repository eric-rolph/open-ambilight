import { callNumber } from './callNumbers';
import { customChannels, wireRoles } from './controlPatch';
import { capabilities, equipment, inventory, layerLimits, layerUnits, type Inventory } from './equipment';
import { nativeMap } from './nativeFrame';
import { type Cue, type Fixture, type Layer, type Show, fixtureNumbers } from './model';
import { recordingHash, recordingLength, recordingMap } from './nightfallRecording';
import { buildPatch, type PatchRow } from './patch';
import { pixelLooks } from './pixelLook';
import { cuePreserves, layerPreserves } from './programming';
import { peakIn } from './stemStudy';
import { atCode } from './syncClock';
import { preserveTrackingInterval, rowAttributes, settledInstruction, trackingBounds, type Attribute, type Instruction } from './tracking';
import { cueDuration } from './transition';

// Read a validated, expanded Studio show. Never spread the project, operator notes,
// media references, network endpoints, raw profile declarations or unknown extension fields.
export { label as agentLabel };
function label(text: string, limit = 64) {
  if (/[\\/@]|\b(?:data|file|blob):|%2f|%5c|\b(?:\d{1,3}\.){3}\d{1,3}\b|\.(?:wav|mp[34]|m4[av]|flac|mov|jpg|png|json|show|gdtf|mvr)\b/i.test(text))
    return '[hidden]';
  return text.length <= limit ? text : text.slice(0, limit - 1) + '…';
}
function index(value: number, max: number, field: string) {
  if (!Number.isInteger(value) || value < 1 || value > max)
    throw new RangeError(field + ' must be a whole number from 1 to ' + max + '.');
  return value - 1;
}

const round = (value: number) => Math.round(value * 10000) / 10000;
let nightfall: ReturnType<typeof recordingMap> | undefined;
function music(show: Show, i: number, detail = false) {
  const { time, live } = show.cues[i];
  const end = show.cues[i + 1]?.time ?? show.duration;
  // The captured interval must match after moving, splitting or retiming cues.
  if (live && live.start === time && live.end === end) {
    const { energy, bass, air, attacks, peak, tone, rise } = live;
    return { source: 'live capture', energy, bass, air, attacks, peak, tone, rise };
  }
  if (show.beatSha256 !== recordingHash || show.duration !== recordingLength) return;
  const { moments, study } = (nightfall ??= recordingMap());
  const scene = moments.findLast(m => m.time <= time)?.scene;
  const stems = detail && study ? {
    drums: round(peakIn(study.drums, time, end)), bass: round(peakIn(study.bass, time, end)),
    vocals: round(peakIn(study.vocals, time, end)), other: round(peakIn(study.other, time, end)),
    kick: round(peakIn(study.kick, time, end)),
  } : undefined;
  return { source: 'Nightfall recording map', sceneAtStart: scene, stemPeaks: stems };
}

function profileSource(f: Fixture) {
  const p = f.personality;
  if (!p) return 'generic';
  if (p.catalog) return 'catalog';
  return p.fidelity ? 'GDTF' : 'custom';
}

export function agentOverview(show: Show) {
  const patch = buildPatch(show.fixtures);
  const rig = inventory(show.fixtures);
  const profiles = { generic: 0, catalog: 0, GDTF: 0, custom: 0 };
  for (const f of show.fixtures) profiles[profileSource(f)]++;
  const { width, height, depth, backdrop } = show.venue;
  // Keep the end of long productions visible, with real one-based cue numbers.
  const cueCount = show.cues.length;
  const n = Math.min(64, cueCount);
  const timeline = Array.from({ length: n }, (_, j) => {
    const i = n === cueCount ? j : Math.round(j * (cueCount - 1) / (n - 1));
    const c = show.cues[i];
    return {
      cue: i + 1, name: label(c.name), time: c.time, fade: c.fade, layers: c.layers.length,
      palette: c.arc?.palette, locked: c.arc?.locked, music: music(show, i),
    };
  });
  return {
    scope: 'Software patch only. Capability counts exclude muted fixtures. Hardware and output are unverified.',
    name: label(show.name), duration: show.duration, bpm: show.bpm, beatOffset: show.beatOffset ?? 0,
    master: show.master, venueMeters: { width, height, depth, backdrop },
    rig: {
      fixtures: show.fixtures.length, enabled: rig.enabled.length, pixels: patch.pixels, profiles,
      capabilities: { ...rig.counts, nativeBlades: rig.enabled.filter(({ f }) => nativeMap(f.personality)).length },
      groups: rig.byGroup.map(g => ({ ...g, level: show.levels[g.role] })),
    },
    patch: {
      valid: patch.valid, universes: patch.universes.length, channels: patch.channels,
      requiresReview: patch.requiresReview, errorCount: patch.errors.length,
      errors: patch.errors.slice(0, 8).map(e => label(e, 112)),
    },
    executors: show.executors?.length ?? 0, simulatedEffects: show.effects?.length ?? 0,
    cueCount, omittedCues: cueCount - n, timeline,
  };
}

function fixtureRow(row: PatchRow, fixture: number) {
  const { fixture: f, custom } = row;
  const { controls, color, cells, feed, range } = equipment(f);
  const p = f.personality;
  const slots = { mapped: 0, held: 0, fixed: 0, off: 0, unassigned: 0 };
  const roles = new Set<string>();
  if (!row.spans.length) slots.unassigned = row.channels;
  else if (custom) {
    // The compiled mode can put a wheel drive in an otherwise idle slot.
    for (const ch of customChannels(row)) {
      slots[ch.state]++;
      if (ch.state === 'mapped') roles.add(ch.role);
    }
  } else {
    slots.mapped = row.channels;
    for (const role of wireRoles[f.profile]) roles.add(role);
  }
  const wheels = custom?.wheels && [...custom.wheels.values()].map(w => ({
    wheel: w.key, positions: w.positions.size, rotation: w.drive > 0,
  }));
  return {
    fixture, id: label(f.id, 128), name: label(f.name), enabled: f.enabled, group: f.group, kind: f.kind,
    position: { x: round(f.x), y: round(f.y), depth: round(f.depth), rotation: f.rotation },
    profile: {
      source: profileSource(f), base: f.profile, catalog: p?.catalog,
      manufacturer: p && label(p.manufacturer), model: p && label(p.name), mode: p && label(p.mode),
      mappedRoles: [...roles], slots,
      declaredChannels: p?.fidelity?.channels.length, photometrySamples: f.photometry?.samples.length,
    },
    controls: capabilities.filter(k => controls[k]), color, cells, feed, zoomDegrees: range, wheels,
    nativeBlades: !!custom?.native,
    panDegrees: controls.pan ? trackingBounds(f, 'pan') : undefined,
    tiltDegrees: controls.tilt ? trackingBounds(f, 'tilt') : undefined,
    patch: {
      universe: f.dmxUniverse, channel: f.dmxChannel, channels: row.channels,
      endUniverse: row.spans.length ? row.endUniverse : null, endChannel: row.spans.length ? row.endChannel : null,
      errors: row.errors.slice(0, 4).map(e => label(e, 112)),
    },
  };
}

export function agentFixtures(show: Show, start: number, count: number) {
  const total = show.fixtures.length;
  index(count, 25, 'Fixture count');
  if (!total && start === 1) return { start, total, nextStart: null, fixtures: [] };
  const first = index(start, total, 'First fixture');
  // Compile the entire patch so collisions with fixtures outside this page survive.
  const rows = buildPatch(show.fixtures).rows.slice(first, first + count);
  return {
    start, total, nextStart: first + rows.length < total ? start + rows.length : null,
    fixtures: rows.map((r, i) => fixtureRow(r, start + i)),
  };
}

function authorship(item: Layer | Cue, kept: Set<string>) {
  return {
    origin: item.program?.origin ?? 'unknown',
    fields: item.program?.fields && { ...item.program.fields },
    protected: [...kept],
    released: item.program?.released?.slice(),
  };
}

function layerRow(rig: Inventory, l: Layer, layer: number) {
  return {
    layer, id: label(l.id, 128), name: label(l.name), enabled: l.enabled,
    target: l.mask ? 'mask' : l.target, enabledTargets: layerUnits(rig, l).length,
    effect: l.effect, movement: l.movement, signal: l.signal, colors: [...l.colors], level: l.level,
    phraseKeys: l.choreography?.keys.length, focusKeys: l.focusPath?.keys.length,
    protected: [...layerPreserves(l)], origin: l.program?.origin ?? 'unknown',
    rigLimits: layerLimits(rig, l).map(limit => limit.label),
  };
}

function layerDetail(show: Show, l: Layer, layer: number) {
  const path = l.focusPath, phrase = l.choreography;
  const mask = l.mask && fixtureNumbers(l.mask, show.fixtures);
  return {
    layer, name: label(l.name), id: label(l.id, 128), program: authorship(l, layerPreserves(l)),
    maskSize: l.mask?.length, maskOmitted: mask === undefined ? undefined : mask.length > 512,
    fixtureRanges: mask !== undefined && mask.length <= 512 ? mask : undefined,
    amount: l.amount, blend: l.blend, speed: l.speed, spread: l.spread, phase: l.phase, travel: l.travel,
    phaser: l.phaser, zoom: l.zoom, iris: l.iris, frost: l.frost, gobo: l.gobo,
    framing: l.framing && structuredClone(l.framing),
    focusDistance: l.focusDistance, point: l.point && { ...l.point },
    inheritMotion: l.inheritMotion, keepColor: l.keepColor,
    // Model validation caps these numeric tracks at 32 beat keys and 128 focus keys.
    choreography: phrase && {
      beats: phrase.beats, loop: phrase.loop, keys: phrase.keys.map((key, i) => ({ key: i + 1, ...key })),
    },
    focusPath: path && {
      active: path.active, keys: path.keys.map((key, i) => ({ key: i + 1, ...key })),
    },
  };
}

type TrackingExample = Pick<Instruction, 'kind' | 'owner' | 'value'> & {
  fixture: number;
  attribute: Attribute;
  originCue: number;
  protectedOnRegeneration: boolean;
  keys?: { key: number; time: number; value: number }[];
  keyCount?: number;
  omittedKeys?: number;
};

// Count each lane's last instruction once. Explicit releases must end old
// holds, while a protected release still belongs to its operator.
function tracking(show: Show, index: number) {
  const visited = new Map<string, Set<Attribute>>();
  const numbers = new Map(show.fixtures.map((f, j) => [f.id, j + 1]));
  const examples: TrackingExample[] = [], paths: TrackingExample[] = [];
  let editsHere = 0, inherited = 0, operator = 0, protectedCount = 0, movingLanes = 0;
  for (let i = index; i >= 0; i--) {
    for (const [id, row] of Object.entries(show.cues[i].tracking ?? {})) {
      const seen = visited.get(id) ?? new Set<Attribute>();
      visited.set(id, seen);
      for (const key of rowAttributes(row)) {
        if (seen.has(key)) continue;
        seen.add(key);
        const edit = row[key]!;
        if (i === index) editsHere++;
        else inherited++;
        if (edit.owner === 'operator') operator++;
        const protectedOnRegeneration = preserveTrackingInterval(edit, true);
        if (protectedOnRegeneration) protectedCount++;
        const keys = i === index ? edit.keys : undefined;
        if (keys) movingLanes++;
        const list = keys ? paths : examples;
        if (list.length >= 8) continue;
        // A dense bank of static looks must not hide an active path. Keep
        // true key numbers and the endpoint when sampling a long recording.
        const count = Math.min(keys?.length ?? 0, 8);
        list.push({
          fixture: numbers.get(id)!, attribute: key, originCue: i + 1, owner: edit.owner,
          kind: edit.kind, value: i === index ? edit.value : settledInstruction(edit).value,
          protectedOnRegeneration,
          ...(keys ? {
            keyCount: keys.length, omittedKeys: keys.length - count,
            keys: Array.from({ length: count }, (_, j) => {
              const n = Math.round(j * (keys.length - 1) / (count - 1));
              return { key: n + 1, time: keys[n].time, value: keys[n].value };
            }),
          } : {}),
        });
      }
    }
  }
  return {
    fixtures: visited.size, editsHere, inherited, operator, protectedOnRegeneration: protectedCount,
    movingLanes, examples: [...paths, ...examples].slice(0, 8),
  };
}

export function agentCue(show: Show, cue: number, layer?: number) {
  const i = index(cue, show.cues.length, 'Cue');
  const c = show.cues[i];
  const selectedLayer = layer === undefined ? undefined :
    layerDetail(show, c.layers[index(layer, c.layers.length, 'Layer')], layer);
  const end = show.cues[i + 1]?.time ?? show.duration;
  const rig = inventory(show.fixtures);
  const arc = c.arc;
  const transition = c.transition;
  const fx = (show.effects ?? []).filter(f => f.start < end && f.start + f.duration > c.time);
  return {
    scope: 'Times are seconds. Choreography uses cue-relative beats. Focus paths and tracked motion use cue-relative seconds. Tracked angles are degrees and hold their endpoint in later cues. Rig limits precede tracking, fades and other layers.',
    cue, id: label(c.id, 128), name: label(c.name), callNumber: callNumber(c, i),
    time: c.time, end, fade: c.fade, transitionSeconds: cueDuration(c), trigger: c.trigger && { ...c.trigger },
    transition: transition && {
      order: transition.order, stagger: transition.stagger, landPosition: transition.landPosition,
      individualFixtures: Object.keys(transition.individual ?? {}).length,
      partCount: transition.parts?.length ?? 0,
      parts: transition.parts?.slice(0, 8).map(({ number, lanes, delay, duration, ease, fixtures }) =>
        ({ number, lanes: [...lanes], delay, duration, ease, fixtures: fixtures.length })),
    },
    timecode: show.timecode && atCode(show.timecode, c.time),
    beats: round((end - c.time) * show.bpm / 60), phraseFamily: c.phraseFamily, music: music(show, i, true),
    lastSectionDirection: c.scoreOrigin && {
      style: c.scoreOrigin.style, author: c.scoreOrigin.author, scene: c.scoreOrigin.scene,
      analysis: c.scoreOrigin.analysis, from: c.scoreOrigin.from, to: c.scoreOrigin.to,
      pinnedForSuggestions: !!c.scoreOrigin.pinned,
    },
    program: authorship(c, cuePreserves(c)), tracking: tracking(show, i),
    arc: arc && { palette: arc.palette, shape: arc.shape, level: arc.level, motion: arc.motion,
      width: arc.width, locked: arc.locked },
    pixelTracks: pixelLooks(c).map(t => ({ ...t })),
    simulatedEffects: fx.slice(0, 12).map(({ kind, start, duration, enabled }) => ({ kind, start, duration, enabled })),
    omittedEffects: Math.max(0, fx.length - 12),
    layers: c.layers.map((l, j) => layerRow(rig, l, j + 1)),
    selectedLayer,
  };
}
