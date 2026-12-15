import type { Fixture } from './model';
import { checkTouring, touringChart, touringModes } from './touring';

export const goboWheels = ['fixedGobo', 'indexedGobo'] as const;
export type GoboWheel = (typeof goboWheels)[number];
export const wheelNames = { fixedGobo: 'Fixed gobo', indexedGobo: 'Indexed gobo' } as const;
export type GoboSlot = { value: string; label: string; byte: number };

// The document stores a mode and physical slot, never a raw wheel command.
const catalog = new Map<string, GoboSlot[]>();
function positions(mode: string, attr: GoboWheel) {
  const key = mode + '/' + attr;
  if (!catalog.size) {
    for (const template of touringModes()) {
      for (const wheel of goboWheels) {
        const name = wheelNames[wheel];
        const chart = touringChart(template)?.options?.[name];
        if (!chart || !template.channels.some((c) => c.role === 'gobo' && c.name === name)) continue;
        const slots = Object.entries(chart).map(([byte, label], slot) =>
          Object.freeze({ value: template.catalog + ':' + slot, label, byte: Number(byte) }),
        );
        catalog.set(template.catalog + '/' + wheel, slots);
      }
    }
  }
  return catalog.get(key);
}

// Ayrton V117 pp. 1–2 and Lucius DMX Traits p. 2. Only these modes use
// a contiguous selection / coarse / fine triple with this transfer function.
const rotationModes = new Set(['rivale-42','rivale-65','lucius-43','lucius-68']);
export function rotates(mode?: string) {
  return !!mode && rotationModes.has(mode);
}
export type Spin = 'index' | 'forward' | 'reverse';
export type Rotation = { kind: Spin; percent: number };
export const motionLabels = { index: 'Index', forward: 'Forward', reverse: 'Reverse' };
export function splitWheel(value: string) {
  const i = value.indexOf('@');
  return i < 0 ? value : value.slice(0, i);
}
export function wheelMotion(value: string): Rotation | undefined {
  const m = /^[a-z0-9-]+:[1-9]@(index|forward|reverse)(0|[1-9]\d?|100)$/.exec(value);
  if (!m || !rotates(value.split(':',1)[0]) || (m[1] !== 'index' && !+m[2])) return;
  return { kind: m[1] as Spin, percent: +m[2] };
}
export function wheelWord({ kind, percent }: Rotation) {
  // Use the full stationary index range and avoid the no-rotation gap.
  if (kind === 'index') return Math.round(32767 * percent / 100);
  const speed = Math.round((62 * 256 - 1) * (percent - 1) / 99);
  return kind === 'forward' ? 190 * 256 - 1 - speed : 194 * 256 + speed;
}
const words = new Map<number,string>();
for (const kind of Object.keys(motionLabels) as Spin[]) {
  for (let percent = kind === 'index' ? 0 : 1; percent <= 100; percent++) {
    words.set(wheelWord({ kind, percent }), '@' + kind + percent);
  }
}
export function wheelSuffix(word: number) {
  return !word ? '' : words.get(word);
}

/** Resolve a serialized token when no patch is present (e.g. a cue bundle). */
export function catalogGobo(attr: GoboWheel, token: unknown) {
  if (typeof token !== 'string') return;
  const motion = attr === 'indexedGobo' && wheelMotion(token);
  const base = motion ? splitWheel(token) : token;
  const entry = positions(base.split(':', 1)[0], attr)?.find((s) => s.value === base);
  if (entry && motion)
    return { ...entry, value: token, label: entry.label + ' · ' + motionLabels[motion.kind] + ' ' + motion.percent + '%' };
  return entry;
}

export function goboSlots(f: Fixture, attr: GoboWheel): GoboSlot[] {
  const mode = f.personality;
  if (!mode?.catalog || f.profile !== 'head' || f.kind !== 'moving_head' || f.ledCount !== 1) return [];
  const slots = positions(mode.catalog, attr);
  if (!slots) return [];
  if (!mode.channels.some(c => c.role === 'gobo' && c.name === wheelNames[attr])) return [];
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
  const p=from.personality, q=to.personality;
  if (!p?.catalog || !q?.catalog || p.manufacturer!==q.manufacturer || p.name!==q.name) return;
  const choices=goboSlots(to,wheel);
  if (!choices.length) return;
  if (token===null) return null;
  if (!catalogGobo(wheel,token)) return;
  const base = splitWheel(token);
  const prior = goboSlots(from,wheel).find(x => x.value === base);
  const mapped = choices.find(x => x.label === prior?.label && x.byte === prior?.byte);
  if (mapped) return mapped.value + token.slice(base.length);
}

// Rehearsal approximations only. These are existing shader masks at fixed
// orientations, not artwork files or physical rotation/index commands.
// A chart name must match explicitly so adding a detent never shifts the art.
type Mask = { readonly gobo: NonNullable<Fixture['gobo']>; readonly rotation: number };
const mask = (gobo: Mask['gobo'], degrees = 0): Mask => ({ gobo, rotation: degrees * Math.PI / 180 });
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
  ['3 · Nested triangle', mask('prism', 30)],
  ['4 · Infinite stairs', mask('bars', 42)],
  ['5 · Bread stix', mask('bars', 8)],
  ['6 · Circle of squares', mask('petals', 12)],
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
]);

type Wheel = { slots: ReadonlyMap<string, Mask>; patched?: Mask };
type Wheels = Partial<Record<GoboWheel, Wheel>>;

/** Resolve chart validity, names and patched defaults once when fitting the rig. */
export function previewWheels(f: Fixture): Wheels {
  const result: Wheels = {};
  for (const key of goboWheels) {
    const channel = f.personality?.channels.find(c => c.role === 'gobo' && c.name === wheelNames[key]);
    if (!channel) continue;
    const slots = new Map<string, Mask>();
    let patched: Mask | undefined;
    for (const entry of goboSlots(f, key)) {
      const art = masks.get(entry.label);
      if (!art) continue;
      slots.set(entry.value, art);
      if (entry.byte === channel.value) patched = art;
    }
    if (slots.size) result[key] = { slots, patched };
  }
  return result;
}

function visible(wheel: Wheel | undefined, token: string | undefined) {
  if (!wheel) return;
  const art = (token && wheel.slots.get(token)) || wheel.patched;
  return art?.gobo === 'open' ? undefined : art;
}

/** The shader accepts one mask. Prefer a deployed indexed wheel, then the
 * fixed wheel. An explicit Open overrides that wheel's patched default. */
export function stationaryMask(wheels: Wheels, aim: Partial<Record<GoboWheel, string>>, seconds = 0) {
  const token = aim.indexedGobo;
  const motion = token && wheelMotion(token);
  if (token && motion) {
    const art = wheels.indexedGobo?.slots.get(splitWheel(token));
    if (art && art.gobo !== 'open') {
      // Illustrative orientation and speed only. Neither chart supplies an RPM curve.
      const turns = motion.percent / 100 * (motion.kind === 'index' ? 1 : seconds * (motion.kind === 'forward' ? 1 : -1));
      return { ...art, rotation: art.rotation + turns * Math.PI * 2 };
    }
  }
  return visible(wheels.indexedGobo, token) ?? visible(wheels.fixedGobo, aim.fixedGobo);
}
