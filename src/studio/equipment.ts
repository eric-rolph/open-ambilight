import type { Fixture, Cue, Layer } from './model';
import type { Aim } from './heads';
import { battenSign } from './fixtureAxis';
import { isHousePath } from './aerial';
import { previewWheels, projectedMasks } from './goboSlots';
import { roles } from './stageGroups';
import { beamControls } from './beamControl';
import { angles as bladeAngles, frameRoles } from './gdtfFrame';
import { zoomRange } from './touring';
import { pixelInput } from './pixelLook';
import { fieldKept } from './programFields';

export const capabilityNames = {
  color: 'Color',
  pan: 'Pan',
  tilt: 'Tilt',
  zoom: 'Zoom',
  focus: 'Focus',
  iris: 'Iris',
  frost: 'Frost',
  framing: 'Framing',
  pixels: 'Cells',
};
export type Capability = keyof typeof capabilityNames;
export const capabilities = Object.keys(capabilityNames) as Capability[];
// Raw manufacturer descriptions and labels never qualify a variable control.
// This is the intersection of the channel encoder, preview and patch, per unit.
export function equipment(f: Fixture) {
  const p = f.personality;
  const slots = new Set(p?.channels.map((c) => c.role));
  const lamp = f.kind === 'moving_head' || f.kind === 'spot';
  const pose = lamp || f.optic === 'batten';
  const head = f.profile === 'head';
  const optics = p ? beamControls(p) : [];
  const triples = new Map<number, number>();
  if (p)
    for (const c of p.channels) {
      const flag = c.role === 'red' ? 1 : c.role === 'green' ? 2 : c.role === 'blue' ? 4 : 0;
      if (flag) triples.set(c.cell ?? 0, (triples.get(c.cell ?? 0) ?? 0) | flag);
    }
  const rgb = !p
    ? f.profile !== 'dimmer'
    : triples.get(0) === 7 ||
      (triples.size === p.cells && !triples.has(0) && [...triples.values()].every((n) => n === 7));
  const cmy = slots.has('cyan') && slots.has('magenta') && slots.has('yellow');
  const cells = p?.cells ?? f.ledCount;
  const feed = pixelInput(f);
  const controls: Record<Capability, boolean> = {
    color: rgb || cmy,
    pan: lamp && (p ? slots.has('pan') : head),
    tilt: (pose || f.optic === 'hybrid') && (p ? slots.has('tilt') : head),
    zoom: pose && slots.has('zoom'),
    focus: lamp && slots.has('focus'),
    iris: lamp && optics.some((x) => x.key === 'iris'),
    frost: lamp && optics.some((x) => x.key === 'frost'),
    framing: lamp && frameRoles.every((r) => slots.has(r)),
    pixels: cells > 1 && (!!feed || (lamp && rgb && triples.size === cells)),
  };
  const width = controls.zoom && p ? zoomRange(p) : undefined;
  const color = cmy
    ? 'CMY'
    : rgb
      ? (p ? slots.has('white') : f.profile === 'rgbw')
        ? 'RGBW'
        : 'RGB'
      : triples.size || slots.has('cyan') || slots.has('magenta') || slots.has('yellow')
        ? 'Partial'
        : 'Level';
  return {
    controls,
    color,
    cells,
    feed,
    wheels: slots.has('gobo') ? previewWheels(f) : undefined,
    range: width ? ([Math.min(...width), Math.max(...width)] as const) : undefined,
  };
}
export type Equipment = ReturnType<typeof equipment>;
export function inventory(fixtures: readonly Fixture[]) {
  const enabled = fixtures.filter((f) => f.enabled).map((f) => ({ f, ...equipment(f) }));
  const tally = (group: typeof enabled) =>
    Object.fromEntries(capabilities.map((k) => [k, group.filter((row) => row.controls[k]).length])) as Record<
      Capability,
      number
    >;
  const counts = tally(enabled);
  const byGroup = roles.flatMap((role) => {
    const group = enabled.filter((r) => r.f.group === role);
    if (!group.length) return [];
    return [{ role, units: group.length, ...tally(group) }];
  });
  return { enabled, counts, byGroup };
}
export type Inventory = ReturnType<typeof inventory>;
export function equipmentBrief(rig: Inventory, focus?: Fixture) {
  const summary = rig.byGroup.map(
    (row) =>
      row.role +
      ' ' +
      row.units +
      ' (' +
      capabilities
        .filter((k) => row[k])
        .map((k) => k + ' ' + row[k])
        .join(', ') +
      ')',
  );
  const selected = focus ? equipment(focus) : undefined;
  // Only expose trusted catalog IDs. Imported labels may contain arbitrary text.
  const modes = new Map<string,number>();
  for(const unit of rig.enabled) {
    const mode=unit.f.personality?.catalog;
    if(mode) modes.set(mode,1+(modes.get(mode)??0));
  }
  return (
    'Enabled units and counts of mapped capabilities. Omitted controls unavailable. ' +
    (summary.join(' / ') || 'None') +
    '.' +
    (modes.size ? ' Factory modes ' + [...modes].map(([id,n])=>id+' × '+n).join(', ')+
      '. Use only listed wheel functions. Lens focus is normalized travel.' : '') +
    (selected
      ? ' Selected fixture ' +
        (focus!.enabled
          ? selected.color + ' ' + capabilities.filter((k) => selected.controls[k]).join(' ')
          : 'muted') +
        '.'
      : '')
  );
}

export function layerUnits(rig: Inventory, l: Layer) {
  const mask = l.mask ? new Set(l.mask) : undefined;
  return rig.enabled.filter(({ f }) => (mask ? mask.has(f.id) : l.target === 'all' || l.target === f.group));
}

/** A sub-2° base angle requires a known, adjustable lens on every receiver. */
export function generatedZoomRange(units: Inventory['enabled']) {
  let lo = 0.5, hi = 60, mapped = false;
  for (const { f, range } of units) {
    if (!range || f.accessory?.angle !== undefined) lo = Math.max(lo, 2);
    if (!range) continue;
    mapped = true;
    lo = Math.max(lo, range[0]);
    hi = Math.min(hi, range[1]);
  }
  if (mapped && lo <= hi) return [lo, hi] as const;
}

function needsMotion(l: Layer) {
  if (l.focusPath?.active || l.point) return true;
  if (l.movement && l.movement !== 'auto') return l.movement !== 'hold';
  // See movementPriority and pathFor. An explicit travel request on an
  // automatic sweep still needs a motor. A color effect on its own does not.
  if (l.inheritMotion || l.effect === 'solid') return false;
  const keys = l.choreography?.keys;
  return keys
    ? keys.some((k) => (k.travel ?? l.travel ?? 0) > 0)
    : (l.travel ?? 0) > 0;
}
export type LayerLimit = { label: string; ids: string[] };

/** Limits of one layer on its enabled targets, before other layers, tracking
 * and live overrides take priority. Venue reach belongs to Show check. */
export function layerLimits(rig: Inventory, l: Layer): LayerLimit[] {
  const units = layerUnits(rig, l);
  if (!units.length) return [{ label: 'No enabled fixture in target', ids: [] }];
  const notes: LayerLimit[] = [];
  const warn = (label: string, affected: typeof units, count = true) => {
    if (!affected.length) return;
    notes.push({
      label: count ? label + ' · ' + affected.length + '/' + units.length : label,
      ids: affected.map(({ f }) => f.id),
    });
  };
  const keys = l.choreography?.keys ?? [];
  if (needsMotion(l)) {
    warn('Fixed position', units.filter((x) => !x.controls.pan && !x.controls.tilt));
    if (isHousePath(l.movement)) {
      // targetPose uses the stored stage aim for physical output. The house
      // pattern also takes priority over a point or a focus path.
      warn('House movement · preview only', units, false);
    } else {
      // A hybrid's motor is available to tracked tilt but not layer sweeps.
      warn(
        'Use tracked tilt for hybrid movement',
        units.filter((x) => x.f.optic === 'hybrid' && x.controls.tilt),
      );
      if (l.point || l.focusPath?.active)
        warn(
          'Focus needs a pan and tilt head',
          units.filter((x) => x.f.optic || !x.controls.pan || !x.controls.tilt),
        );
    }
  }
  if (l.focusDistance !== undefined) warn('Lens focus unavailable', units.filter((x) => !x.controls.focus));
  for (const k of ['zoom', 'iris', 'frost', 'framing'] as const) {
    if (l[k] !== undefined || (k !== 'framing' && keys.some((key) => key[k] !== undefined)))
      warn(capabilityNames[k] + ' unavailable', units.filter((x) => !x.controls[k]));
  }
  // Resolve missing endpoints as in sampleChoreography. A keyed value
  // replaces the layer default, even when every key has its own value.
  const defaults = { zoom: 12, iris: 1, frost: 0 };
  for (const k of ['zoom', 'iris', 'frost'] as const) {
    const base = l[k];
    const keyed = keys.some((key) => key[k] !== undefined);
    if (!keyed && base === undefined) continue;
    const values = keyed ? keys.map((key) => key[k] ?? base ?? defaults[k]) : [base!];
    const low = Math.min(...values), high = Math.max(...values);
    const outside = (a: number, b: number) => low < Math.min(a, b) || high > Math.max(a, b);
    const outsideRange = units.filter(({ controls, f, range }) => {
      if (k === 'zoom') return range && outside(range[0], range[1]);
      if (!controls[k] || !f.personality) return false;
      const bounds = beamControls(f.personality).find((m) => m.key === k)?.range;
      return bounds && outside(bounds[2], bounds[3]);
    });
    warn(capabilityNames[k] + ' beyond model range', outsideRange);
    if (k === 'zoom')
      warn(
        'Accessory overrides preview zoom',
        units.filter((x) => x.controls.zoom && !x.f.optic && x.f.accessory?.angle !== undefined),
      );
  }
  const framing = l.framing;
  if (framing)
    warn(
      'Framing beyond model range',
      units.filter(({ controls, f }) => {
        if (!controls.framing) return false;
        return f.personality?.channels.some(({ role, range }) => {
          if (!range) return false;
          const index = bladeAngles.findIndex((r) => r === role);
          const angle = role === 'shaperRot' ? framing.rotation : framing.angles[index];
          return angle !== undefined && Math.abs(angle) > Math.abs(range[3]);
        });
      }),
    );
  if (l.gobo && l.gobo !== 'open') warn('Gobo artwork · preview only', units, false);
  if (l.colors.some((c) => !/^#(..)\1\1$/i.test(c)))
    warn('Full color unavailable', units.filter((x) => !x.controls.color));
  return notes;
}

export function gaps(rig: Inventory, l: Layer) {
  return layerLimits(rig, l).map((limit) => limit.label);
}

// Only operate on newly generated layers. A shared layer can still serve mixed
// equipment. The rehearsal renderer independently fits each receiving fixture.
export function fitGenerated(cues: Cue[], rig: Inventory) {
  for (const cue of cues) {
    if (cue.arc?.locked || fieldKept(cue, 'layers')) continue;
    for (const l of cue.layers) {
      if (l.liveOverlay) continue;
      const units = layerUnits(rig, l);
      if (!units.length) {
        if (!fieldKept(l, 'enabled')) l.enabled = false;
        continue;
      }
      const has = (k: Capability) => units.some((u) => u.controls[k]);
      const moving = has('pan') || has('tilt');
      const color = has('color');
      if (!moving && !l.links?.move) {
        if (!fieldKept(l, 'movement')) l.movement = 'hold';
        if (!fieldKept(l, 'travel')) delete l.travel;
        if (!fieldKept(l, 'point') && !l.links?.point) delete l.point;
        if (!fieldKept(l, 'focusPath')) delete l.focusPath;
      }
      if (!color && !fieldKept(l, 'colors') && !l.links?.color)
        l.colors = l.colors.map(
          (c) =>
            '#' +
            Math.max(...[1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)))
              .toString(16)
              .padStart(2, '0')
              .repeat(3),
        ) as Layer['colors'];
      const keys = fieldKept(l, 'choreography') ? [] : l.choreography?.keys ?? [];
      for (const key of keys) {
        if (!moving) delete key.travel;
        if (!color) delete key.hue;
      }
      if (l.links?.beam) continue;
      if (!fieldKept(l, 'gobo')) delete l.gobo;
      if (!has('focus') && !fieldKept(l, 'focusDistance')) delete l.focusDistance;
      if (!has('framing') && !fieldKept(l, 'framing')) delete l.framing;
      for (const k of ['zoom', 'iris', 'frost'] as const) {
        if (!has(k)) {
          if (!fieldKept(l, k)) delete l[k];
          for (const key of keys) delete key[k];
        }
      }
      const range = generatedZoomRange(units);
      if (range) {
        const [lo, hi] = range;
        if (l.zoom !== undefined && !fieldKept(l, 'zoom')) l.zoom = Math.min(hi, Math.max(lo, l.zoom));
        // Explicit keys retain the portable 2° minimum. Narrow keys inherit the layer lens.
        if (hi >= 2)
          for (const key of keys) if (key.zoom !== undefined) key.zoom = Math.min(hi, Math.max(2, lo, key.zoom));
      }
    }
  }
  return cues;
}

/** Constrain rehearsal optics at the end of mixing. Never mutate the output pose. */
export function matchedPose(f: Fixture, input: Aim, spec: Equipment, seconds = 0): Aim {
  const aim = { ...input };
  const p = f.personality;
  const upright = !!battenSign(f);
  for (const k of ['pan', 'tilt'] as const) {
    const motor = upright ? (k === 'pan' ? 'tilt' : 'pan') : k;
    const reach = (motor === 'pan' ? (p?.panRange ?? 360) : (p?.tiltRange ?? 180)) / 2;
    const limit = upright ? Math.min(90, reach) : reach;
    aim[k] = spec.controls[motor] ? Math.min(limit, Math.max(-limit, aim[k])) : f[k];
  }
  if (!spec.controls.focus) delete aim.focusDistance;
  for (const k of ['iris', 'frost', 'framing'] as const) if (!spec.controls[k]) delete aim[k];
  const images = spec.wheels && projectedMasks(spec.wheels, input, seconds);
  if (images?.length) {
    aim.gobo = images[0].gobo;
    aim.rotation = images[0].rotation;
  } else delete aim.gobo;
  if (images && images.length > 1) aim.extraGobos = images.slice(1);
  else if (aim.extraGobos) delete aim.extraGobos;
  if (!spec.range) {
    const beams = p?.fidelity?.beams;
    const angle = beams?.length === 1 ? beams[0].beamAngle : undefined;
    aim.zoom = f.zoom ?? (angle && angle > 0 && angle <= 120 ? angle : undefined);
  } else if (aim.zoom !== undefined) aim.zoom = Math.min(spec.range[1], Math.max(spec.range[0], aim.zoom));
  return aim;
}

/** Offline fixture geometry in the GDTF root frame, in metres. The moving
 * model pivots around the supplied hinge axes in its unposed position. */
export type Vector3 = [number, number, number];
export type Hinge = { origin: Vector3; axis: Vector3 };
export type EquipmentPart = {
  name: string;
  source: 'glb' | '3ds' | 'primitive';
  joint: 'fixed' | 'pan' | 'tilt';
  vertices: number[];
  indices: number[];
  doubleSided?: boolean;
};
export type EquipmentBody = {
  name: string;
  mode: string;
  /** One shape covering multiple independently patched rows. */
  breakCount?:number;
  parts: EquipmentPart[];
  pan?: Hinge;
  tilt?: Hinge;
  beams: { name: string; origin: Vector3; direction: Vector3; radius: number; cell?:number; dmxBreak?:number; glow?:boolean; angle?:number; joint: EquipmentPart['joint'] }[];
  warnings: string[];
};
