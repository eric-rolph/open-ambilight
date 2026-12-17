// Shared with the Studio show reader and headless player. Keep this data
// independent of demo tracks, audio analysis, the renderer and Studio's model.
import { laserPatterns } from '../studio/fx';
import { flashNames, type Flash } from '../studio/flashScore';

// IDs are persisted in native scores and LOOK reels. Append new entries.
export const firstPattern = 6;
export const looks = [
  'Eclipse', 'Arcade', 'Gold dust', 'Gravity', 'Skyline', 'Aurora',
  'Silk', 'Battens', 'Slipstream', 'Rotor', 'Blades', 'Prism',
  'Umbra', 'Vault', 'Duplex', 'Crown',
];
export type Scene = {
  reverse?: boolean;
  generated?: boolean;
  slot?: number;
  inPoint?: number;
  pinned?: boolean;
  transition?: 'cut' | 'dip' | 'hit';
  laser?: 'score' | 'off' | (typeof laserPatterns)[number];
  name: string;
  time: number;
  look: number;
  ink: string;
  flare: string;
  speed: number;
  detail: number;
  amount: number;
  gain: number;
  flash: number;
  power: number;
};

export type Score = {
  format: 'open-ambilight/walls-1';
  scenes: Scene[];
  mask: number;
  mix: number;
  mesh: boolean;
  blend?: number;
  fit?: number;
  events?: Flash[];
};

export const limit = 512;
const scoreFields = ['format', 'mask', 'mix', 'mesh', 'blend', 'fit', 'scenes', 'events'];
const sceneFields = [
  'time', 'name', 'look', 'ink', 'flare', 'speed', 'detail', 'amount', 'gain', 'flash', 'power',
  'pinned', 'generated', 'reverse', 'slot', 'inPoint', 'transition', 'laser',
] satisfies (keyof Scene)[];
const eventFields = ['time', 'kind', 'strength'] satisfies (keyof Flash)[];
const valid = (n: number, max = 100) => Number.isInteger(n) && n >= 0 && n <= max;
const color = (s: string) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
const laserChoices = ['score', 'off', ...laserPatterns];

// Standalone wall files can carry foreign fields. Keep the original import
// behavior of reading known fields only. An embedded score is already native
// and must reject unknown keys instead of carrying them into other files.
export function validateWallData(x: Omit<Score, 'format'>, duration: number, strict = true) {
  const record = (value: object, fields: string[]) =>
    !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
    (!strict || Object.keys(value).every(k => fields.includes(k)));
  if (
    !Number.isFinite(duration) || duration <= 0 ||
    !record(x, scoreFields) ||
    !Array.isArray(x.scenes) || !x.scenes.length || x.scenes.length > limit ||
    x.scenes[0]?.time !== 0 ||
    !valid(x.mask, 2) || !valid(x.mix) || typeof x.mesh !== 'boolean' ||
    (x.blend !== undefined && !valid(x.blend, 3)) ||
    (x.fit !== undefined && !valid(x.fit, 2))
  )
    throw Error('Choose a valid wall score saved for this music.');
  for (const [i, s] of x.scenes.entries()) {
    if (
      !record(s, sceneFields) ||
      !Number.isFinite(s.time) || s.time >= duration ||
      (i > 0 && s.time - x.scenes[i - 1].time < 0.09999) ||
      !valid(s.look, looks.length - 1) ||
      !valid(s.speed, 200) || !valid(s.detail) || !valid(s.amount) || !valid(s.gain) ||
      !valid(s.flash, flashNames.length - 1) || !valid(s.power) ||
      !color(s.ink) || !color(s.flare) ||
      typeof s.name !== 'string' || !s.name.trim() || s.name.length > 80 || /[\x00-\x1f]/.test(s.name) ||
      (s.slot !== undefined && !valid(s.slot, 6)) ||
      (s.inPoint !== undefined && (!Number.isFinite(s.inPoint) || s.inPoint < 0 || s.inPoint > 86400)) ||
      (s.reverse !== undefined && typeof s.reverse !== 'boolean') ||
      (s.generated !== undefined && typeof s.generated !== 'boolean') ||
      (s.pinned !== undefined && typeof s.pinned !== 'boolean') ||
      (s.transition !== undefined && !['cut', 'dip', 'hit'].includes(s.transition)) ||
      (s.laser !== undefined && !laserChoices.includes(s.laser))
    )
      throw Error('Check wall cut ' + (i + 1) + ' and its time, look and source.');
  }
  const { events } = x;
  if (events === undefined) return;
  if (!Array.isArray(events) || events.length > 1 + duration / 1.29)
    throw Error('Invalid wall flash list.');
  for (const [i, e] of events.entries()) {
    if (
      !record(e, eventFields) ||
      !Number.isFinite(e.time) || e.time < 0 || e.time >= duration ||
      (i > 0 && e.time - events[i - 1].time < 1.29999) ||
      !valid(e.kind, flashNames.length - 1) || e.kind < 2 ||
      !Number.isFinite(e.strength) || e.strength <= 0 || e.strength > 1
    )
      throw Error('Check wall flash ' + (i + 1) + ' and its timing.');
  }
}

export function readWallList(x: Omit<Score, 'format'>, duration: number): Score {
  validateWallData(x, duration, false);
  const { mask, mix, mesh, blend, fit } = x;
  return {
    format: 'open-ambilight/walls-1',
    mask, mix, mesh, blend, fit,
    scenes: x.scenes.map(s => Object.fromEntries(sceneFields.map(k => [k, s[k]])) as Scene),
    events: x.events?.map(({ time, kind, strength }) => ({ time, kind, strength })),
  };
}
