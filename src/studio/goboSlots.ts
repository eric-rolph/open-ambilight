import type { Fixture } from './model';
import { checkTouring, touringChart, touringModes } from './touring';
import { isVl, vlInserts, vlNames, vlSelector } from './vlOptics';

export const goboWheels = ['fixedGobo', 'indexedGobo', 'secondGobo', 'prism1', 'prism2'] as const;
export type GoboWheel = (typeof goboWheels)[number];
export const wheelNames = {
  fixedGobo: 'Fixed gobo',
  indexedGobo: 'Indexed gobo',
  secondGobo: 'Gobo 2',
  prism1: 'Circular prism',
  prism2: 'Linear prism',
} as const;
export const isWheel = (key: string | undefined): key is GoboWheel => goboWheels.some((w) => w === key);
export const isPrism = (key: string) => key === 'prism1' || key === 'prism2';
type Mode = NonNullable<Fixture['personality']>;
function channelName(mode: Mode, key: GoboWheel) {
  if (key === 'fixedGobo' || key === 'indexedGobo') return wheelNames[key];
  if (isVl(mode.catalog) && mode.channels[28]?.role === 'nativeMotor')
    return key === 'secondGobo' ? 'Indexed VLFX' : vlNames[key];
  if (mode.catalog === 'lucius-43' || mode.catalog === 'lucius-68')
    return key === 'secondGobo' ? 'Rotating gobo 2' : key === 'prism1' ? 'Prism' : 'Linear prism';
  if (isPrism(key) && (mode.catalog === 'rivale-42' || mode.catalog === 'rivale-65'))
    return key === 'prism1' ? 'Prism 1' : 'Prism 2';
}
export function wheelSelector(mode: Mode, key: GoboWheel) {
  const name = channelName(mode, key);
  const role = isVl(mode.catalog) ? (isPrism(key) ? 'off' : 'gobo')
    : key === 'fixedGobo' || key === 'indexedGobo' ? 'gobo' : 'optic';
  return name ? mode.channels.findIndex((ch) => ch.role === role && ch.name === name) : -1;
}
// Only for a validated selector on a checked factory personality.
export function driveWidth(mode: Mode, key: GoboWheel): 0 | 1 | 2 {
  if (key === 'fixedGobo' || !rotates(mode.catalog) ||
      (isVl(mode.catalog) && mode.channels[28]?.role !== 'nativeMotor')) return 0;
  if (isPrism(key) && (mode.catalog === 'lucius-43' || mode.catalog === 'rivale-42')) return 1;
  return 2;
}
/** Stored profiles keep their original roles for backward compatibility.
 * Only validated chart drives replace the old inactive role in desk views. */
export function driveLabels(p?: Mode) {
  const labels = new Map<number, string>();
  if (!p?.catalog || !rotates(p.catalog)) return labels;
  try {
    checkTouring(p);
  } catch {
    return labels;
  }
  for (const key of goboWheels) {
    const index = wheelSelector(p, key),
      width = driveWidth(p, key);
    if (index < 0 || !width) continue;
    const label = isVl(p.catalog) ? vlNames[key] : wheelNames[key];
    labels.set(
      index,
      label +
        ' slots' +
        (key === 'prism1' && p.catalog.startsWith('lucius-') ? ' + macros 1–16' : ''),
    );
    labels.set(index + 1, label + ' index / spin · ' + width * 8 + '-bit');
    if (width === 2) labels.set(index + 2, label + ' fine');
  }
  return labels;
}
export type GoboSlot = { value: string; label: string; byte: number };

// The document stores a mode and physical slot, never a raw wheel command.
const catalog = new Map<string, GoboSlot[]>();
function positions(mode: string, attr: GoboWheel) {
  const key = mode + '/' + attr;
  if (!catalog.size) {
    for (const template of touringModes()) {
      for (const wheel of goboWheels) {
        const name = channelName(template, wheel);
        if (!name) continue;
        const chart = isVl(template.catalog) && isPrism(wheel)
          ? vlInserts[name] : touringChart(template)?.options?.[name];
        if (!chart || wheelSelector(template, wheel) < 0) continue;
        const slots = Object.entries(chart).map(([byte, label], slot) =>
          Object.freeze({ value: template.catalog + ':' + slot, label, byte: Number(byte) }),
        );
        // Lucius DMX Traits, p.3. A named macro is cue-only, never a patch
        // default, positional slot number or a target for a separate spin.
        if (wheel === 'prism1' && name === 'Prism') {
          for (let n = 1; n <= 16; n++)
            slots.push(
              Object.freeze({
                value: template.catalog + ':macro' + n,
                label: 'Macro ' + n,
                byte: 132 + (n - 1) * 8,
              }),
            );
        }
        catalog.set(template.catalog + '/' + wheel, slots);
      }
    }
  }
  return catalog.get(key);
}

// Ayrton V117 pp. 1–3 and Lucius DMX Traits pp. 2–4. The same coarse
// transfer function applies to the documented gobo and prism drives.
const rotationModes = new Set(['rivale-42', 'rivale-65', 'lucius-43', 'lucius-68']);
export function rotates(mode?: string) {
  return isVl(mode) || (!!mode && rotationModes.has(mode));
}
export type Spin = 'index' | 'forward' | 'reverse';
export type Rotation = { kind: Spin; percent: number; stepped?: true };
export const motionLabels = { index: 'Index', forward: 'Forward', reverse: 'Reverse' };
export function splitWheel(value: string) {
  const i = value.indexOf('@');
  return i < 0 ? value : value.slice(0, i);
}
export function wheelMotion(value: string): Rotation | undefined {
  const m = /^([a-z0-9-]+):[1-9]@(step)?(index|forward|reverse)(0|[1-9]\d?|100)$/.exec(value);
  if (!m || !rotates(m[1]) || (m[3] !== 'index' && !+m[4])) return;
  if (m[2] && (!isVl(m[1]) || m[3] === 'index')) return;
  return { kind: m[3] as Spin, percent: +m[4], ...(m[2] ? { stepped: true as const } : {}) };
}
// A repeatable visual approximation. The manufacturer specifies neither
// a speed curve nor the number of steps per turn for the stepped effect.
export function previewTurns(m: Rotation, seconds: number, rpm = 60) {
  const turns = (m.percent / 100) * seconds * rpm / 60 * (m.kind === 'forward' ? 1 : -1);
  return m.stepped ? Math.trunc(turns * 12) / 12 : turns;
}
export function wheelWord({ kind, percent }: Rotation) {
  // Use the full stationary index range and avoid the no-rotation gap.
  if (kind === 'index') return Math.round((32767 * percent) / 100);
  const speed = Math.round(((62 * 256 - 1) * (percent - 1)) / 99);
  return kind === 'forward' ? 190 * 256 - 1 - speed : 194 * 256 + speed;
}
const words = new Map<number, string>();
for (const kind of Object.keys(motionLabels) as Spin[]) {
  for (let percent = kind === 'index' ? 0 : 1; percent <= 100; percent++) {
    words.set(wheelWord({ kind, percent }), '@' + kind + percent);
  }
}
const coarseWords = new Map<number, string>();
for (const [word, suffix] of words) coarseWords.set(word >> 8, suffix);
export function wheelSuffix(word: number, width = 2) {
  if (width === 1) return !word ? '' : coarseWords.get(word);
  return !word ? '' : words.get(word);
}

/** Resolve a serialized token when no patch is present (e.g. a cue bundle). */
export function catalogGobo(attr: GoboWheel, token: unknown) {
  if (typeof token !== 'string') return;
  const motion = attr !== 'fixedGobo' && wheelMotion(token);
  const base = motion ? splitWheel(token) : token;
  const entry = positions(base.split(':', 1)[0], attr)?.find((s) => s.value === base);
  if (entry && motion)
    return {
      ...entry,
      value: token,
      byte: isVl(base.split(':', 1)[0]) ? vlSelector(attr, entry.byte, motion) : entry.byte,
      label: entry.label + ' · ' + (motion.stepped ? 'Step ' : '') + motionLabels[motion.kind] + ' ' + motion.percent + '%',
    };
  return entry;
}

export function goboSlots(f: Fixture, attr: GoboWheel): GoboSlot[] {
  const mode = f.personality;
  if (!mode?.catalog || f.profile !== 'head' || f.kind !== 'moving_head' || f.ledCount !== 1) return [];
  const slots = positions(mode.catalog, attr);
  if (!slots) return [];
  if (wheelSelector(mode, attr) < 0) return [];
  try {
    checkTouring(mode);
  } catch {
    return [];
  }
  return slots.slice();
}

/** Only translate between footprints of the same product. Similar artwork
 * or a coincident byte on another wheel is not a verified substitute. */
export function matchingDetent(from: Fixture, to: Fixture, wheel: GoboWheel, token: string | null) {
  const p = from.personality,
    q = to.personality;
  if (!p?.catalog || !q?.catalog || p.manufacturer !== q.manufacturer || p.name !== q.name) return;
  const choices = goboSlots(to, wheel);
  if (!choices.length) return;
  if (token === null) return null;
  if (!catalogGobo(wheel, token)) return;
  if (wheelMotion(token) && (!driveWidth(p, wheel) || !driveWidth(q, wheel))) return;
  const base = splitWheel(token);
  const prior = goboSlots(from, wheel).find((x) => x.value === base);
  const mapped = choices.find((x) => x.label === prior?.label && x.byte === prior?.byte);
  if (mapped) return mapped.value + token.slice(base.length);
}

// Original rehearsal approximations with a starting orientation for each
// insert. These shapes do not contain measured data or manufacturer artwork.
// A chart name must match explicitly so adding a detent never shifts the art.
type Mask = { readonly gobo: NonNullable<Fixture['gobo']> | 'triangles' | 'squares'; readonly rotation: number };
const mask = (gobo: Mask['gobo'], degrees = 0): Mask => ({ gobo, rotation: (degrees * Math.PI) / 180 });
const masks = new Map<string, Mask>([
  ['Open', mask('open')],
  // Ayrton Rivale fixed wheel.
  ['1 · Tunnel', mask('iris')],
  ['2 · Smoke rings', mask('prism')],
  ['3 · Fireworks', mask('petals')],
  ['4 · Abstract square', mask('dots', 45)],
  ['5 · Iron filings', mask('bars', 32)],
  ['6 · Lost in the brain', mask('prism', 22)],
  ['7 · Deep forest', mask('petals', 19)],
  ['8 · Tree bark', mask('bars', 4)],
  ['9 · Mirror ball', mask('dots')],
  ['1 · Dot line', mask('bars', 15)],
  ['2 · Star field', mask('dots', 17)],
  ['3 · Nested triangle', mask('triangles', 90)],
  ['4 · Infinite stairs', mask('bars', 42)],
  ['5 · Bread stix', mask('bars', 8)],
  ['6 · Circle of squares', mask('squares')],
  ['7 · Nested rings', mask('iris')],
  // Elation Lucius only numbers the slots. These distinct stand-ins show
  // cue changes without claiming a visual match to the installed glass.
  ['Gobo 1', mask('iris')],
  ['Gobo 2', mask('bars')],
  ['Gobo 3', mask('dots')],
  ['Gobo 4', mask('petals')],
  ['Gobo 5', mask('prism')],
  ['Gobo 6', mask('bars', 45)],
  ['Gobo 7', mask('dots', 35)],
  // Vari-Lite VL3600 fixed wheel.
  ['1 · Leafy breakup', mask('petals', 16)],
  ['2 · Medium circle', mask('iris')],
  ['3 · Square pile', mask('dots', 45)],
  ['4 · Confusion', mask('prism', 21)],
  ['5 · Dust', mask('dots', 8)],
  ['6 · Neurons', mask('prism', 53)],
  ['7 · Radial breakup', mask('petals')],
  ['8 · Staples', mask('bars', 59)],
  ['9 · Blobs', mask('prism')],
  ['10 · Pipes breakup', mask('bars')],
  // Vari-Lite VL3600 indexed wheel.
  ['1 · Night sky', mask('dots', 17)],
  ['2 · New twirler', mask('petals', 21)],
  ['3 · Bricked out', mask('bars', 37)],
  ['4 · Horizontal slits', mask('bars', 90)],
  ['5 · Super alpha rays', mask('petals')],
  ['6 · Reverse honeycomb', mask('dots', 30)],
  ['7 · On the rocks', mask('prism', 26)],
  // VLFX animation inserts. These stand-ins do not reproduce the glass.
  ['1 · Amoeboid chamber', mask('petals', 28)],
  ['2 · Dichrofusion', mask('prism', 17)],
  ['3 · Concurrent', mask('bars', 11)],
]);

const imageWheels = ['indexedGobo', 'secondGobo', 'fixedGobo'] as const;
type ImageWheel = (typeof imageWheels)[number];
/** Display-only image. The value includes its mode and any active rotation. */
export type GoboMask = Mask & { readonly wheel: ImageWheel; readonly value: string };
type Wheel = { slots: ReadonlyMap<string, GoboMask>; patched?: GoboMask; motor: boolean };
type Wheels = Partial<Record<ImageWheel, Wheel>>;

/** Resolve chart validity, names and patched defaults once when fitting the rig. */
export function previewWheels(f: Fixture): Wheels {
  const result: Wheels = {};
  const mode = f.personality;
  if (!mode) return result;
  for (const key of imageWheels) {
    const channel = mode.channels[wheelSelector(mode, key)];
    if (!channel) continue;
    const slots = new Map<string, GoboMask>();
    let patched: GoboMask | undefined;
    for (const entry of goboSlots(f, key)) {
      const art = masks.get(entry.label);
      if (!art) continue;
      const mask: GoboMask = { ...art, wheel: key, value: entry.value };
      slots.set(entry.value, mask);
      if (entry.byte === channel.value) patched = mask;
    }
    if (slots.size) result[key] = { slots, patched, motor: !!driveWidth(mode, key) };
  }
  return result;
}

function resolveMask(wheel: Wheel, token: string | undefined, seconds: number) {
  const motion = wheel.motor && token && wheelMotion(token);
  if (motion) {
    const art = wheel.slots.get(splitWheel(token));
    if (art && art.gobo !== 'open') {
      // Illustrative orientation and speed only. Neither chart supplies an RPM curve.
      const turns = motion.kind === 'index'
        ? motion.percent / 100 - (isVl(token.split(':', 1)[0]) ? 0.5 : 0)
        : previewTurns(motion, seconds);
      return { ...art, value: token, rotation: art.rotation + turns * Math.PI * 2 };
    }
  }
  const art = (token && wheel.slots.get(token)) || wheel.patched;
  return art?.gobo === 'open' ? undefined : art;
}

const clear: readonly GoboMask[] = [];
/** Each optic has its own angle at this absolute show time. Open cancels
 * only its own patch default. Keep the historical primary image first. */
export function projectedMasks(wheels: Wheels, aim: Partial<Record<GoboWheel, string>>, seconds = 0): readonly GoboMask[] {
  let result: GoboMask[] | undefined;
  for (const key of imageWheels) {
    const wheel = wheels[key];
    if (!wheel) continue;
    const art = resolveMask(wheel, aim[key], seconds);
    if (art) (result ??= []).push(art);
  }
  return result ?? clear;
}
