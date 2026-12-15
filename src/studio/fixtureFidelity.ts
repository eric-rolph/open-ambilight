import type { Element } from '@xmldom/xmldom';

/**
 * Manufacturer declarations for inspection. The reviewed Personality.channels
 * remains the sole output map. Even unsupported functions and virtual controls
 * are useful to the designer. Keep their DMX values in source notation: an
 * offset list is in byte significance order, not necessarily wire order.
 */
const physical = ['physicalFrom', 'physicalTo'] as const;
const setFields = ['wheelSlotIndex', 'subPhysicalUnit', 'dmxProfile'] as const;
const functionFields = [
  'originalAttribute',
  'customName',
  'defaultValue',
  'modeMaster',
  'modeFrom',
  'modeTo',
  'wheel',
  'filter',
  'emitter',
  'colorSpace',
  'gamut',
  'dmxProfile',
] as const;
const functionNumbers = [...physical, 'realFade', 'realAcceleration', 'min', 'max'] as const;
const channelFields = [
  'initialFunction',
  'defaultValue',
  'highlight',
  'snap',
  'master',
  'physicalUnit',
] as const;
const beamFields = ['lampType', 'emitterSpectrum', 'model', 'position'] as const;
const beamNumbers = [
  'beamAngle',
  'fieldAngle',
  'beamRadius',
  'luminousFlux',
  'colorTemperature',
  'powerConsumption',
  'throwRatio',
  'rectangleRatio',
  'colorRenderingIndex',
] as const;
const geometryFields = ['model', 'position', 'target'] as const;
const attributeFields = [
  'pretty',
  'activationGroup',
  'feature',
  'physicalUnit',
  'color',
  'mainAttribute',
] as const;
const wheelFields = ['filter', 'color', 'mediaFileName'] as const;

type Fields<S extends readonly string[], N extends readonly string[] = []> = Partial<
  Record<S[number], string> & Record<N[number], number>
>;
export type DeclaredSet = Fields<typeof setFields, typeof physical> & {
  name: string;
  dmxFrom: string;
  sub?: true;
};
export type DeclaredFunction = Fields<typeof functionFields, typeof functionNumbers> & {
  name: string;
  attribute: string;
  dmxFrom: string;
  physicalUnit?: string;
  sets: DeclaredSet[];
};
export type DeclaredChannel = Fields<typeof channelFields> & {
  geometry: string;
  instance: string;
  offsets: number[];
  attribute: string;
  functions: DeclaredFunction[];
};
export type DeclaredBeam = Fields<typeof beamFields, typeof beamNumbers> & {
  name: string;
  instance: string;
  beamType: string;
};
export interface FixtureFidelity {
  source: 'GDTF';
  root: string;
  channels: DeclaredChannel[];
  beams: DeclaredBeam[];
  /** Local geometry transforms are kept in source notation, including reference placement. */
  geometry: (Fields<typeof geometryFields> & { name: string; instance: string; type: string })[];
  attributes: (Fields<typeof attributeFields> & { name: string })[];
  wheels: { name: string; slots: (Fields<typeof wheelFields> & { name: string })[] }[];
}

const aliases = new Map([
  ['defaultValue', 'Default'],
  ['dmxProfile', 'DMXProfile'],
  ['target', 'Geometry'],
  ['colorRenderingIndex', 'ColorRenderingIndex'],
]);
const attr = (node: Element | undefined, name: string) => node?.getAttribute(name)?.trim() ?? '';
function read(node: Element, strings: readonly string[], numbers: readonly string[] = []) {
  const values: Record<string, string | number> = {};
  for (const key of strings) {
    const raw = attr(node, aliases.get(key) ?? key[0].toUpperCase() + key.slice(1));
    if (raw) values[key] = raw;
  }
  for (const key of numbers) {
    const raw = attr(node, key[0].toUpperCase() + key.slice(1));
    if (raw && Number.isFinite(Number(raw))) values[key] = Number(raw);
  }
  return values;
}
function children(node: Element | undefined, tag: string) {
  return node ? Array.from(node.children).filter((el) => el.localName === tag) : [];
}
const child = (node: Element | undefined, tag: string) => children(node, tag)[0];

const maxRows = 12288;
const maxBytes = 512 * 1024;
const tooLarge = () => Error('GDTF mode detail exceeds 12,288 entries or 512 KiB. Choose a smaller mode.');
const invalid = () => Error('Invalid GDTF fixture detail. Reimport the original mode.');

/** Validate JSON from the profile editor, CSV, MVR and saved shows as strictly
 * as a fresh import. Unknown keys cannot introduce arbitrary nested objects. */
export function validateFidelity(data: FixtureFidelity, footprint: number) {
  let remaining = maxRows;
  let characters = maxBytes;
  function list<T>(rows: T[]) {
    if (!Array.isArray(rows)) throw invalid();
    if ((remaining -= rows.length) < 0) throw tooLarge();
    return rows;
  }
  function validText(value: unknown) {
    return typeof value === 'string' && value.length <= 512 && !/[\x00-\x1f]/.test(value);
  }
  function check(
    row: object,
    required: string[],
    text: readonly string[] = [],
    numeric: readonly string[] = [],
    extra: string[] = [],
  ) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid();
    for (const key of required)
      if (!Object.hasOwn(row, key) || !validText((row as Record<string, unknown>)[key])) throw invalid();
    for (const [key, value] of Object.entries(row)) {
      if (typeof value === 'string' && (characters -= value.length) < 0) throw tooLarge();
      if (extra.includes(key) || required.includes(key)) continue;
      if (text.includes(key) ? !validText(value) : !numeric.includes(key) || !Number.isFinite(value))
        throw invalid();
    }
  }
  check(data, ['source', 'root'], [], [], ['channels', 'beams', 'geometry', 'attributes', 'wheels']);
  if (data.source !== 'GDTF' || !list(data.channels).length) throw invalid();
  for (const row of data.channels) {
    check(row, ['attribute', 'geometry', 'instance'], channelFields, [], ['offsets', 'functions']);
    if (
      !Array.isArray(row.offsets) ||
      row.offsets.length > 4 ||
      new Set(row.offsets).size !== row.offsets.length ||
      row.offsets.some((i) => !Number.isInteger(i) || i < 1 || i > footprint)
    )
      throw invalid();
    for (const fn of list(row.functions)) {
      check(fn, ['name', 'attribute', 'dmxFrom'], [...functionFields, 'physicalUnit'], functionNumbers, [
        'sets',
      ]);
      for (const set of list(fn.sets)) {
        check(set, ['name', 'dmxFrom'], setFields, physical, ['sub']);
        if (set.sub !== undefined && set.sub !== true) throw invalid();
      }
    }
  }
  for (const beam of list(data.beams)) {
    check(beam, ['name', 'instance', 'beamType'], beamFields, beamNumbers);
    for (const key of beamNumbers) if (beam[key] !== undefined && beam[key] < 0) throw invalid();
  }
  for (const item of list(data.geometry)) check(item, ['name', 'instance', 'type'], geometryFields);
  for (const item of list(data.attributes)) check(item, ['name'], attributeFields);
  for (const wheel of list(data.wheels)) {
    check(wheel, ['name'], [], [], ['slots']);
    for (const slot of list(wheel.slots)) check(slot, ['name'], wheelFields);
  }
  if (new TextEncoder().encode(JSON.stringify(data)).length > maxBytes) throw tooLarge();
}

/** Build only the selected mode and the definitions that it references. */
export function modeFidelity(fixture: Element, root: string) {
  const data: FixtureFidelity = {
    source: 'GDTF',
    root,
    channels: [],
    beams: [],
    geometry: [],
    attributes: [],
    wheels: [],
  };
  const attributes = new Set<string>(),
    wheels = new Set<string>();
  const definitions = children(child(child(fixture, 'AttributeDefinitions'), 'Attributes'), 'Attribute');
  const units = new Map(definitions.map((node) => [attr(node, 'Name'), attr(node, 'PhysicalUnit')]));
  let remaining = maxRows;
  function reserve(entries = 1) {
    if ((remaining -= entries) < 0) throw tooLarge();
  }
  function definition(attribute: string) {
    attributes.add(attribute);
    const physicalUnit = units.get(attribute);
    return physicalUnit ? { physicalUnit } : {};
  }
  function channelFunction(node: Element): DeclaredFunction {
    reserve();
    const attribute = attr(node, 'Attribute');
    const wheel = attr(node, 'Wheel');
    if (wheel) wheels.add(wheel);
    const sets: DeclaredSet[] = [];
    for (const el of Array.from(node.children)) {
      if (el.localName !== 'ChannelSet' && el.localName !== 'SubChannelSet') continue;
      reserve();
      sets.push({
        name: attr(el, 'Name'),
        dmxFrom: attr(el, 'DMXFrom'),
        ...read(el, setFields, physical),
        ...(el.localName === 'SubChannelSet' ? { sub: true } : {}),
      });
    }
    return {
      name: attr(node, 'Name'),
      attribute,
      dmxFrom: attr(node, 'DMXFrom'),
      ...definition(attribute),
      ...read(node, functionFields, functionNumbers),
      sets,
    };
  }
  return {
    geometry(el: Element, instance: string) {
      const name = attr(el, 'Name');
      if (!name) return;
      reserve();
      const info = { name, instance };
      if (el.localName === 'Beam') {
        data.beams.push({ ...info, beamType: attr(el, 'BeamType'), ...read(el, beamFields, beamNumbers) });
      } else {
        data.geometry.push({ ...info, type: el.localName ?? el.tagName, ...read(el, geometryFields) });
      }
    },
    channel(node: Element, offsets: number[], instance: string) {
      const geometry = attr(node, 'Geometry');
      const logical = children(node, 'LogicalChannel');
      // An unnamed physical byte still occupies its documented offsets.
      for (const item of logical.length ? logical : [undefined]) {
        reserve();
        const functions = children(item, 'ChannelFunction').map(channelFunction);
        const attribute = attr(item, 'Attribute') || functions[0]?.attribute || '';
        data.channels.push({
          geometry,
          instance,
          offsets,
          attribute,
          functions,
          ...definition(attribute),
          ...read(node, ['initialFunction', 'defaultValue', 'highlight']),
          ...(item ? read(item, ['snap', 'master']) : {}),
        });
      }
    },
    finish(footprint: number) {
      for (const el of definitions) {
        const name = attr(el, 'Name');
        if (name && attributes.has(name)) {
          reserve();
          data.attributes.push({ name, ...read(el, attributeFields) });
        }
      }
      for (const el of children(child(fixture, 'Wheels'), 'Wheel')) {
        const name = attr(el, 'Name');
        if (!wheels.has(name)) continue;
        const slots = children(el, 'Slot');
        reserve(slots.length + 1);
        data.wheels.push({
          name,
          slots: slots.map((slot) => ({ name: attr(slot, 'Name'), ...read(slot, wheelFields) })),
        });
      }
      validateFidelity(data, footprint);
      return data;
    },
  };
}

/** One small archive can expand to thousands of repeated fixtures. Count
 * declarations before cloning the profile for each placement in the show. */
export function declarationBudget() {
  let remaining = 16 * 1024 * 1024;
  const sizes = new WeakMap<FixtureFidelity, number>();
  return (data: FixtureFidelity | undefined, copies = 1) => {
    if (!data) return;
    let bytes = sizes.get(data);
    if (bytes === undefined) {
      bytes = new TextEncoder().encode(JSON.stringify(data)).length;
      sizes.set(data, bytes);
    }
    if ((remaining -= bytes * copies) < 0)
      throw Error('Expanded GDTF detail exceeds 16 MiB. Select fewer fixtures or a smaller mode.');
  };
}
