import { beamControls, beamByte, type BeamMap } from './beamControl';
import type { Fixture } from './model';
import type { Framing } from './framing';
import { frameByte, isFrameRole } from './gdtfFrame';
import { signedTravel } from './gdtfTravel';
import { directMixWheel } from './gdtfAdditive';
import { holdRoles, personalityProfile, validatePersonality, type Personality } from './personalities';
import { touringChart, zoomRange } from './touring';
import { goboSlots, goboWheels, type GoboWheel, wheelSelector, driveWidth, splitWheel, wheelMotion, wheelWord } from './goboSlots';
import { nativeMap, writeNative, type NativeFrame, type NativeMap } from './nativeFrame';
import { isVl, vlSelector, vlWord } from './vlOptics';
import { encodeSpinByte, encodeStrobeByte, type StrobeSpec } from './strobe';

export const MAX_UNIVERSE = 32768;
const MAX_PIXELS = 250000;
const MAX_FIXTURES = 8192;
const CHANNELS = { rgb: 3, rgbw: 4, dimmer: 1, head: 8 } as const;
const RECORD_SIZE = 514;
const HEADER_SIZE = 8;

interface Span {
  universe: number;
  channel: number;
  count: number;
  offset: number;
}

export interface PatchRow {
  id: string;
  channels: number;
  endUniverse: number;
  endChannel: number;
  errors: string[];
  fixture: Fixture;
  spans: Span[];
  custom?: CustomMode;
}
interface CustomMode {
  /** Every slot corresponds exactly to one ordered 8-bit RGB component. */
  packedRgb: boolean;
  /** First slot of a complete RGBW tail with no per-cell dimmer or fine controls. */
  rgbwStart?: number;
  native?: NativeMap;
  /** Zero-based selector followed by two non-held rotation bytes. */
  rotatingSelector?: number;
  wheels?: Map<number, { key: GoboWheel; positions: Map<string,number>; drive: 0 | 1 | 2; macros: boolean; banked: boolean }>;
  banked?: boolean;
  drives?: Map<number, { key: GoboWheel; selector: number; width: number }>;
  mode: Personality;
  panSpan: number;
  tiltSpan: number;
  beam: readonly [number, number];
  mixWheel?: number;
  hold: boolean;
  optics: BeamMap[];
  /** Signed slot distance from each coarse channel to its fine byte, or zero for 8-bit. */
  fineOffsets: Int16Array;
  /** Index 0 is master. Other indices correspond to one-based cells. */
  dimmers: Uint8Array;
  whites: Uint8Array;
  intensityOnly: boolean;
}

export interface Patch {
  valid: boolean;
  errors: string[];
  rows: PatchRow[];
  universes: number[];
  channels: number;
  pixels: number;
  layoutKey: string;
  headCount: number;
  requiresReview: boolean;
  holdMask?: Uint8Array;
}

export type Aim = {
  native?: NativeFrame;
  pan: number;
  tilt: number;
  fixedGobo?: string;
  indexedGobo?: string;
  secondGobo?: string;
  prism1?: string;
  prism2?: string;
  zoom?: number;
  focusDistance?: number;
  iris?: number;
  frost?: number;
  framing?: Framing;
  strobe?: StrobeSpec;
  strobeTube?: number;
  panSpin?: number;
  tiltSpin?: number;
};
export type Aims = ReadonlyMap<string, Aim>;
export type Colors = ReadonlyMap<string, Uint8Array>;

/** A dedicated white emitter follows intensity, even when the look is saturated.
 * Any color channel anywhere in the mode preserves the usual RGBW extraction. */
export function isIntensityOnly(f: Fixture): boolean {
  const channels = f.personality?.channels;
  if (!channels) return f.profile === 'dimmer';
  return channels.some(c => c.role === 'dimmer' || c.role === 'white') &&
    !channels.some(c => ['red', 'green', 'blue', 'cyan', 'magenta', 'yellow'].includes(c.role));
}

function channelWidth(f: Fixture): number {
  if (f.personality !== undefined) {
    const n = f.personality?.channels?.length;
    return validInteger(n, 512) ? n : 0;
  }
  return Object.hasOwn(CHANNELS, f.profile) ? CHANNELS[f.profile] : 0;
}

function validInteger(n: number, max: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= max;
}

/** A pixel or head is indivisible. Pad an incomplete tail of a universe with zeroes. */
function split(universe: number, channel: number, count: number, width: number): Span[] {
  const spans: Span[] = [];
  while (count > 0) {
    const fit = Math.floor((513 - channel) / width);
    if (fit > 0) {
      const n = Math.min(count, fit);
      spans.push({ universe, channel, count: n, offset: 0 });
      count -= n;
    }
    universe++;
    channel = 1;
  }
  return spans;
}

/** Returns a new patch in fixture order. Disabled fixtures keep their allocation. */
export function autoPatch(fixtures: readonly Fixture[], universe = 1, channel = 1): Fixture[] {
  if (!validInteger(universe, MAX_UNIVERSE) || !validInteger(channel, 512)) {
    throw new RangeError('Use universe 1–32768 and channel 1–512.');
  }
  return fixtures.map((f) => {
    const width = channelWidth(f);
    if (!width || !validInteger(f.ledCount, MAX_PIXELS)) {
      return { ...f, dmxUniverse: universe, dmxChannel: channel };
    }
    const spans = split(universe, channel, f.personality ? 1 : f.ledCount, width);
    const last = spans[spans.length - 1];
    universe = last.universe;
    channel = last.channel + last.count * width;
    if (channel > 512) {
      universe++;
      channel = 1;
    }
    return { ...f, dmxUniverse: spans[0].universe, dmxChannel: spans[0].channel };
  });
}

// Some moving battens have a shared control block followed by many cells.
// Only use the compact writer when every local assignment belongs to this tail.
function rgbwTail(mode: Personality) {
  const start = mode.channels.length - 4 * mode.cells;
  if (start < 0 || mode.cells < 2) return;
  const order = ['red', 'green', 'blue', 'white'];
  for (let i = 0; i < mode.channels.length; i++) {
    const { cell, role } = mode.channels[i];
    if (i < start) {
      if (cell !== undefined) return;
    } else if (cell !== Math.floor((i - start) / 4) + 1 || role !== order[(i - start) % 4]) return;
  }
  return start;
}

/** Compile once per edit. Each span has a byte offset into the final packed frame. */
export function buildPatch(fixtures: readonly Fixture[]): Patch {
  const ids = new Map<string, PatchRow>();
  const occupied = new Set<number>();
  const intervals: { row: PatchRow; start: number; end: number }[] = [];
  const errors: string[] = [];
  let channels = 0,
    pixels = 0,
    headCount = 0;
  if (fixtures.length === 0) errors.push('Add a fixture to patch the show.');
  if (fixtures.length > MAX_FIXTURES) errors.push('A patch supports up to 8,192 fixtures.');

  const rows = fixtures.map((f, index): PatchRow => {
    const width = channelWidth(f);
    const { dmxUniverse: u, dmxChannel: c, ledCount: count } = f;
    const row: PatchRow = {
      id: f.id,
      channels: 0,
      endUniverse: u,
      endChannel: c,
      errors: [],
      fixture: f,
      spans: [],
    };
    const duplicate = ids.get(f.id);
    if (!f.id) row.errors.push('Missing fixture ID.');
    if (duplicate) {
      if (!duplicate.errors.includes('Duplicate ID.')) duplicate.errors.push('Duplicate ID.');
      row.errors.push('Duplicate ID.');
    } else ids.set(f.id, row);
    if (f.personality !== undefined) {
      try {
        validatePersonality(f.personality);
        if (f.personality.cells !== count || f.profile !== personalityProfile(f.personality))
          throw Error('Reapply this mode to match its profile and cell count.');
        const stripOptic = touringChart(f.personality)?.stripOptic;
        const movingHead = f.personality.channels.some((c) => c.role === 'pan' || c.role === 'tilt');
        if (movingHead && !stripOptic && count > 1 && f.kind !== 'moving_head')
          throw Error('Reapply the multi-zone wash to restore its pan and tilt geometry.');
        if (stripOptic && (f.kind !== 'strip' || f.optic !== stripOptic))
          throw Error('Reapply this mode to restore its strip optics before output.');
        // Freeze the reviewed assignments into this patch, independent of editor drafts.
        const mode = structuredClone(f.personality);
        const dimmers = new Uint8Array(count + 1);
        const whites = new Uint8Array(count + 1);
        const fineOffsets = new Int16Array(mode.channels.length);
        const fineSlots = new Map<string, number>();
        let hold = false;
        let panSpan = mode.panRange, tiltSpan = mode.tiltRange;
        mode.channels.forEach(({ role, cell }, i) => {
          if (role === 'pan') panSpan = signedTravel(mode.channels[i], panSpan);
          if (role === 'tilt') tiltSpan = signedTravel(mode.channels[i], tiltSpan);
          if (role === 'dimmer') dimmers[cell ?? 0] = 1;
          if (role === 'white') whites[cell ?? 0] = 1;
          if (holdRoles.has(role)) hold = true;
          if (role.endsWith('Fine')) fineSlots.set(role.slice(0, -4) + '/' + (cell ?? 0), i);
        });
        if (fineSlots.size)
          mode.channels.forEach(({ role, cell }, i) => {
            const slot = fineSlots.get(role + '/' + (cell ?? 0));
            if (slot !== undefined) fineOffsets[i] = slot - i;
          });
        row.custom = {
          rgbwStart: rgbwTail(mode),
          packedRgb: mode.channels.length === 3 * count && mode.channels.every((ch, i) =>
            ch.cell === Math.floor(i / 3) + 1 &&
            ch.role === (i % 3 === 0 ? 'red' : i % 3 === 1 ? 'green' : 'blue')),
          native: nativeMap(mode),
          panSpan, tiltSpan, beam: zoomRange(mode), mixWheel: directMixWheel(mode),
          mode, hold, fineOffsets, dimmers, whites, intensityOnly: isIntensityOnly(f), optics: beamControls(mode),
        };
        for (const key of goboWheels) {
          const index = wheelSelector(mode, key);
          if (index < 0) continue;
          const positions = new Map(goboSlots(f, key).map(option => [option.value, option.byte]));
          if (!positions.size) continue;
          const drive = driveWidth(mode, key);
          const macros = positions.has(mode.catalog + ':macro1');
          const banked = !!drive && isVl(mode.catalog);
          if (banked) row.custom.banked = true;
          (row.custom.wheels ??= new Map()).set(index, { key, positions, drive, macros, banked });
          if (key === 'indexedGobo' && drive) row.custom.rotatingSelector = index;
          for (let j = 1; j <= drive; j++)
            (row.custom.drives ??= new Map()).set(index + j, {key, selector: index, width: drive});
        }
        if (hold) headCount++;
      } catch (error) {
        row.errors.push(error instanceof Error ? error.message : 'Check the channel mapping.');
      }
    } else if (!width) row.errors.push('Unknown channel profile.');
    if (!validInteger(count, MAX_PIXELS)) row.errors.push('Use 1–250,000 pixels.');
    else {
      row.channels = width * (f.personality ? 1 : count);
      channels += row.channels;
      pixels += count;
    }
    if (!f.personality && f.profile === 'head') {
      headCount++;
      if (count !== 1) row.errors.push('An 8-channel head must have one pixel.');
    }
    if (f.profile === 'dimmer' && count !== 1) row.errors.push('A dimmer must have one pixel.');
    if (!validInteger(u, MAX_UNIVERSE)) row.errors.push('Use universe 1–32768.');
    if (!validInteger(c, 512)) row.errors.push('Use channel 1–512.');
    else if (c + width > 513)
      row.errors.push(
        f.personality
          ? 'The full fixture mode must fit in one universe.'
          : 'The first pixel must fit in this universe.',
      );
    if (row.errors.length || pixels > MAX_PIXELS || index >= MAX_FIXTURES) return row;

    row.spans = split(u, c, f.personality ? 1 : count, width);
    const last = row.spans[row.spans.length - 1];
    row.endUniverse = last.universe;
    row.endChannel = last.channel + width * last.count - 1;
    if (row.endUniverse > MAX_UNIVERSE) {
      row.errors.push('Address exceeds universe 32768.');
      row.spans = [];
      return row;
    }
    for (const span of row.spans) {
      occupied.add(span.universe);
      const start = (span.universe - 1) * 512 + span.channel - 1;
      intervals.push({ row, start, end: start + span.count * width });
    }
    return row;
  });
  if (pixels > MAX_PIXELS) errors.push('A patch supports up to 250,000 pixels.');

  // The interval with the furthest end catches nested as well as adjacent overlaps.
  intervals.sort((a, b) => a.start - b.start);
  let previous: (typeof intervals)[number] | undefined;
  for (const part of intervals) {
    if (previous && part.start < previous.end) {
      const location = `Overlap at ${1 + Math.floor(part.start / 512)}.${1 + (part.start % 512)}.`;
      if (!part.row.errors.length) part.row.errors.push(location);
      if (!previous.row.errors.length) previous.row.errors.push(location);
    }
    if (!previous || previous.end < part.end) previous = part;
  }
  const universes = Array.from(occupied).sort((a, b) => a - b);
  const offsets = new Map(universes.map((u, i) => [u, HEADER_SIZE + i * RECORD_SIZE + 2]));
  rows.forEach((row, i) => {
    for (const span of row.spans) span.offset = offsets.get(span.universe)! + span.channel - 1;
    for (const error of row.errors) errors.push(`Fixture ${i + 1} · ${error}`);
  });
  const requiresReview = fixtures.some((f) => f.personality !== undefined);
  const holdMask = requiresReview && !errors.length ? makeHoldMask(rows, universes.length) : undefined;
  const layoutKey = JSON.stringify(
    rows.map(({ fixture: f, custom }) => [
      f.id,
      f.profile,
      f.ledCount,
      f.dmxUniverse,
      f.dmxChannel,
      // On a rolled batten the same motor can address a different axis or direction.
      f.optic === 'batten' ? f.rotation : null,
      custom?.mode,
    ]),
  );
  return {
    valid: !errors.length,
    errors,
    rows,
    universes,
    channels,
    pixels,
    layoutKey,
    headCount,
    requiresReview,
    holdMask,
  };
}

// A selector sharing a range with a running macro must return to Open on loss.
export function holdChannel(custom: CustomMode, slot: number) {
  // On VL fixtures DMX zero in rotation mode commands full speed. Clear
  // the selector and both drive bytes together on a bridge disconnect.
  if (custom.banked && (custom.drives?.has(slot) || custom.wheels?.get(slot)?.banked)) return false;
  return holdRoles.has(custom.mode.channels[slot].role) && !custom.wheels?.get(slot)?.macros;
}

/** OAD2 stores one bit per slot, least significant bit first, for holding
 * mechanical channels on disconnect. No color, dimmer or arbitrary fixed slots. */
function makeHoldMask(rows: PatchRow[], count: number): Uint8Array {
  const mask = new Uint8Array(count * 64);
  for (const { fixture, custom, spans } of rows) {
    if (!custom?.hold && fixture.profile !== 'head') continue;
    const { channel, offset } = spans[0];
    const base = Math.floor((offset - HEADER_SIZE) / RECORD_SIZE) * 512 + channel - 1;
    const n = custom ? custom.mode.channels.length : 4;
    for (let i = 0; i < n; i++) {
      if (!custom || holdChannel(custom, i))
        mask[(base + i) >> 3] |= 1 << ((base + i) & 7);
    }
  }
  return mask;
}

function angle(value: number, range: number): number {
  const unit = Number.isFinite(value) ? Math.max(-1, Math.min(1, value / range)) : 0;
  return Math.round((unit + 1) * 32767.5);
}

const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
const word = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 65535);

function writeUnit(frame: Uint8Array, slot: number, fine: number, value: number) {
  if (!fine) frame[slot] = byte(value);
  else {
    const level = word(value);
    frame[slot] = level >> 8;
    frame[slot + fine] = level & 255;
  }
}

function writeCustom(
  frame: Uint8Array,
  offset: number,
  custom: CustomMode,
  aim: Aim,
  rgb?: Uint8Array,
  framing?: Framing,
  programmed?: Aim,
) {
  const { mode, dimmers, whites, intensityOnly, fineOffsets } = custom;
  const pan = angle(aim.pan, custom.panSpan / 2);
  const tilt = angle(aim.tilt, custom.tiltSpan / 2);
  const start = custom.beam[0], end = custom.beam[1];
  const zoom = ((aim.zoom ?? Math.min(start, end)) - start) / (end - start);
  const focus = aim.focusDistance ?? (mode.catalog ? 0.5 : 0);
  let red = 0,
    green = 0,
    blue = 0;
  if (rgb)
    for (let i = 0; i < rgb.length; i += 3) {
      red = Math.max(red, rgb[i]);
      green = Math.max(green, rgb[i + 1]);
      blue = Math.max(blue, rgb[i + 2]);
    }
  const master = Math.max(red, green, blue);
  const tail = custom.rgbwStart;
  const compact = tail !== undefined && (!rgb || rgb.length === 3 * mode.cells);
  const controls = compact ? tail : mode.channels.length;
  if (compact && rgb && master) {
    const divisor = dimmers[0] ? master : 255;
    let slot = offset + controls;
    for (let i = 0; i < rgb.length; i += 3) {
      const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
      const white = Math.min(r, g, b);
      frame[slot++] = byte((r - white) / divisor);
      frame[slot++] = byte((g - white) / divisor);
      frame[slot++] = byte((b - white) / divisor);
      frame[slot++] = byte(white / divisor);
    }
  }
  for (let i = 0; i < controls; i++) {
    const ch = mode.channels[i];
    const slot = offset + i;
    const fine = fineOffsets[i];
    if (custom.banked) {
      const wheel = custom.wheels?.get(i);
      if (wheel?.banked) {
        const token = programmed?.[wheel.key];
        const motion = typeof token === 'string' ? wheelMotion(token) : undefined;
        const position = typeof token === 'string'
          ? wheel.positions.get(motion ? splitWheel(token) : token) : undefined;
        // Preserve index moves in the dark. A running effect parks at the
        // documented midpoint in the matching static bank instead.
        const active = position && (master || motion?.kind === 'index') ? motion : undefined;
        const drive = vlWord(active);
        frame[slot] = vlSelector(wheel.key, position ?? ch.value ?? 0, active);
        frame[slot + 1] = drive >> 8;
        frame[slot + 2] = drive & 255;
        i += 2;
        continue;
      }
    }
    if (ch.range && isFrameRole(ch.role)) {
      frame[slot] = frameByte(ch.role, ch.range, framing);
      continue;
    }
    // Wheel positions are manufacturer-specific and may share ranges with macros.
    // Never infer their bytes from a generic visual gobo or from an RGB triplet.
    switch (ch.role) {
      case 'off':
      case 'goboMotion':
      case 'goboMotionFine':
      case 'nativeMotor':
      case 'nativeTrim':
        continue;
      case 'pan':
        frame[slot] = pan >> 8;
        continue;
      case 'panFine':
        frame[slot] = pan & 255;
        continue;
      case 'tilt':
        frame[slot] = tilt >> 8;
        continue;
      case 'tiltFine':
        frame[slot] = tilt & 255;
        continue;
      case 'zoom':
        writeUnit(frame, slot, fine, zoom);
        continue;
      case 'focus':
        writeUnit(frame, slot, fine, focus);
        continue;
      case 'iris':
      case 'frost':
        continue;
      case 'shutterOpen':
        // Use a single steady-open value only while emitting. Never fade through effects.
        if (master) frame[slot] = ch.value!;
        continue;
      case 'strobe':
        frame[slot] = encodeStrobeByte(aim.strobe, ch.value ?? 255, ch.range, !!(rgb && master));
        continue;
      case 'strobeDuration':
        if (rgb && master && aim.strobe && aim.strobe.mode !== 'open' && aim.strobe.rate > 0)
          frame[slot] = byte(aim.strobe.duty ?? 0.28);
        continue;
      case 'beamDimmer':
        if (rgb && master) {
          const tube = aim.strobeTube ?? aim.strobe?.tube ?? 0;
          if (tube > 0) frame[slot] = byte(tube);
        }
        continue;
      case 'panSpin':
        if (rgb && master) frame[slot] = encodeSpinByte(aim.panSpin);
        continue;
      case 'tiltSpin':
        if (rgb && master) frame[slot] = encodeSpinByte(aim.tiltSpin);
        continue;
      case 'optic':
      case 'gobo': {
        // Only discrete factory detents. Unknown tokens retain the patched
        // setting. No caller can submit a raw byte or sweep across macros.
        const wheel = custom.wheels?.get(i);
        const token = wheel && programmed?.[wheel.key];
        if (wheel?.drive && typeof token === 'string') {
          const motion = wheelMotion(token);
          const detent = motion && wheel.positions.get(splitWheel(token));
          if (motion && detent) {
            // Index zero on blackout, mute or missing data. Spin bytes are
            // never kept in the bridge's disconnect hold mask.
            const word = rgb && (master || wheel.key === 'indexedGobo') ? wheelWord(motion) : 0;
            frame[slot] = detent;
            frame[slot + 1] = word >> 8;
            if (wheel.drive === 2) frame[slot + 2] = word & 255;
            continue;
          }
        }
        const position = wheel && token !== undefined ? wheel.positions.get(token) : undefined;
        frame[slot] = wheel?.macros && !master && position !== undefined && position >= 128
          ? 0 : position ?? ch.value ?? 0;
        continue;
      }
      case 'wheel':
        frame[slot] = ch.value ?? 0;
        continue;
      case 'fixed':
        frame[slot] = rgb ? (ch.value ?? 0) : 0;
        continue;
    }
    // Each coarse slot writes its own fine byte, even if it appears earlier in the mode.
    if (!rgb || !master || ch.role.endsWith('Fine')) continue;
    const cell = ch.cell ?? 0;
    const src = (cell - 1) * 3;
    const r = cell ? rgb[src] : red;
    const g = cell ? rgb[src + 1] : green;
    const b = cell ? rgb[src + 2] : blue;
    const peak = Math.max(r, g, b);
    // Compensate for master and cell dimmers so brightness is applied exactly once.
    if (ch.role === 'dimmer') {
      // A shared white emitter can itself carry the master intensity.
      const sharedWhite = intensityOnly && whites[0] && !whites[cell];
      writeUnit(frame, slot, fine, peak / (cell && (dimmers[0] || sharedWhite) ? master : 255));
      continue;
    }
    const divisor = cell && dimmers[cell] ? peak : dimmers[0] ? master : 255;
    if (!divisor) continue;
    const white = whites[cell] ? (intensityOnly ? peak : Math.min(r, g, b)) : 0;
    switch (ch.role) {
      case 'red':
        writeUnit(frame, slot, fine, (r - white) / divisor);
        break;
      case 'green':
        writeUnit(frame, slot, fine, (g - white) / divisor);
        break;
      case 'blue':
        writeUnit(frame, slot, fine, (b - white) / divisor);
        break;
      case 'white':
        writeUnit(frame, slot, fine, white / divisor);
        break;
      case 'cyan':
        writeUnit(frame, slot, fine, 1 - r / divisor);
        break;
      case 'magenta':
        writeUnit(frame, slot, fine, 1 - g / divisor);
        break;
      case 'yellow':
        writeUnit(frame, slot, fine, 1 - b / divisor);
        break;
    }
  }
  if (custom.native) writeNative(frame, offset, custom.native, aim.native);
  for (let i = 0; i < custom.optics.length; i++) {
    const map = custom.optics[i];
    const value = aim[map.key];
    // A factory coarse preset plus zero trim has already been written.
    if (map.fine !== undefined) {
      if (value !== undefined) {
        const word = beamByte(map, value);
        frame[offset + map.slot] = word >> 8;
        frame[offset + map.fine] = word & 255;
      }
    } else if (value !== undefined || map.range) {
      frame[offset + map.slot] = beamByte(map, value ?? (map.key === 'iris' ? 1 : 0));
    }
  }
}

/**
 * OAD1, u16 universe count, u16 head count. Each record is u16 one-based universe
 * then 512 slots. The trailing head directory gives zero-based record and slot
 * indices (two u16s) so the bridge can preserve aim during a loss of control.
 * OAD2 leaves the final header field at zero and appends a 64-byte hold
 * mask per universe instead of the head directory. See bridge.read_dmx_frame.
 * All integers are big-endian. Reuse the previous buffer only after fetch copies it.
 */
export function encodeDmx(
  patch: Patch,
  colors: Colors,
  blackout = false,
  aims?: Aims,
  reuse?: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> {
  if (!patch.valid) throw new Error(patch.errors[0]);
  const directory = HEADER_SIZE + patch.universes.length * RECORD_SIZE;
  const size = directory + (patch.holdMask?.length ?? patch.headCount * 4);
  const frame = reuse?.length === size ? reuse.fill(0) : new Uint8Array(size);
  const view = new DataView(frame.buffer, frame.byteOffset, frame.length);
  view.setUint32(0, patch.holdMask ? 0x4f414432 : 0x4f414431);
  view.setUint16(4, patch.universes.length);
  if (patch.holdMask) frame.set(patch.holdMask, directory);
  else view.setUint16(6, patch.headCount);
  patch.universes.forEach((u, i) => view.setUint16(HEADER_SIZE + i * RECORD_SIZE, u));

  let entry = directory;
  for (const { fixture, spans, id, custom } of patch.rows) {
    const rgb = colors.get(id);
    const live = !blackout && fixture.enabled && rgb && rgb.length === fixture.ledCount * 3;
    if (custom) {
      // Pixel ports can account for tens of thousands of channels per tick.
      // Copy only a reviewed, exact mapping. A stale length or mute leaves
      // these slots zero, even if the caller recycles a previously lit frame.
      if (custom.packedRgb) {
        if (live && rgb.length === custom.mode.channels.length) frame.set(rgb, spans[0].offset);
        continue;
      }
      if (fixture.enabled || aims?.has(id)) {
        const aim = aims?.get(id) ?? fixture;
        writeCustom(
          frame,
          spans[0].offset,
          custom,
          aim,
          live ? rgb : undefined,
          aim.framing ?? fixture.framing,
          aim === fixture ? undefined : aim,
        );
      }
      continue;
    }
    if (fixture.profile === 'head') {
      const { channel, offset } = spans[0];
      if (!patch.holdMask) {
        view.setUint16(entry, Math.floor((offset - HEADER_SIZE) / RECORD_SIZE));
        view.setUint16(entry + 2, channel - 1);
        entry += 4;
      }
      // Newly imported, unverified heads start muted with zeroes in every slot.
      // A previously active head retains its last aim in DmxOutput while muted.
      if (!fixture.enabled && !aims?.has(id)) continue;
      const aim = aims?.get(id) ?? fixture;
      view.setUint16(offset, angle(aim.pan, 180));
      view.setUint16(offset + 2, angle(aim.tilt, 90));
      if (live) {
        const dimmer = Math.max(rgb[0], rgb[1], rgb[2]);
        frame[offset + 4] = dimmer;
        if (dimmer) {
          for (let i = 0; i < 3; i++) frame[offset + 5 + i] = Math.round((rgb[i] * 255) / dimmer);
        }
      }
      continue;
    }
    if (!live) continue;
    let src = 0;
    for (const span of spans) {
      let dest = span.offset;
      const end = src + span.count * 3;
      if (fixture.profile === 'rgb') {
        frame.set(rgb.subarray(src, end), dest);
        src = end;
        continue;
      }
      while (src < end) {
        const r = rgb[src++],
          g = rgb[src++],
          b = rgb[src++];
        if (fixture.profile === 'dimmer') {
          frame[dest++] = Math.max(r, g, b);
        } else {
          const white = Math.min(r, g, b);
          frame[dest++] = r - white;
          frame[dest++] = g - white;
          frame[dest++] = b - white;
          frame[dest++] = white;
        }
      }
    }
  }
  return frame;
}
