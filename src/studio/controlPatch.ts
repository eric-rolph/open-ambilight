import { profiles, type Fixture, type Show } from './model';
import { buildPatch, type PatchRow } from './patch';
import { isFrameRole } from './gdtfFrame';
import type { Personality } from './personalities';

interface ControlGroup {
  name: string;
  note?: string;
  basis: 'Generic' | 'Catalog' | 'Custom';
  count: number;
  muted: number;
  slots: number;
  fixed: number;
  off: number;
  controls: string[];
  first: number;
}

const genericOutputs: Record<Fixture['profile'], string[]> = {
  rgb: ['RGB'],
  rgbw: ['RGBW'],
  dimmer: ['Dimmer'],
  head: ['Pan 16-bit', 'Tilt 16-bit', 'Dimmer', 'RGB'],
};
const modeNotes: Record<Fixture['profile'],string> = {
  head: 'Preview zoom, gobos, focus and framing have no slots in this mode.',
  rgb: 'Intensity is baked into RGB. No separate dimmer or strobe channel.',
  rgbw: 'Intensity is baked into RGBW. No separate dimmer or strobe channel.',
  dimmer: 'Only brightness reaches the fixture. Preview colors are lost.',
};

// Match mode identity and every wire assignment independently of JSON key order.
// Names alone can hide two revisions with different offsets or fixed values.
function modeKey(mode: Personality) {
  return JSON.stringify(mode, [
    'catalog', 'manufacturer', 'name', 'mode', 'cells', 'panRange', 'tiltRange',
    'channels', 'role', 'cell', 'value', 'range',
  ]);
}

function describe(row: PatchRow) {
  const { custom, fixture } = row;
  if (!custom) {
    const valid = !fixture.personality && Object.hasOwn(genericOutputs, fixture.profile);
    const controls = valid ? [...genericOutputs[fixture.profile]] : ['Check profile'];
    return { controls, fixed: 0, off: 0 };
  }

  const controls = new Set<string>();
  const roles = new Set(custom.mode.channels.map(ch => ch.role));
  const optics = new Map(custom.optics.map(map => [map.slot, map]));
  let fixed = 0, off = 0;
  if (roles.has('dimmer')) controls.add('Dimmer');
  const additive = ['red', 'green', 'blue', 'white'] as const;
  const subtractive = ['cyan', 'magenta', 'yellow'] as const;
  for (const components of [additive, subtractive]) {
    const active = components.filter(role => roles.has(role));
    if (active.length >= 3 && components.slice(0, 3).every(role => roles.has(role))) {
      controls.add(active.map(role => role[0].toUpperCase()).join(''));
    } else {
      for (const role of active) controls.add(role[0].toUpperCase() + role.slice(1));
    }
  }
  for (const axis of ['pan', 'tilt', 'zoom', 'focus'] as const) {
    if (roles.has(axis)) {
      controls.add(axis[0].toUpperCase() + axis.slice(1) + (roles.has(`${axis}Fine`) ? ' 16-bit' : ''));
    }
  }
  custom.mode.channels.forEach(({ role }, slot) => {
    // writeCustom overrides only the mapped iris/frost stops after writing literals.
    const optic = optics.get(slot);
    if (optic) {
      const label = optic.key === 'iris' ? 'Iris' : 'Frost';
      controls.add(label + (optic.stops ? ' stops' : ''));
    } else if (role === 'off') off++;
    else if (role === 'shutterOpen') {
      fixed++; // One steady-open literal gated by light level, never variable strobe.
      controls.add('Shutter gate');
    } else if (role === 'fixed' || role === 'gobo' || role === 'wheel' || role === 'optic') fixed++;
    else if (isFrameRole(role)) controls.add('Framing');
  });
  if (custom.mode.cells > 1) controls.add(`${custom.mode.cells} cells`);
  return { controls: [...controls], fixed, off };
}

/** Report what encodeDmx can map, including allocations retained by muted fixtures. */
export function controlPatch(s: Show) {
  const patch = buildPatch(s.fixtures);
  const groups = new Map<string, ControlGroup>();
  let generic = 0, muted = 0, fixed = 0, off = 0;
  patch.rows.forEach((row, index) => {
    const f = row.fixture;
    const mode = f.personality;
    const key = mode ? (row.custom ? 'mode/' : 'invalid/') + modeKey(mode) : 'generic/' + f.profile;
    let group = groups.get(key);
    if (!group) {
      const name = mode ? `${mode.manufacturer} ${mode.name} · ${mode.mode}` :
        Object.hasOwn(profiles, f.profile) ? profiles[f.profile] : 'Unknown profile';
      group = {
        name, basis: !mode ? 'Generic' : row.custom?.mode.catalog ? 'Catalog' : 'Custom',
        note: !mode && Object.hasOwn(modeNotes,f.profile) ? modeNotes[f.profile] : undefined,
        count: 0, muted: 0, slots: 0, first: index + 1, ...describe(row),
      };
      groups.set(key, group);
    }
    if (!mode) generic++;
    if (!f.enabled) {
      muted++;
      group.muted++;
    }
    group.count++;
    group.slots += row.channels;
  });
  for (const group of groups.values()) {
    group.fixed *= group.count;
    group.off *= group.count;
    fixed += group.fixed;
    off += group.off;
  }
  return {
    valid: patch.valid, errors: patch.errors, universes: patch.universes.length, slots: patch.channels,
    muted, generic, fixed, off, groups: [...groups.values()],
  };
}
