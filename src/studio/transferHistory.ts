import { beamByte, beamControls, beamLevel, type BeamMap } from './beamControl';
import { catalogGobo, isWheel, matchingDetent, wheelSelector } from './goboSlots';
import type { Cue, Fixture } from './model';
import { isNative, nativeLanes, nativeMap } from './nativeFrame';
import type { Personality } from './personalities';
import { touringModes, zoomRange } from './touring';
import type { Attribute, Instruction } from './tracking';
import { trackingKeyIssue, type TrackingKey } from './trackingKeys';

/** A snapshot, never a live patch reference. A later tour, fixture copy or
 * cue import may reuse an ID or remove the original fixture altogether. */
type Endpoint = {
  id: string;
  name: string;
  mode: string;
  universe: number;
  start: number;
  channel?: number;
};
export type TransferStep = {
  from: Endpoint;
  to: Endpoint;
  attribute: Attribute;
  cue: string;
  first: number;
  callNumber?: number;
  playback?: number;
  kind: Instruction['kind'];
  owner: Instruction['owner'];
  value: Instruction['value'];
  keys?: TrackingKey[];
  protected?: true;
  toValue?: string;
  /** A guard written to end a span, distinct from an authored release. */
  generated?: 'source' | 'destination';
};

// Absolute coarse selector, not a relative slot, fine channel or drive.
// A software mask has no selector. Never use a wheel's byte for that preview.
function channel(p: Personality, start: number, attr: string) {
  if (attr === 'gobo') return;
  const motor = nativeMap(p);
  const offset = attr === 'iris' || attr === 'frost'
    ? beamControls(p).find(m => m.key === attr)?.slot ?? -1
    : isWheel(attr)
    ? wheelSelector(p, attr)
    : isNative(attr) && motor
      ? motor.offset + motor.stride * nativeLanes.indexOf(attr)
      : p.channels.findIndex(c => c.role === (attr === 'level' ? 'dimmer' : attr) && !c.cell);
  if (offset >= 0 && start > 0 && start + offset <= 512) return start + offset;
}

// A fine iris has a limited stationary range (the remaining words can be
// macros). Indexed optics occupy a short list of stops, not all 256 bytes.
function increments(map: BeamMap) {
  return map.stops ? map.stops.length - 1 : Math.abs(map.range![1] - map.range![0]);
}

/** Compare the actual attainable aperture before accepting a transfer.
 * A finer drive can still reproduce a different value if the old drive
 * rounded the requested percentage to an indexed stop. Never silently
 * change that stop or downgrade the original resolution during a fade. */
export function apertureTransferIssue(from: Personality | undefined, to: Personality | undefined, attr: string, value?: unknown): string | undefined {
  if (attr !== 'iris' && attr !== 'frost') return;
  const a = from && beamControls(from).find(m => m.key === attr);
  const b = to && beamControls(to).find(m => m.key === attr);
  if (!a || !b) return 'No verified ' + attr + ' control on both modes.';
  const resolution = increments(b);
  if (increments(a) > resolution)
    return 'Reduced ' + attr + ' precision. Keep at least ' + (increments(a) + 1) + ' stationary positions.';
  if (value == null) return;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1)
    return 'Check the ' + attr + ' percentage.';
  const prior = beamLevel(a, beamByte(a, value));
  const next = beamLevel(b, beamByte(b, value));
  // A continuous range can reproduce a coarse stop to half of one
  // addressable step. Two discrete filters need the same nominal stop.
  const tolerance = b.stops ? 0 : Math.abs(b.range![3] - b.range![2]) / (2 * resolution);
  if (prior === undefined || next === undefined || Math.abs(prior - next) > tolerance + 1e-12)
    return 'The selected ' + attr + ' value would land at a different stop.';
}
export function selectorChannel(f: Fixture, attr: string): number | undefined {
  if (f.personality) return channel(f.personality, f.dmxChannel, attr);
}

function snapshot(f: Fixture, attr: Attribute): Endpoint {
  const mode = f.personality?.catalog;
  if (!mode) throw Error('Review the factory mode before recording a tracking transfer.');
  const mapped = selectorChannel(f, attr);
  return {
    id: f.id, name: f.name, mode, universe: f.dmxUniverse, start: f.dmxChannel,
    ...(mapped !== undefined ? { channel: mapped } : {}),
  };
}

const maxSteps = 32;
export function withTransfer(
  move: Instruction, from: Fixture, to: Fixture, attribute: Attribute,
  cue: Cue, index: number, playback: number | undefined,
  value: Instruction['value'], generated?: TransferStep['generated'],
): Instruction {
  const prior = move.transfers ?? [];
  if (prior.length >= maxSteps)
    throw Error('This instruction has 32 transfers. Archive the show and reprogram the instruction before transferring again.');
  const step: TransferStep = {
    from: snapshot(from, attribute), to: snapshot(to, attribute), attribute, cue: cue.id, first: index + 1,
    ...(playback !== undefined ? { playback } : cue.callNumber !== undefined ? { callNumber: cue.callNumber } : {}),
    kind: move.kind, owner: move.owner, value: move.value,
    ...(move.keys ? { keys: structuredClone(move.keys) } : {}),
    ...(move.protected ? { protected: true } : {}),
    ...(typeof value === 'string' && value !== move.value ? { toValue: value } : {}),
    ...(generated ? { generated } : {}),
  };
  // The two automatic guards close a span. Only the destination runs the
  // path, and later editing must never rewrite its historical snapshot.
  const result = {
    ...move, value: generated ? null : value, kind: generated ? 'restore' : move.kind,
    transfers: [...prior, step],
  } as Instruction;
  if (generated) delete result.keys;
  return result;
}

/** Record the next receiver mode only when the instruction already has
 * a path. A source-side guard isn't another move onto the receiver.
 * CAD can move the fixture before staging its required mode. In that
 * case the old mode might not even fit at the proposed new address. */
export function remapTransfer(
  move: Instruction, from: Fixture, to: Fixture, attr: Attribute, cue: Cue, index: number,
  playback: number | undefined, value: Instruction['value'],
) {
  const last = move.transfers?.at(-1)?.to;
  if (last?.id !== from.id || !from.personality?.catalog || !to.personality?.catalog) return;
  const original = !from.enabled && last.mode === from.personality.catalog &&
    (last.universe !== from.dmxUniverse || last.start !== from.dmxChannel)
    ? { ...from, name: last.name, dmxChannel: last.start, dmxUniverse: last.universe } : from;
  return withTransfer(move, original, to, attr, cue, index, playback, value);
}

const stepKeys = new Set([
  'from', 'to', 'attribute', 'cue', 'first', 'callNumber', 'playback', 'kind', 'owner',
  'value', 'keys', 'protected', 'toValue', 'generated',
]);
const endKeys = new Set(['id', 'name', 'mode', 'universe', 'start', 'channel']);
const signatureKeys = [...stepKeys, ...endKeys, 'time'];
// JSON property order can change in an external editor. Route order cannot.
export function transferSignature(move: Instruction) {
  return move.transfers && JSON.stringify(move.transfers, signatureKeys);
}
function record(x: unknown, keys: Set<string>): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x) &&
    (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null) &&
    Object.keys(x).every(k => keys.has(k));
}
const label = (v: unknown, max = 128) =>
  typeof v === 'string' && v.length <= max && !!v.trim() && !/[\x00-\x1f]/.test(v);
const positive = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= max;
let catalog: Map<string, Personality> | undefined;
function endpoint(x: unknown, attr: Attribute): x is Endpoint {
  if (!record(x, endKeys) || !label(x.id) || !label(x.name, 256) || typeof x.mode !== 'string' ||
      !positive(x.universe, 32768) || !positive(x.start, 512)) return false;
  catalog ??= new Map(touringModes().map(p => [p.catalog!, p]));
  const p = catalog.get(x.mode);
  if (!p || x.start + p.channels.length > 513) return false;
  const expected = channel(p, x.start, attr);
  return expected === undefined ? !Object.hasOwn(x, 'channel') &&
    (attr === 'gobo' || attr === 'level' || attr === 'color' || attr.startsWith('cell:'))
    : x.channel === expected;
}

function supportsValue(p: Personality, attr: Attribute, v: unknown) {
  if (typeof v !== 'number') return true;
  if (attr === 'pan') return Math.abs(v) <= p.panRange / 2;
  if (attr === 'tilt') return Math.abs(v) <= p.tiltRange / 2;
  if (attr !== 'zoom') return true;
  const limits = zoomRange(p);
  return v >= Math.min(...limits) && v <= Math.max(...limits);
}

// The containing move may have been edited or blocked since the transfer.
// Validate historical tokens against their own factory modes, not today's value.
export function validateTransfers(
  data: unknown, attr: Attribute, checkValue: (attr: Attribute, v: unknown) => void,
): void {
  const invalid = () => Error('Invalid tracking transfer history.');
  if (!Array.isArray(data) || data.length < 1 || data.length > maxSteps) throw invalid();
  for (const s of data) {
    if (!record(s, stepKeys) || s.attribute !== attr || !endpoint(s.from, attr) || !endpoint(s.to, attr) ||
        !label(s.cue) || !positive(s.first, Object.hasOwn(s, 'playback') ? 32 : 512) ||
        (Object.hasOwn(s, 'playback') && !positive(s.playback, 64)) ||
        (Object.hasOwn(s, 'callNumber') && (s.playback !== undefined || typeof s.callNumber !== 'number' ||
          s.callNumber < 0.001 || s.callNumber > 99999.999 || Math.round(s.callNumber * 1000) / 1000 !== s.callNumber)) ||
        (s.kind !== 'move' && s.kind !== 'restore' && s.kind !== 'block') ||
        (s.owner !== 'operator' && s.owner !== 'assistant') ||
        (Object.hasOwn(s, 'protected') && s.protected !== true) ||
        (Object.hasOwn(s, 'generated') && (s.value === null || s.from.id === s.to.id ||
          (s.generated !== 'source' && s.generated !== 'destination'))) ||
        (s.from.id === s.to.id && s.from.mode === s.to.mode &&
          s.from.start === s.to.start && s.from.universe === s.to.universe)) throw invalid();
    if (s.value !== null) checkValue(attr, s.value);
    const p = catalog!.get(s.from.mode)!, q = catalog!.get(s.to.mode)!;
    if (!supportsValue(p, attr, s.value) || !supportsValue(q, attr, s.value)) throw invalid();
    if (Object.hasOwn(s, 'keys')) {
      if (s.playback !== undefined || s.kind !== 'move' ||
          (attr !== 'pan' && attr !== 'tilt' && attr !== 'zoom') ||
          trackingKeyIssue(s.keys, s.value, attr, [-Infinity, Infinity])) throw invalid();
      for (const key of s.keys as TrackingKey[]) {
        checkValue(attr, key.value);
        if (!supportsValue(p, attr, key.value) || !supportsValue(q, attr, key.value)) throw invalid();
      }
    }
    if (apertureTransferIssue(p, q, attr, s.value)) throw invalid();
    if (isNative(attr) && (p.manufacturer !== q.manufacturer || p.name !== q.name)) throw invalid();
    if (isWheel(attr)) {
      const head = (personality: Personality) => ({
        kind: 'moving_head', profile: 'head', ledCount: 1, personality,
      }) as Fixture;
      const expected = matchingDetent(head(p), head(q), attr, s.value as string | null);
      if (expected === undefined || (expected === s.value ? Object.hasOwn(s, 'toValue') : s.toValue !== expected))
        throw invalid();
    } else if (Object.hasOwn(s, 'toValue')) throw invalid();
  }
}

const address = (end: Endpoint, name: (v: string) => string) =>
  name(end.name) + ' · U' + end.universe + '.' + String(end.channel ?? end.start).padStart(3, '0') +
  (end.channel === undefined ? ' start' : '');
function valueLabel(s: TransferStep) {
  if (s.value === null) return 'Release';
  if (isWheel(s.attribute)) return catalogGobo(s.attribute, s.value)?.label ?? String(s.value);
  if (typeof s.value !== 'number') return s.value;
  if (s.attribute === 'pan' || s.attribute === 'tilt' || s.attribute === 'zoom') return s.value + '°';
  return +(s.value * 100).toFixed(4) + '%';
}
export function transferSteps(move?: Instruction, name = (s: string) => s): { route: string; detail: string }[] {
  return (move?.transfers ?? []).map(s => ({
    route: address(s.from, name) + ' → ' + address(s.to, name),
    detail: [
      s.playback === undefined ? 'Cue ' + (s.callNumber ?? s.first) : 'Playback ' + s.playback + ' · Step ' + s.first,
      s.kind === 'restore' ? 'Restore' : s.kind === 'block' ? 'Block' : '',
      valueLabel(s), s.keys && s.keys.length + ' keyframes to ' + s.keys.at(-1)!.value + '°',
      s.owner === 'assistant' ? 'Assistant' : 'Operator',
      s.protected ? 'Protected at transfer' : 'Unlocked at transfer',
      s.from.mode === s.to.mode ? s.from.mode : s.from.mode + ' → ' + s.to.mode,
      s.generated ? 'Auto restore at ' + s.generated : '',
    ].filter(Boolean).join(' · '),
  }));
}
export function transferLines(move?: Instruction): string[] {
  return transferSteps(move).flatMap(s => [s.route, s.detail]);
}
