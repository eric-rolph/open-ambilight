import type { Fixture } from './model';
import { checkMeasuredMode } from './fixtureRates';
import { validMotorRange } from './gdtfTravel';
import { directMixWheel } from './gdtfAdditive';
import { type FixtureFidelity, validateFidelity } from './fixtureFidelity';
import { frameRoles, isFrameRole, validFrameRange, checkFrameLayout } from './gdtfFrame';
import { checkTouring, touringChart } from './touring';
export { importGdtf, importOfl } from './fixtureImport';

/** One explicit entry per occupied DMX byte, in wire order. Off means transmit zero. */
export const channelRoles = [
  'off',
  'dimmer',
  'dimmerFine',
  'red',
  'redFine',
  'green',
  'greenFine',
  'blue',
  'blueFine',
  'white',
  'whiteFine',
  'cyan',
  'cyanFine',
  'magenta',
  'magentaFine',
  'yellow',
  'yellowFine',
  'pan',
  'panFine',
  'tilt',
  'tiltFine',
  'zoom',
  'zoomFine',
  'focus',
  'focusFine',
  'iris',
  'frost',
  'shutterOpen',
  'strobe',
  'strobeDuration',
  'beamDimmer',
  'panSpin',
  'tiltSpin',
  ...frameRoles,
  'gobo',
  'goboMotion',
  'goboMotionFine',
  'nativeMotor',
  'nativeTrim',
  'wheel',
  'optic',
  'fixed',
] as const;
export type ChannelRole = (typeof channelRoles)[number];

export interface Channel {
  name: string;
  role: ChannelRole;
  /** Cells are one-based. No cell means a master channel. */
  cell?: number;
  /** Literal DMX byte for a reviewed fixed value or stationary optic. */
  value?: number;
  /** DMX endpoints followed by physical endpoints (normalized travel or signed degrees). */
  range?: [number, number, number, number];
}

export interface Personality {
  /** Optional manufacturer metadata for review, separate from the editable slot map. */
  fidelity?: FixtureFidelity;
  /** Factory mode ID. Its footprint and allowed optical choices are checked at load and patch time. */
  catalog?: string;
  manufacturer: string;
  name: string;
  mode: string;
  cells: number;
  /** Full travel, in degrees, centred at 50% DMX. */
  panRange: number;
  tiltRange: number;
  channels: Channel[];
}

export const cellRoles = new Set<ChannelRole>([
  'dimmer',
  'dimmerFine',
  'red',
  'redFine',
  'green',
  'greenFine',
  'blue',
  'blueFine',
  'white',
  'whiteFine',
]);
export const holdRoles = new Set<ChannelRole>([
  'pan',
  'panFine',
  'tilt',
  'tiltFine',
  'zoom',
  'zoomFine',
  'focus',
  'focusFine',
  'iris',
  'frost',
  ...frameRoles,
  'optic',
  'nativeMotor',
  'nativeTrim',
  'wheel',
  'gobo',
]);
const rawRoles = new Set<ChannelRole>(['fixed', 'gobo', 'wheel', 'optic']);
const validLabel = (name: string) =>
  typeof name === 'string' && !!name.trim() && name.length <= 128 && !/[\x00-\x1f]/.test(name);
const integer = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

/** Validate after edits and again on show, patch and CSV load. Imported drafts can require edits. */
export function validatePersonality(p: Personality): void {
  if (!p || ![p.manufacturer, p.name, p.mode].every(validLabel))
    throw Error('Use a manufacturer, fixture and mode name of 1–128 characters each.');
  if (!integer(p.cells, 1, 512) || !Array.isArray(p.channels) || !integer(p.channels.length, 1, 512))
    throw Error('Use 1–512 cells and 1–512 channels in one universe.');
  if (Object.hasOwn(p, 'fidelityRef')) throw Error('Missing shared GDTF declaration for this fixture profile.');
  if (p.fidelity !== undefined) {
    if (p.catalog) throw Error('Factory modes cannot carry alternate GDTF declarations.');
    validateFidelity(p.fidelity, p.channels.length);
  }
  if (![p.panRange, p.tiltRange].every((n) => Number.isFinite(n) && n >= 1 && n <= 2160))
    throw Error('Enter full pan and tilt travel between 1° and 2,160°.');
  const roles = new Set<ChannelRole>();
  const cells = new Set<number>();
  const assigned = new Set<string>();
  for (let i = 0; i < p.channels.length; i++) {
    const ch = p.channels[i];
    if (!ch || !validLabel(ch.name) || !channelRoles.includes(ch.role))
      throw Error(`Check the channel name and role at slot ${i + 1}.`);
    if (ch.cell !== undefined && (!cellRoles.has(ch.role) || !integer(ch.cell, 1, p.cells)))
      throw Error(`Check the cell number at slot ${i + 1}.`);
    if (isFrameRole(ch.role)) {
      if (!validFrameRange(ch.role, ch.range)) throw Error(`Check framing travel at slot ${i + 1}.`);
    } else if (ch.role === 'iris' || ch.role === 'frost') {
      const v = ch.range;
      if (
        !Array.isArray(v) ||
        v.length !== 4 ||
        !integer(v[0], 0, 254) ||
        !integer(v[1], v[0] + 1, 255) ||
        ![v[2], v[3]].every((x) => Number.isFinite(x) && x >= 0 && x <= 1) ||
        v[2] === v[3]
      )
        throw Error(`Check the continuous ${ch.role} range at slot ${i + 1}.`);
    } else if (ch.role === 'strobe') {
      if (ch.range !== undefined) {
        const v = ch.range;
        if (
          !Array.isArray(v) ||
          v.length !== 4 ||
          !integer(v[0], 0, 254) ||
          !integer(v[1], v[0] + 1, 255) ||
          ![v[2], v[3]].every((x) => Number.isFinite(x) && x >= 0 && x <= 50) ||
          v[2] >= v[3]
        )
          throw Error(`Check the strobe frequency range at slot ${i + 1}.`);
      }
    } else if (ch.range !== undefined && ['pan', 'tilt', 'zoom'].includes(ch.role)) {
      const fine = p.channels.some((c) => c?.role === ch.role + 'Fine');
      if (p.catalog || !validMotorRange(ch, ch.role === 'pan' ? p.panRange : p.tiltRange, fine))
        throw Error(`Check the continuous ${ch.role} travel at slot ${i + 1}.`);
    } else if (ch.range !== undefined) throw Error(`Unexpected optical range at slot ${i + 1}.`);
    if (ch.role === 'shutterOpen') {
      if (ch.value === undefined || !integer(ch.value, 1, 255))
        throw Error(`Choose a verified steady-open value from 1–255 at slot ${i + 1}.`);
    } else if (ch.role === 'strobe') {
      if (ch.value !== undefined && !integer(ch.value, 0, 255))
        throw Error(`Choose a verified steady-open value from 0–255 at slot ${i + 1}.`);
    } else if (ch.value !== undefined && (!rawRoles.has(ch.role) || !integer(ch.value, 0, 255)))
      throw Error(`Use a fixed, wheel or gobo value from 0–255 at slot ${i + 1}.`);
    if (ch.role === 'fixed' && ch.value === undefined)
      throw Error(`Enter the reviewed fixed value at slot ${i + 1}.`);
    if (ch.role === 'optic' && !p.catalog) throw Error('Held optics require a factory profile.');
    if ((ch.role === 'goboMotion' || ch.role === 'goboMotionFine') && !p.catalog)
      throw Error('Indexed motion requires a verified factory profile.');
    const key = ch.role + '/' + (ch.cell ?? 0);
    const native = ch.role === 'nativeMotor' || ch.role === 'nativeTrim';
    if (native && !p.catalog) throw Error('Native blade motors require a verified factory profile.');
    if (!native && !rawRoles.has(ch.role) && ch.role !== 'off' && assigned.has(key))
      throw Error(`Duplicate ${ch.role} at slot ${i + 1}. Check the cell assignment.`);
    assigned.add(key);
    roles.add(ch.role);
    if (ch.cell) cells.add(ch.cell);
  }
  if (frameRoles.some((r) => roles.has(r))) {
    if (!frameRoles.every((r) => roles.has(r)))
      throw Error('Framing needs four blade positions, four angles and frame rotation.');
    checkFrameLayout(p);
  }
  if (p.cells > 1 && cells.size !== p.cells) throw Error('Map at least one light channel for every cell.');
  for (const { role, cell } of p.channels) {
    if (!role.endsWith('Fine')) continue;
    const coarse = role.slice(0, -4);
    if (!assigned.has(coarse + '/' + (cell ?? 0)))
      throw Error(`Map the coarse ${coarse} channel for ${cell ? 'cell ' + cell : 'the master'}.`);
  }
  if (![...cellRoles].some((r) => roles.has(r)))
    throw Error('Map intensity or a light color before applying this mode.');
  if (roles.has('cyan') || roles.has('magenta') || roles.has('yellow')) {
    if (!assigned.has('dimmer/0')) throw Error('Subtractive CMY needs a master dimmer for blackout.');
  }
  checkTouring(p);
  directMixWheel(p);
}

export function personalityProfile(p: Personality): Fixture['profile'] {
  if (p.cells === 1 && p.channels.some((c) => c.role === 'pan' || c.role === 'tilt')) return 'head';
  if (p.channels.some((c) => c.role === 'white')) return 'rgbw';
  if (
    p.cells === 1 &&
    p.channels.every((c) => !['red', 'green', 'blue', 'cyan', 'magenta', 'yellow'].includes(c.role))
  )
    return 'dimmer';
  return 'rgb';
}

/** Preserve plot identity, cue references, addressing and group. Newly assigned devices start muted. */
export function applyPersonality(f: Fixture, p: Personality, enabled = false): Fixture {
  validatePersonality(p);
  const profile = personalityProfile(p);
  const moving = p.channels.some((c) => c.role === 'pan' || c.role === 'tilt');
  const stripOptic = touringChart(p)?.stripOptic;
  const kind = stripOptic
    ? 'strip'
    : moving
      ? 'moving_head'
      : p.cells > 1
        ? f.kind === 'matrix'
          ? 'matrix'
          : 'strip'
        : 'spot';
  const applied: Fixture = {
    ...f,
    kind,
    enabled,
    profile,
    ledCount: p.cells,
    personality: structuredClone(p),
  };
  if (stripOptic) applied.optic = stripOptic;
  else if (kind !== 'strip') delete applied.optic;
  if (kind !== 'matrix' && kind !== 'strip') delete applied.pixelFeed;
  checkMeasuredMode(f, applied);
  return applied;
}
