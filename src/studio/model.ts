import { validateProjectWall, type ProjectWall } from './projectWall';
import { validateScoreOrigin, type ScoreOrigin } from './scoreOrigin';
import { validatePassages, type ReferencePassage } from './referencePassages';
import { canLimitZoom, validateRates } from './fixtureRates';
import { validateProgram, type Program } from './programFields';
import { expandDeclarations } from './fixtureStorage';
import { validFraming, type Framing } from './framing';
import { bladeIssue, type BladeFit } from './bladeCalibration';
import { photometryIssue, type Photometry } from './photometry';
import { validateLibrary, trimLibrary, validPoint, type LibraryEntry, type LibraryLinks } from './library';
import type { Point } from './heads';
import { validateFocusPath, type FocusPath } from './focusPath';
import { validateChoreography, type Choreography } from './choreography';
import { validateTransition, type Transition } from './transition';
import { validateMarks, type Mark } from './marks';
import { validateCallNumbers } from './callNumbers';
import { validateDesk, type Desk, type Recipe } from './recipeDesk';
import { protectRecipeClocks, remapDesk } from './deskRig';
import { validateTracking, rowAttributes, type TrackingRow } from './tracking';
import { validateAssertion, type Assertion } from './playbackRules';
import { validateProjection, validateCueProjection, type ProjectionDesign, type CueProjection } from './projection';
import { validateRecords, type AudienceRecords } from './audienceRecords';
import { trimFixtureTiming } from './fixtureTimingRefs';
import { validateExecutors, scaleTake, remapTake, type Executor, type TakeEvent } from './executors';
import { validateBalance, type CueBalance } from './balance';
import { validateArc, type ArcLook } from './arcLook';
import { isPixelBank, physicalBank, validatePixelTracks, type PixelLook, type PixelFeed } from './pixelLook';
import { roles } from './stageGroups';
import { validateLiveReading, type LiveReading } from './arcLive';
import { validateLyrics, scaleLyrics, type LyricLine } from './lyrics';
import { type EffectClip, validateEffects, scaleEffects } from './fx';
import { type SetPiece, validateSet } from './scenic';
import { validateCueKinetic, type KineticPose } from './kineticRig';
import { validateWallSurfaces, validateWallMix, type WallSurface, type WallSurfaceMix } from './wallSurfaces';
import { housePaths } from './aerial';
import { validateClock, scaleClock, type ClockSettings } from './syncClock';
import { scaledPickup } from './songTiming';
import type { StageFixture, StageGroupRole, StageFixtureKind, ConcertPhaserId } from '../types';
import { CONCERT_PHASERS } from '../engine/concertRig';

import { type Personality, validatePersonality, personalityProfile } from './personalities';
import { type StrobeSpec, validateStrobe } from './strobe';

export const patterns = {
  open: 'Open beam',
  iris: 'Iris',
  prism: 'Prism',
  bars: 'Linear bars',
  petals: 'Petals',
  dots: 'Dots',
};
export const moves = {
  auto: 'Follow effect',
  hold: 'Hold focus',
  fan: 'Fan',
  circle: 'Circle',
  figure8: 'Figure eight',
  ballyhoo: 'Ballyhoo',
  sweep: 'Sweep',
  wave: 'Wave',
  cross: 'Cross',
  pendulum: 'Pendulum',
  diamond: 'Diamond',
  corkscrew: 'Spiral in',
  ...housePaths,
};
export interface Fixture extends StageFixture {
  /** Keep shared layer optics constrained to this head after a reviewed substitution. */
  matchedPreview?: boolean;
  /** Rehearsal only. A fitted lens overrides the nominal beam angle. */
  accessory?: {name:string; transmission:number; angle?:number};
  /** Per-mode optical estimates. Never part of an output calibration. */
  prismFit?: { catalog: string; circular: number; linear: number; travel: number; rpm: number };
  /** Native blade projection for rehearsal. No motor values live here. */
  bladeFit?: BladeFit;
  /** Open-white reference readings for the meter and stage. Preview only. */
  photometry?: Photometry;
  /** Incoming procedural track after a rig transfer. Absent follows the physical bank. */
  pixelFeed?: PixelFeed;
  /** Standard MVR fields. Studio identity and patch order are independent of plot labels. */
  mvr?: {
    sourceId: string;
    fixtureId?: string;
    fixtureIdNumeric?: number;
    focusPoint?: MvrFocusPoint;
    /** Public support frames explicitly accepted with a CAD mounting change. */
    rigging?: RigFrame[];
    unitNumber?: number;
    /** World-space U, V and W before any subsequent Studio roll edit. */
    basis?: number[];
  };
  personality?: Personality;
  optic?: 'batten' | 'hybrid' | 'tungsten';
  zoom?: number;
  iris?: number;
  frost?: number;
  framing?: Framing;
  strobe?: StrobeSpec;
  focusDistance?: number;
  gobo?: keyof typeof patterns;
  depth: number;
  watts: number;
  circuit: string;
  cable: number;
  focus: string;
  profile: 'rgb' | 'rgbw' | 'dimmer' | 'head';
  /** Measured rehearsal data. Missing axes are unmeasured. Never used to drive motors. */
  panRate?: number;
  tiltRate?: number;
  settleSeconds?: number;
  /** Operator limit on preview and outgoing zoom travel in °/s. Absent means unknown. */
  zoomRate?: number;
  pan: number;
  tilt: number;
}
export interface Venue {
  /** MVR deck datum in millimetres when a below-zero rig was fitted on import. */
  mvrFloorMm?: number;
  backdrop?: 'stage' | 'rock' | 'black';
  /** Outdoor sky progression (Red Rocks golden hour → sunset → blue-hour dusk → night). */
  sky?: 'night' | 'dusk' | 'sunset' | 'golden';
  /** Continuous twilight fill override (0 = pitch night, 1 = golden hour). */
  twilight?: number;
  width: number;
  height: number;
  depth: number;
}
export { groups, roles } from './stageGroups';
export const kinds: Record<StageFixtureKind, string> = {
  strip: 'LED strip',
  moving_head: 'Moving head',
  spot: 'Spot',
  ring: 'Ring',
  matrix: 'Matrix',
  arch: 'Arch',
  gable: 'Roof peak',
  window: 'Window frame',
  tree: 'Tree',
  pathway: 'Path',
};
export const profiles = { rgb: 'RGB', rgbw: 'RGBW', dimmer: 'Dimmer', head: 'Head · 8 ch' };
export const effects = {
  wash: 'Gradient wash',
  pulse: 'Pulse',
  sweep: 'Sweep',
  pixels: 'Pixel chase',
  solid: 'Solid color',
  spark: 'Shimmer',
  concert: 'Concert engine',
  sound: 'Spectrum',
  radial: 'Ripples',
  rainbow: 'Rainbow ribbon',
  aurora: 'Aurora veils',
  tunnel: 'Light tunnel',
  fan: 'Beam fan',
  cascade: 'Comet cascade',
  mirror: 'Mirror chase',
  vortex: 'Spiral vortex',
  constellation: 'Constellation',
  impact: 'Impact wave',
  marquee: 'Marquee chase',
  curtain: 'Tilt curtain',
  blocks: 'Color blocks',
  blinders: 'Warm crowd swell',
  tracer: 'Twin tracers',
  strobe: 'Sync strobe',
  thunder: 'Thunder burst',
  flyout: 'Fly-out wave',
  tiltChase: 'Tilt ripple',
  tungsten: 'Tungsten blinder',
  matrixScan: 'Matrix scan',
};
export const signals = {
  bass: 'Bass',
  mid: 'Mids',
  treble: 'Treble',
  kickOnset: 'Kick',
  snareOnset: 'Snare',
  hihatOnset: 'Hi-hat',
  overall: 'Volume',
  buildTension: 'Build',
  dropImpact: 'Drop',
  off: 'Off',
};
export const blends = { normal: 'Normal', add: 'Add', screen: 'Screen', multiply: 'Multiply' };
export type Colors = [string, string, string];
export interface Layer {
  program?: Program;
  /** Preserve this layer's own or linked color under Song arc palettes. */
  keepColor?: boolean;
  /** A live look, including after recording, occupies no Song arc palette position. */
  liveOverlay?: boolean;
  choreography?: Choreography;
  links?: LibraryLinks;
  point?: Point;
  /** Explicit stage positions in seconds from the cue GO. */
  focusPath?: FocusPath;
  /** Take layers yield to the underlying look when no explicit movement is selected. */
  inheritMotion?: boolean;
  movement?: keyof typeof moves;
  travel?: number;
  phase?: number;
  zoom?: number;
  focusDistance?: number;
  iris?: number;
  frost?: number;
  framing?: Framing;
  gobo?: keyof typeof patterns;
  strobe?: StrobeSpec;
  panSpin?: number;
  tiltSpin?: number;
  id: string;
  name: string;
  enabled: boolean;
  target: StageGroupRole | 'all';
  mask?: string[];
  effect: keyof typeof effects;
  colors: Colors;
  level: number;
  speed: number;
  spread: number;
  signal: keyof typeof signals;
  amount: number;
  blend: keyof typeof blends;
  phaser: ConcertPhaserId;
}
/** Optional incoming Live stack trigger. Omission is a manual GO. */
export type CueTrigger =
  | { kind: 'time' | 'follow' | 'beats'; value: number }
  | { kind: 'hit'; value: number; signal: 'kick' | 'snare' | 'hat' | 'bass' };

export function validateTrigger(t: unknown): asserts t is CueTrigger {
  if (!t || typeof t !== 'object' || Array.isArray(t) || Object.getPrototypeOf(t) !== Object.prototype)
    throw Error('Choose a valid cue trigger.');
  const { kind, value, signal } = t as Record<string, unknown>;
  const keys = Object.keys(t);
  if (
    !keys.includes('value') ||
    !keys.includes('kind') ||
    keys.length !== (kind === 'hit' ? 3 : 2) ||
    (kind === 'hit' && !keys.includes('signal'))
  )
    throw Error('Unexpected cue trigger fields.');
  if (kind === 'time' && numberIn(value, 0.05, 7200)) return;
  if (kind === 'follow' && numberIn(value, 0, 7200)) return;
  if (kind === 'beats' && numberIn(value, 0.125, 1024)) return;
  if (
    kind === 'hit' &&
    numberIn(value, 1, 100) &&
    (signal === 'kick' || signal === 'snare' || signal === 'hat' || signal === 'bass')
  )
    return;
  throw Error('Use 0.05–7200 s from GO, 0–7200 s after fade, 0.125–1024 beats or a 1–100% hit threshold.');
}
export function triggerLabel(t?: CueTrigger) {
  if (!t) return 'GO';
  if (t.kind === 'follow') return t.value ? 'Follow + ' + t.value + ' s' : 'Follow';
  if (t.kind === 'time') return 'Time ' + t.value + ' s';
  if (t.kind === 'hit')
    return { kick: 'Kick', snare: 'Snare', hat: 'Hi-hat', bass: 'Bass' }[t.signal] + ' ' + t.value + '%';
  return t.value + (t.value === 1 ? ' beat' : ' beats');
}

/** Human VJ calls only. Retain source identity for matching after a deck reorder. */
export interface VideoCall {
  compositionId: string;
  deckId: string;
  columnId: string;
  deck: string;
  column: number;
  label: string;
}
export function validateVideoCall(v: VideoCall) {
  if (!v || typeof v !== 'object' || Array.isArray(v) ||
    Object.keys(v).some(k=>!['compositionId','deckId','columnId','deck','column','label'].includes(k)) ||
    ![v.compositionId,v.deckId,v.columnId].every(id=>typeof id==='string' && /^\d{1,24}$/.test(id)) ||
    !integer(v.column,1,4096) || !stringIn(v.deck) || !stringIn(v.label))
    throw Error('Check the video deck, column and cue label.');
}
export interface Cue {
  scoreOrigin?: ScoreOrigin;
  callNumber?: number;
  recipes?: Recipe[];
  program?: Program;
  /** Reclaim carried values when this independent playback step runs. */
  assert?: Assertion;
  videoCall?: VideoCall;
  /** Sparse main-stack instructions, keyed by fixture ID. Absence inherits. */
  tracking?: Record<string,TrackingRow>;
  /** Song-specific match across repeated phrases. Remains stable when notes change. */
  phraseFamily?: number;
  trigger?: CueTrigger;
  transition?: Transition;
  /** Prepare these fixtures during darkness before this main-stack cue. */
  marks?: Record<string, Mark>;
  balance?: CueBalance;
  arc?: ArcLook;
  /** First pixel track, preserving the single-surface show format. */
  pixels?: PixelLook;
  /** Additional surfaces, one per kind or kind and stage group. */
  pixelTracks?: PixelLook[];
  /** Measured summary from a kept Director performance, in the original cue interval. */
  live?: LiveReading;
  /** Optional kinetic hoist/truss target poses keyed by SetPiece ID (rehearsal only). */
  kinetic?: Record<string, KineticPose>;
  /** Optional per-cue outdoor sky twilight override (0 = pitch night, 1 = golden hour). */
  twilight?: number;
  /** Optional per-cue LED wall role brightness/reveal mix (0 = powered-down cabinet / invisible scrim, 1 = full). */
  wallMix?: WallSurfaceMix;
  /** Optional per-cue 3D laser projection formation/motif override. */
  projection?: CueProjection;
  id: string;
  name: string;
  time: number;
  fade: number;
  notes: string;
  layers: Layer[];
  focus: Record<string, { pan: number; tilt: number }>;
}
export interface Show {
  desk?: Desk;
  projection?: ProjectionDesign;
  audienceRecords?: AudienceRecords;
  equipmentPreview?: boolean;
  outputAimPreview?: boolean;
  lyrics?: LyricLine[];
  referencePassages?: ReferencePassage[];
  wallScore?: ProjectWall;
  timecode?: ClockSettings;
  library?: LibraryEntry[];
  executors?: Executor[];
  take?: TakeEvent[];
  effects?: EffectClip[];
  set?: SetPiece[];
  /** Multi-surface, curved, shaped, and transparent blow-through LED walls (V8T / HOLO / IMAG). */
  wallSurfaces?: WallSurface[];
  format: 'open-ambilight/6';
  name: string;
  venue: Venue;
  fixtures: Fixture[];
  scenic: boolean;
  cues: Cue[];
  levels: Record<StageGroupRole, number>;
  master: number;
  bpm: number;
  /** Seconds to the beat grid origin. This does not trim the audio. */
  beatOffset?: number;
  /** Optional digest of the encoded file, for verifying the saved beat grid. */
  beatSha256?: string;
  duration: number;
}
export const uid = () =>
  crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
export const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v));
export const numberIn = (x: unknown, min: number, max: number) =>
  typeof x === 'number' && x >= min && x <= max;
const integer = (x: number, min: number, max: number) => Number.isInteger(x) && numberIn(x, min, max);
function stringIn(v: unknown, length = 256, optional = false) {
  return typeof v === 'string' && v.length <= length && (optional || v.trim()) && !/[\x00-\x1f]/.test(v);
}
function optics(x: Fixture | Layer) {
  return (
    (x.framing === undefined || validFraming(x.framing)) &&
    (x.focusDistance === undefined || numberIn(x.focusDistance, 0, 1)) &&
    (x.iris === undefined || numberIn(x.iris, 0, 1)) &&
    (x.frost === undefined || numberIn(x.frost, 0, 1)) &&
    (x.zoom === undefined || numberIn(x.zoom, 0.5, 60)) &&
    (x.gobo === undefined || (typeof x.gobo === 'string' && Object.hasOwn(patterns, x.gobo)))
  );
}
// Normalize axes before taking the determinant so unit scale is irrelevant.
// Apply this test to both imported matrices and persisted project metadata.
export function validMvrBasis(basis: number[]): boolean {
  if (!Array.isArray(basis) || basis.length !== 9 || !basis.every(Number.isFinite)) return false;
  const axes = [0, 3, 6].map((start) => {
    const axis = basis.slice(start, start + 3);
    const length = Math.hypot(...axis);
    return axis.map((n) => n / length);
  });
  const [[a, b, c], [d, e, f], [g, h, i]] = axes;
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return Number.isFinite(determinant) && Math.abs(determinant) >= 1e-10;
}
export interface MvrFocusPoint {
  uuid: string;
  name: string;
  /** World-space MVR matrix. Translation in millimetres. */
  world: number[];
}

export function validFocusId(id: string) {
  return (
    typeof id === 'string' &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) &&
    /[1-9a-f]/i.test(id) &&
    /[0-9a-e]/i.test(id)
  );
}
function validFocusPoint(p: MvrFocusPoint) {
  return (
    p &&
    typeof p === 'object' &&
    Object.keys(p).every((k) => ['uuid', 'name', 'world'].includes(k)) &&
    validFocusId(p.uuid) &&
    stringIn(p.name, 256, true) &&
    !/[\ud800-\udfff\ufffe\uffff]/u.test(p.name) &&
    Array.isArray(p.world) &&
    p.world.length === 12 &&
    validMvrBasis(p.world.slice(0, 9)) &&
    p.world.slice(9).every((v) => numberIn(v, -1e12, 1e12))
  );
}
export type RigFrame = MvrFocusPoint & { kind: 'GroupObject' | 'Truss' | 'SceneObject' };

export function validRigging(path: RigFrame[]) {
  if (!Array.isArray(path) || !path.length || path.length > 32) return false;
  const ids = new Set<string>();
  let owners = 0;
  for (const frame of path) {
    if (!frame || typeof frame !== 'object') return false;
    const { kind, ...pose } = frame;
    if (!validFocusPoint(pose) || ids.has(pose.uuid) || pose.uuid !== pose.uuid.toLowerCase()) return false;
    ids.add(pose.uuid);
    if (kind === 'Truss' || kind === 'SceneObject') owners++;
    else if (kind !== 'GroupObject') return false;
  }
  return owners === 1;
}

function validMvrFields(m: NonNullable<Fixture['mvr']>) {
  return (
    m &&
    typeof m === 'object' &&
    !Array.isArray(m) &&
    Object.keys(m).every((key) =>
      ['sourceId', 'fixtureId', 'fixtureIdNumeric', 'unitNumber', 'basis', 'focusPoint', 'rigging'].includes(key),
    ) &&
    stringIn(m.sourceId, 128) &&
    (m.fixtureId === undefined ||
      (stringIn(m.fixtureId, 256, true) && !/[\ud800-\udfff\ufffe\uffff]/u.test(m.fixtureId))) &&
    (m.fixtureIdNumeric === undefined || Number.isSafeInteger(m.fixtureIdNumeric)) &&
    (m.unitNumber === undefined || Number.isSafeInteger(m.unitNumber)) &&
    (m.focusPoint === undefined || validFocusPoint(m.focusPoint)) &&
    (m.rigging === undefined || validRigging(m.rigging)) &&
    (m.basis === undefined || validMvrBasis(m.basis))
  );
}
export function validateRig(fixtures: Fixture[], venue?: Venue) {
  if (venue?.mvrFloorMm !== undefined && !numberIn(venue.mvrFloorMm, -1_000_000, 0))
    throw Error('Invalid MVR deck height.');
  if (venue?.backdrop !== undefined && !['stage', 'rock', 'black'].includes(venue.backdrop))
    throw Error('Choose a known stage background.');
  if (venue?.sky !== undefined && !['night', 'dusk', 'sunset', 'golden'].includes(venue.sky))
    throw Error('Choose a valid sky condition (night, dusk, sunset or golden).');
  if (venue?.twilight !== undefined && !numberIn(venue.twilight, 0, 1))
    throw Error('Set sky twilight between 0 and 1.');
  if (venue && ![venue.width, venue.height, venue.depth].every((n) => numberIn(n, 1, 1000)))
    throw Error('Venue dimensions must be 1–1,000 m.');
  if (!Array.isArray(fixtures) || fixtures.length > 8192) throw Error('Use up to 8,192 fixtures per show.');
  let pixels = 0;
  const ids = new Set<string>();
  fixtures.forEach((f, i) => {
    if (
      !f ||
      (f.matchedPreview !== undefined && typeof f.matchedPreview !== 'boolean') ||
      !optics(f) ||
      // Wheel moves are cue and playback instructions, never fixture defaults.
      ['fixedGobo','indexedGobo','secondGobo','prism1','prism2'].some(key => Object.hasOwn(f,key)) ||
      (f.prismFit !== undefined && (!f.prismFit ||
        !stringIn(f.prismFit.catalog,96) || !numberIn(f.prismFit.circular,0.1,30) ||
        !numberIn(f.prismFit.linear,0.1,30) || !numberIn(f.prismFit.travel,1,720) ||
        !numberIn(f.prismFit.rpm,1,600))) ||
      (f.accessory !== undefined && (!f.accessory || !stringIn(f.accessory.name,96) ||
        !numberIn(f.accessory.transmission,0,1) ||
        (f.accessory.angle !== undefined && !numberIn(f.accessory.angle,1,120)))) ||
      (f.optic !== undefined && (f.kind !== 'strip' || !['batten', 'hybrid', 'tungsten'].includes(f.optic))) ||
      !stringIn(f.id, 128) ||
      ids.has(f.id) ||
      !stringIn(f.name) ||
      !stringIn(f.focus, 256, true) ||
      !stringIn(f.circuit, 256, true) ||
      typeof f.kind !== 'string' ||
      !Object.hasOwn(kinds, f.kind) ||
      !roles.includes(f.group) ||
      typeof f.profile !== 'string' ||
      !Object.hasOwn(profiles, f.profile) ||
      typeof f.enabled !== 'boolean' ||
      !['primary', 'wled', 'ddp', 'artnet', 'sacn', 'govee', 'lifx', 'ha'].includes(f.outputTarget) ||
      ![f.x, f.y, f.depth].every((n) => numberIn(n, 0, 1)) ||
      ![f.width, f.height].every((n) => numberIn(n, 0.001, 1)) ||
      ![f.rotation, f.pan].every((n) => numberIn(n, -180, 180)) ||
      !numberIn(f.tilt, -90, 90) ||
      ![f.watts, f.cable].every((n) => numberIn(n, 0, 100000)) ||
      !integer(f.dmxUniverse, 1, 32768) ||
      !integer(f.dmxChannel, 1, 512) ||
      !integer(f.ledCount, 1, ['head', 'dimmer'].includes(f.profile) ? 1 : 250000)
    )
      throw Error(`Check the name, dimensions, profile and address of fixture ${i + 1}.`);
    if (f.strobe !== undefined) validateStrobe(f.strobe);
    if (f.bladeFit !== undefined) {
      const error = bladeIssue(f.bladeFit);
      if (error) throw Error('Fixture ' + (i + 1) + ' · ' + error);
    }
    if (f.photometry !== undefined) {
      const error = photometryIssue(f.photometry);
      if (error) throw Error('Fixture ' + (i + 1) + ' · ' + error);
    }
    validateRates(f, f.name);
    if (f.pixelFeed !== undefined && (!physicalBank(f) || (f.pixelFeed !== 'layers' && !isPixelBank(f.pixelFeed))))
      throw Error('Check the incoming pixel feed on fixture ' + (i+1) + '.');
    if (f.mvr !== undefined && !validMvrFields(f.mvr))
      throw Error('Check the MVR fixture identifiers or basis for ' + f.name + '.');
    if (f.personality !== undefined) {
      validatePersonality(f.personality);
      if (f.ledCount !== f.personality.cells || f.profile !== personalityProfile(f.personality))
        throw Error('Check the patched mode for ' + f.name + '.');
    }
    if (f.zoomRate !== undefined && !canLimitZoom(f))
      throw Error(f.name + ' · A zoom limit requires a mapped zoom channel with known angular endpoints.');
    ids.add(f.id);
    pixels += f.ledCount;
  });
  if (pixels > 250000) throw Error('Use up to 250,000 pixels per show.');
}
export function validateShow(s: Show): Show {
  if (s?.projection !== undefined) validateProjection(s.projection);
  if (s?.audienceRecords !== undefined) validateRecords(s.audienceRecords);
  if (s?.equipmentPreview !== undefined && typeof s.equipmentPreview !== 'boolean') throw Error('Check preview settings.');
  if (s?.outputAimPreview !== undefined && typeof s.outputAimPreview !== 'boolean') throw Error('Check DMX aim preview.');
  if (
    s?.format !== 'open-ambilight/6' ||
    !s.venue ||
    !stringIn(s.name) ||
    typeof s.scenic !== 'boolean' ||
    !roles.every((r) => numberIn(s.levels?.[r], 0, 1)) ||
    !numberIn(s.master, 0, 1) ||
    !numberIn(s.bpm, 40, 240) ||
    (s.beatOffset !== undefined && !numberIn(s.beatOffset, 0, 1.5)) ||
    (s.beatSha256 !== undefined &&
      (s.beatOffset === undefined ||
        typeof s.beatSha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(s.beatSha256))) ||
    !numberIn(s.duration, 1, 86400) ||
    !Array.isArray(s.cues) ||
    !s.cues.length ||
    s.cues.length > 2048
  )
    throw Error('Choose a valid Open Ambilight Studio show.');
  if (s.wallScore !== undefined) validateProjectWall(s.wallScore);
  if (s.timecode !== undefined) validateClock(s.timecode, s.duration);
  expandDeclarations(s);
  validateRig(s.fixtures, s.venue);
  if (s.lyrics !== undefined) validateLyrics(s.lyrics, s.duration);
  if (s.effects !== undefined) validateEffects(s.effects, s.duration);
  if (s.set !== undefined) validateSet(s.set, s.venue);
  if (s.wallSurfaces !== undefined) validateWallSurfaces(s.wallSurfaces, s.venue);
  validateCueStack(s);
  if (s.referencePassages !== undefined) validatePassages(s.referencePassages);
  if (s.executors !== undefined || s.take !== undefined) validateExecutors(s);
  validateLibrary(s);
  validateDesk(s);
  return s;
}

export function validateCueStack(s: { fixtures: { id: string }[]; cues: Cue[]; duration: number; set?: SetPiece[] }, playback = false) {
  const fixtureIds = new Set(s.fixtures.map((f) => f.id));
  const pieceIds = new Set((s.set ?? []).map((p) => p.id));
  validateCallNumbers(s.cues);
  // Cue bundles carry fixture references only. Resolve capabilities against
  // the real patch after the bundle's references have been mapped.
  const patch = new Map(s.fixtures
    .filter((f): f is Fixture => 'profile' in f && 'ledCount' in f && 'kind' in f)
    .map((f) => [f.id, f]));
  const unique = (xs: { id: string }[]) =>
    xs.every((x) => stringIn(x.id, 128)) && new Set(xs.map((x) => x.id)).size === xs.length;
  if (!unique(s.cues)) throw Error('Duplicate or invalid cue ID.');
  s.cues.forEach((c, i) => {
    validateProgram(c.program, true);
    if (c.scoreOrigin !== undefined) validateScoreOrigin(c.scoreOrigin);
    if (c.videoCall !== undefined) validateVideoCall(c.videoCall);
    if (c.trigger !== undefined) validateTrigger(c.trigger);
    if (c.transition !== undefined) validateTransition(c.transition, fixtureIds);
    if (c.marks !== undefined) validateMarks(c.marks, fixtureIds);
    if (c.tracking !== undefined)
      validateTracking(c.tracking, fixtureIds, patch, playback, (s.cues[i + 1]?.time ?? s.duration) - c.time);
    if (c.assert !== undefined) {
      if (!playback) throw Error('Stored Assert requires an independent tracked playback.');
      validateAssertion(c, fixtureIds, patch);
    }
    if (c.balance !== undefined) validateBalance(c.balance);
    if (c.arc !== undefined) validateArc(c.arc);
    validatePixelTracks(c);
    if (c.live !== undefined) validateLiveReading(c.live);
    if (c.kinetic !== undefined) validateCueKinetic(c.kinetic, pieceIds);
    if (c.twilight !== undefined && !numberIn(c.twilight, 0, 1))
      throw Error('Set cue sky twilight from 0 to 1 on cue ' + (i + 1) + '.');
    if (c.wallMix !== undefined) validateWallMix(c.wallMix);
    if (c.projection !== undefined) validateCueProjection(c.projection);
    if (
      c.phraseFamily !== undefined &&
      (!Number.isSafeInteger(c.phraseFamily) || c.phraseFamily < 0 || c.phraseFamily > 65535)
    )
      throw Error('Invalid phrase family on cue ' + (i + 1) + '.');
    if (
      !stringIn(c.name) ||
      !numberIn(c.time, 0, s.duration) ||
      (i === 0 ? c.time !== 0 : c.time >= s.duration || c.time <= s.cues[i - 1].time) ||
      !numberIn(c.fade, 0, 120) ||
      typeof c.notes !== 'string' ||
      c.notes.length > 4000 ||
      !c.focus ||
      typeof c.focus !== 'object' ||
      Array.isArray(c.focus) ||
      !Object.values(c.focus).every((a) => a && numberIn(a.pan, -180, 180) && numberIn(a.tilt, -90, 90)) ||
      !Array.isArray(c.layers) ||
      !c.layers.length ||
      c.layers.length > 24 ||
      !unique(c.layers)
    )
      throw Error(`Check cue ${i + 1}. Cues need unique start times and 1–24 layers.`);
    for (const l of c.layers) {
      validateProgram(l.program, false);
      if (l.choreography !== undefined) validateChoreography(l.choreography);
      if (l.focusPath !== undefined) validateFocusPath(l.focusPath);
      if (l.strobe !== undefined) validateStrobe(l.strobe);
      if (
        !optics(l) ||
        (l.panSpin !== undefined && !numberIn(l.panSpin, -1, 1)) ||
        (l.tiltSpin !== undefined && !numberIn(l.tiltSpin, -1, 1)) ||
        (l.inheritMotion !== undefined && typeof l.inheritMotion !== 'boolean') ||
        (l.keepColor !== undefined && typeof l.keepColor !== 'boolean') ||
        (l.liveOverlay !== undefined && typeof l.liveOverlay !== 'boolean') ||
        (l.point !== undefined && !validPoint(l.point)) ||
        (l.phase !== undefined && !numberIn(l.phase, 0, 1)) ||
        (l.travel !== undefined && !numberIn(l.travel, 0, 1)) ||
        (l.movement !== undefined && (typeof l.movement !== 'string' || !Object.hasOwn(moves, l.movement))) ||
        !stringIn(l.name) ||
        typeof l.enabled !== 'boolean' ||
        !(l.target === 'all' || roles.includes(l.target)) ||
        (l.mask !== undefined &&
          (!Array.isArray(l.mask) ||
            l.mask.length > s.fixtures.length ||
            !l.mask.every((id) => fixtureIds.has(id)) ||
            new Set(l.mask).size !== l.mask.length)) ||
        ![l.effect, l.signal, l.blend].every((v) => typeof v === 'string') ||
        !Object.hasOwn(effects, l.effect) ||
        !Object.hasOwn(signals, l.signal) ||
        !Object.hasOwn(blends, l.blend) ||
        !CONCERT_PHASERS.some((p) => p.id === l.phaser) ||
        !Array.isArray(l.colors) ||
        l.colors.length !== 3 ||
        !l.colors.every((v) => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v)) ||
        ![l.amount, l.level, l.spread].every((v) => numberIn(v, 0, 1)) ||
        !numberIn(l.speed, 0, 4)
      )
        throw Error(`Check the layers in cue ${i + 1}.`);
    }
  });
}

// Replacing a patch should keep recorded focus for fixtures that retained their IDs.
export function mergeRig(s: Show, list: Fixture[], venue = s.venue): Show {
  validateRig(list, venue);
  const ids = new Set(list.map((f) => f.id));
  const patch = new Map(list.map((f) => [f.id, f]));
  const scenic = s.scenic && s.fixtures.some((f) => ids.has(f.id));
  const trim = (c: Cue): Cue => {
    const next = {
      ...c,
      layers: c.layers.map((l) => (l.mask ? { ...l, mask: l.mask.filter((id) => ids.has(id)) } : l)),
      focus: Object.fromEntries(Object.entries(c.focus).filter(([id]) => ids.has(id))),
    };
    const trimmed = trimFixtureTiming(next, ids);
    protectRecipeClocks(c, trimmed);
    // Keep surviving identities without silently reinterpreting their moves
    // on a smaller pixel bank or a different motor/optical personality.
    if (trimmed.tracking) validateTracking(trimmed.tracking, ids, patch);
    if (trimmed.assert) validateAssertion(trimmed, ids, patch);
    return trimmed;
  };
  const cues = s.cues.map(trim);
  const updates = s.executors
    ? { executors: s.executors.map((x) => ({ ...x, steps: x.steps.map(trim) })) }
    : {};
  const result = {
    ...s,
    fixtures: list,
    venue,
    scenic,
    cues,
    ...(s.desk ? { desk: remapDesk(s, list) } : {}),
    ...(s.library ? { library: trimLibrary(s.library, ids) } : {}),
    ...(s.take ? { take: remapTake(s.take, (id) => ids.has(id) ? [id] : []) } : {}),
    ...updates,
  };
  // Blank patches are allowed only when all references can detach. An
  // identical ID can also hide a replacement with fewer Assert attributes.
  if (!list.length) return validateShow(result);
  if (result.take?.length) validateExecutors(result);
  return result;
}
export function fixtureNumbers(mask: string[], fixtures: Fixture[]) {
  const ids = new Set(mask),
    ranges: string[] = [];
  for (let i = 0; i < fixtures.length; i++) {
    if (!ids.has(fixtures[i].id)) continue;
    const first = i + 1;
    while (i + 1 < fixtures.length && ids.has(fixtures[i + 1].id)) i++;
    ranges.push(first === i + 1 ? String(first) : first + '-' + (i + 1));
  }
  return ranges.join(', ');
}
export function resolveMask(text: string, fixtures: Fixture[]) {
  const ids = new Set<string>();
  for (const token of text.split(',')) {
    const range = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(token);
    if (!range) throw Error('Enter fixture numbers or ranges, such as 1, 4-8.');
    const a = +range[1],
      b = +(range[2] ?? range[1]);
    if (a < 1 || a > b || b > fixtures.length)
      throw Error('Choose an ascending range from 1 to ' + fixtures.length + '.');
    for (let i = a; i <= b; i++) ids.add(fixtures[i - 1].id);
  }
  return [...ids];
}
/** Retime the active trajectory only. Transferred snapshots are historical
 * records, and shared instructions may still belong to an undo checkpoint. */
export function scaleCueMotions(cue: Cue, scale: number): Cue {
  if (!cue.tracking || scale === 1) return cue;
  let copy: Cue | undefined;
  for (const [id, row] of Object.entries(cue.tracking)) {
    for (const attr of rowAttributes(row)) {
      const move = row[attr];
      if (!move?.keys) continue;
      copy ??= { ...cue, tracking: { ...cue.tracking } };
      if (copy.tracking![id] === row) copy.tracking![id] = { ...row };
      const keys = move.keys.map(k => ({ ...k, time: k.time * scale }));
      Object.assign(copy.tracking![id], { [attr]: { ...move, keys } });
    }
  }
  return copy ?? cue;
}

export function fitToTrack(show: Show, duration: number) {
  if (!numberIn(duration, 1, 86400)) return;
  const scale = duration / show.duration;
  if (show.beatOffset !== undefined) show.beatOffset = scaledPickup(show.beatOffset, scale, show.bpm);
  if (show.timecode) show.timecode = scaleClock(show.timecode, scale, duration);
  if (show.lyrics) show.lyrics = scaleLyrics(show.lyrics, scale);
  if (show.effects) show.effects = scaleEffects(show.effects, scale);
  if (show.take) show.take = scaleTake(show.take, scale, duration);
  for (const [i, c] of show.cues.entries()) {
    const next = scaleCueMotions(c, scale);
    next.time = Math.min(duration - 1e-8, c.time * scale);
    show.cues[i] = next;
  }
  show.duration = duration;
}

export function cueAt(cues: Cue[], t: number) {
  return Math.max(
    0,
    cues.findLastIndex((c) => c.time <= t),
  );
}
export function summarize(fixtures: Fixture[]) {
  const circuits = new Map<string, { watts: number; cable: number; count: number }>();
  let watts = 0,
    cable = 0;
  for (const f of fixtures) {
    const k = f.circuit || 'Unassigned';
    const row = circuits.get(k) ?? { watts: 0, cable: 0, count: 0 };
    row.watts += f.watts;
    row.cable += f.cable;
    row.count++;
    circuits.set(k, row);
    watts += f.watts;
    cable += f.cable;
  }
  return { watts, cable, circuits };
}
