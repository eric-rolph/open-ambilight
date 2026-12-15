import type { Fixture, Cue, Layer } from './model';
import type { Aim } from './heads';
import { battenSign } from './fixtureAxis';
import { previewWheels, stationaryMask } from './goboSlots';
import { roles } from './stageGroups';
import { beamControls } from './beamControl';
import { frameRoles } from './gdtfFrame';
import { zoomRange } from './touring';
import { pixelInput } from './pixelLook';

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
function needsMotion(l: Layer) {
  return (
    (l.movement !== undefined && l.movement !== 'hold' && l.movement !== 'auto') ||
    !!l.focusPath?.active ||
    !!l.point
  );
}
export function gaps(rig: Inventory, l: Layer) {
  const units = layerUnits(rig, l);
  if (!units.length) return ['No enabled fixture in target'];
  const notes: string[] = [];
  const warn = (label: string, count: number) => {
    if (count) notes.push(label + ' · ' + count + '/' + units.length);
  };
  const keys = l.choreography?.keys ?? [];
  if (needsMotion(l)) warn('Fixed position', units.filter((x) => !x.controls.pan && !x.controls.tilt).length);
  if (l.focusDistance !== undefined) warn('Lens focus unavailable', units.filter(x=>!x.controls.focus).length);
  for (const k of ['zoom', 'iris', 'frost', 'framing'] as const) {
    if (l[k] !== undefined || (k !== 'framing' && keys.some((key) => key[k] !== undefined)))
      warn(capabilityNames[k] + ' unavailable', units.filter((x) => !x.controls[k]).length);
  }
  if (l.zoom !== undefined)
    warn(
      'Zoom beyond model range',
      units.filter((x) => x.range && (l.zoom! < x.range[0] || l.zoom! > x.range[1])).length,
    );
  if (l.gobo && l.gobo !== 'open') notes.push('Gobo artwork · preview only');
  if (l.colors.some((c) => !/^#(..)\1\1$/i.test(c)))
    warn('Full color unavailable', units.filter((x) => !x.controls.color).length);
  return notes;
}

// Only operate on newly generated layers. A shared layer can still serve mixed
// equipment. The rehearsal renderer independently fits each receiving fixture.
export function fitGenerated(cues: Cue[], rig: Inventory) {
  for (const cue of cues)
    for (const l of cue.layers) {
      const units = layerUnits(rig, l);
      if (!units.length) {
        l.enabled = false;
        continue;
      }
      const has = (k: Capability) => units.some((u) => u.controls[k]);
      const moving = has('pan') || has('tilt');
      const color = has('color');
      if (!moving) {
        l.movement = 'hold';
        delete l.travel;
        delete l.point;
        delete l.focusPath;
      }
      if (!color)
        l.colors = l.colors.map(
          (c) =>
            '#' +
            Math.max(...[1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)))
              .toString(16)
              .padStart(2, '0')
              .repeat(3),
        ) as Layer['colors'];
      delete l.gobo;
      if (!has('focus')) delete l.focusDistance;
      if (!has('framing')) delete l.framing;
      const keys = l.choreography?.keys ?? [];
      for (const key of keys) {
        if (!moving) delete key.travel;
        if (!color) delete key.hue;
      }
      for (const k of ['zoom', 'iris', 'frost'] as const) {
        if (!has(k)) {
          delete l[k];
          for (const key of keys) delete key[k];
        }
      }
      const ranges = units.flatMap((x) => (x.range ? [x.range] : []));
      if (ranges.length) {
        const lo = Math.max(2, ...ranges.map((r) => r[0])),
          hi = Math.min(60, ...ranges.map((r) => r[1]));
        if (lo <= hi)
          for (const v of [l, ...keys]) if (v.zoom !== undefined) v.zoom = Math.min(hi, Math.max(lo, v.zoom));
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
  const art = spec.wheels && stationaryMask(spec.wheels, input, seconds);
  if (art) {
    aim.gobo = art.gobo;
    aim.rotation = art.rotation;
  } else delete aim.gobo;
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
