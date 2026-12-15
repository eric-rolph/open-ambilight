import type { Fixture } from './model';
import { checkTouring, touringChart, touringModes } from './touring';

export const goboWheels = ['fixedGobo', 'indexedGobo'] as const;
export type GoboWheel = (typeof goboWheels)[number];
export const wheelNames = { fixedGobo: 'Fixed gobo', indexedGobo: 'Indexed gobo' } as const;
export type GoboSlot = { value: string; label: string; byte: number };

// Only stationary, enumerated positions from the reviewed chart. The document
// stores a mode and physical slot number, never an arbitrary channel value.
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

/** Resolve a serialized token when no patch is present (e.g. a cue bundle). */
export function catalogGobo(attr: GoboWheel, token: unknown) {
  if (typeof token !== 'string') return;
  return positions(token.split(':', 1)[0], attr)?.find((entry) => entry.value === token);
}

export function goboSlots(f: Fixture, attr: GoboWheel): GoboSlot[] {
  const mode = f.personality;
  if (!mode?.catalog || f.profile !== 'head' || f.kind !== 'moving_head' || f.ledCount !== 1) return [];
  const slots = positions(mode.catalog, attr);
  if (!slots) return [];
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
  const prior=goboSlots(from,wheel).find(x=>x.value===token);
  return choices.find(x=>x.label===prior?.label && x.byte===prior?.byte)?.value;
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
export function stationaryMask(wheels: Wheels, aim: Partial<Record<GoboWheel, string>>) {
  return visible(wheels.indexedGobo, aim.indexedGobo) ?? visible(wheels.fixedGobo, aim.fixedGobo);
}
