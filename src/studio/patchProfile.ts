import { zipSync, strToU8 } from 'fflate';
import { v5 } from 'uuid';
import { checkSavedLightingMode } from './fixtureImport';
import type { Fixture } from './model';
import { validatePersonality, type Channel, type Personality, type ChannelRole } from './personalities';
import { zoomRange } from './touring';
import { planningHome, planningOptic, type Segment } from './patchOptics';
import { movingModel } from './patchMoving';
import { patchModel } from './patchModel';
import { planningFunctions } from './patchFunctions';

// GDTF 1.2, https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md
// A patch description for rig exchange. No manufacturer artwork, service
// controls, executable commands or claims about optical output.
type Unit = Pick<Fixture, 'profile' | 'personality' | 'ledCount'>;
const namespace = 'c8d45c25-46c2-4968-a3b1-9de50b74290a';
const identity = '{1,0,0,0}{0,1,0,0}{0,0,1,0}{0,0,0,1}';
export const xml = (s: string) => {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u.test(s))
    throw Error('Remove invalid characters from the fixture or set name.');
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
};
function name(s: string) {
  return (
    s
      .replace(/[^a-zA-Z0-9 \-]/g, ' ')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 95)
      .trimEnd() || 'Profile'
  );
}
const attributes: Partial<Record<ChannelRole, string>> = {
  red: 'ColorAdd_R',
  green: 'ColorAdd_G',
  blue: 'ColorAdd_B',
  white: 'ColorAdd_W',
  cyan: 'ColorSub_C',
  magenta: 'ColorSub_M',
  yellow: 'ColorSub_Y',
  pan: 'Pan',
  tilt: 'Tilt',
  dimmer: 'Dimmer',
  zoom: 'Zoom',
  focus: 'Focus1',
};
function generic(f: Unit): Personality {
  const roles: Record<Fixture['profile'], ChannelRole[]> = {
    rgb: ['red', 'green', 'blue'],
    rgbw: ['red', 'green', 'blue', 'white'],
    dimmer: ['dimmer'],
    head: ['pan', 'panFine', 'tilt', 'tiltFine', 'dimmer', 'red', 'green', 'blue'],
  };
  const r = roles[f.profile];
  if (
    !Array.isArray(r) ||
    !Number.isInteger(f.ledCount) ||
    f.ledCount < 1 ||
    r.length * f.ledCount > 512 ||
    (['head', 'dimmer'].includes(f.profile) && f.ledCount !== 1)
  )
    throw Error('Use a single-universe profile per unit for GDTF exchange.');
  const channels = Array.from({ length: f.ledCount }, (_, i) =>
    r.map((role) => ({ name: role, role, cell: f.ledCount > 1 ? i + 1 : undefined })),
  ).flat();
  return {
    name: 'Generic ' + f.profile.toUpperCase(),
    manufacturer: 'Open Ambilight',
    mode: f.ledCount + ' x ' + f.profile.toUpperCase(),
    cells: f.ledCount,
    panRange: 360,
    tiltRange: 180,
    channels,
  };
}
function attrInfo(ch: Channel, p: Personality) {
  const axis = ch.role === 'pan' || ch.role === 'tilt';
  const beam = ch.role === 'zoom';
  const attr = attributes[ch.role] ?? 'NoFeature';
  const group = axis
    ? 'Position'
    : attr.startsWith('Color')
      ? 'Color'
      : attr === 'Dimmer'
        ? 'Dimmer'
        : attr === 'NoFeature'
          ? 'Control'
          : 'Focus';
  const span = ch.role === 'pan' ? p.panRange : p.tiltRange;
  const [from, to] = axis ? (ch.range?.slice(2) ?? [-span / 2, span / 2]) : beam ? zoomRange(p) : [0, 1];
  return { attr, group, axis, from, to, unit: axis || beam ? 'Angle' : 'None' };
}
// true selects the original serializer. false always emits the active revision.
export const pastPlanning = ['v3', 'v2', true] as const;
export const planningModeName = (p: Personality) => name(p.mode);

export function patchProfile(f: Unit, version: false | (typeof pastPlanning)[number] = false) {
  const legacy = version === true;
  const current = version === false || version === 'v3';
  const p = f.personality ?? generic(f);
  validatePersonality(p);
  checkSavedLightingMode(p);
  const moving =
    version === false && p.channels.some((c) => c.role === 'pan') && p.channels.some((c) => c.role === 'tilt')
      ? movingModel(p)
      : undefined;
  const defs = new Map<string, string>(),
    groups = new Map<string, Set<string>>(),
    activation = new Set<string>(),
    parts = new Set<string>(),
    keys = new Set<string>();
  const secondary = new Map<string, number>();
  p.channels.forEach((c, i) => {
    if (c.role.endsWith('Fine')) secondary.set(c.role.slice(0, -4) + '/' + (c.cell ?? 0), i + 1);
  });
  let reserved = 0,
    partial = 0;
  const fine = new Set<number>();
  const wheels: string[] = [];
  const labelFor = (s: string) => name(s.replaceAll('¼', 'Quarter').replaceAll('½', 'Half'));
  function define(attr: string, group: string, unit: string) {
    // GDTF Annex B relationships. Only reference a parent attribute if
    // this mode actually declares it, including single-function wheels.
    let feature = group,
      links = '';
    if (current) {
      const component = /^Color(Add|Sub)_/.test(attr);
      if (component) unit = 'ColorComponent';
      if (attr.endsWith('MSpeed')) group = 'Control';
      else if (/^Gobo\d/.test(attr) && !attr.endsWith('Mode')) group = 'Gobo';
      else if (/^Color\d/.test(attr) && !attr.endsWith('Mode')) group = 'Color';
      feature = group === 'Position' ? 'PanTilt' : component || attr.startsWith('ColorMacro') ? 'RGB' : group;
      const parent = attr.replace(
        /(SelectShake|WheelSpin|WheelShake|WheelIndex|PosRotate|PosShake|Macro)$/,
        (suffix) => (suffix.startsWith('Pos') ? 'Pos' : ''),
      );
      if (parent !== attr && defs.has(parent)) links += ' MainAttribute="' + parent + '"';
      let active = '';
      if (attr === 'Pan' || attr === 'Tilt') active = 'PanTilt';
      else if (component || (/^Color\d/.test(attr) && group === 'Color')) active = 'ColorRGB';
      else if (/^Blade\d|^ShaperRot$/.test(attr)) active = 'Shaper';
      else if (/^Prism\d/.test(attr) && !attr.endsWith('Pos')) active = 'Prism';
      else if (/^(Gobo|AnimationSystem)\d(Pos)?$/.test(parent)) active = parent;
      if (active) {
        activation.add(active);
        links += ' ActivationGroup="' + active + '"';
      }
    }
    if (!groups.has(group)) groups.set(group, new Set());
    groups.get(group)!.add(feature);
    const physical = !legacy && unit === 'None' ? '' : ' PhysicalUnit="' + unit + '"';
    defs.set(
      attr,
      `<Attribute Name="${attr}" Pretty="${attr}" Feature="${group}.${feature}"${physical}${links}/>`,
    );
  }
  const channels = p.channels
    .map((ch, i) => {
      if (fine.has(i) || (ch.role.endsWith('Fine') && Object.hasOwn(attributes, ch.role.slice(0, -4))))
        return '';
      const basic = attrInfo(ch, p);
      const optic = legacy ? undefined : current ? planningFunctions(p, i) : planningOptic(p, i);
      const { axis, from, to } = basic;
      const attr = optic?.attr ?? basic.attr,
        group = optic?.group ?? basic.group,
        unit = optic?.unit ?? basic.unit;
      const paired = optic && p.channels[i + 1]?.name === ch.name + ' fine';
      if (paired) fine.add(i + 1);
      const end = paired
        ? i + 2
        : attr === 'NoFeature'
          ? undefined
          : secondary.get(ch.role + '/' + (ch.cell ?? 0));
      const offset = end ? `${i + 1},${end}` : String(i + 1);
      const n = end ? 2 : 1;
      const joint =
        moving &&
        (attr === 'Pan' || attr === 'PanRotate'
          ? 'Yoke'
          : attr === 'Tilt' || attr === 'TiltRotate'
            ? 'Head'
            : undefined);
      const geo = joint ?? (attr === 'NoFeature' ? 'Slot' + (i + 1) : ch.cell ? 'Cell' + ch.cell : 'Base');
      if (attr === 'NoFeature') reserved++;
      if (!joint && geo !== 'Base') parts.add(geo);
      const key = geo + '_' + attr;
      if (keys.has(key)) throw Error('Duplicate attribute ' + key + '. Check the cell assignments.');
      keys.add(key);
      define(attr, group, unit);
      if (optic?.slots)
        wheels.push(
          `<Wheel Name="${attr}">${optic.slots.map((s) => '<Slot Name="' + labelFor(s) + '"/>').join('')}</Wheel>`,
        );
      const def = axis ? (end ? 32768 : 128) : 0;
      if (!legacy) {
        const home = optic?.home ?? planningHome(p, i, def);
        const scale = end && !optic?.words ? 256 : 1;
        const segments: Segment[] = optic?.segments ?? [{ start: 0, name: 'Value', from, to }];
        if (attr !== 'NoFeature' && segments.some((s) => s.attr === 'NoFeature')) partial += n;
        let initial = '';
        const functions = segments
          .map((s, j) => {
            const id = s.attr ?? attr;
            if (id !== attr) define(id, id === 'NoFeature' ? 'Control' : group, 'None');
            const lo = s.start * scale;
            const next = segments[j + 1];
            const hi = !next || next.mode?.[1] !== s.mode?.[1] ? 256 ** n : next.start * scale;
            const selected = home >= lo && home < hi;
            if (selected && !initial) initial = key + '.' + attr + '.' + s.name;
            const d = selected ? home : lo;
            const mode = s.mode
              ? ` ModeMaster="${s.mode[0]}" ModeFrom="${s.mode[1]}/1" ModeTo="${s.mode[2]}/1"`
              : '';
            const sets = s.sets
              ?.map(([v, label, data]) => {
                const slot = data?.slot ? ' WheelSlotIndex="' + data.slot + '"' : '';
                const physical =
                  data?.from === undefined ? '' : ` PhysicalFrom="${data.from}" PhysicalTo="${data.to}"`;
                return `<ChannelSet Name="${labelFor(label)}" DMXFrom="${v * scale}/${n}"${slot}${physical}/>`;
              })
              .join('');
            const phys =
              (s.from === 0 && s.to === 1 && !optic) || s.attr === 'NoFeature'
                ? ''
                : ` PhysicalFrom="${s.from ?? 0}" PhysicalTo="${s.to ?? 1}"`;
            const original = j === 0 && !ch.cell ? ' OriginalAttribute="' + xml(ch.name) + '"' : '';
            const wheel = s.wheel ? ' Wheel="' + s.wheel + '"' : '';
            return `<ChannelFunction Name="${s.name}" Attribute="${id}"${original} DMXFrom="${lo}/${n}" Default="${d}/${n}"${phys}${mode}${wheel}${sets ? '>' + sets + '</ChannelFunction>' : '/>'}`;
          })
          .join('');
        const link = ch.cell ? '' : ' InitialFunction="' + initial + '"';
        const behavior = optic?.snap ? ' Snap="Yes"' : attr === 'Dimmer' ? ' Master="Grand"' : '';
        return `<DMXChannel DMXBreak="1" Offset="${offset}" Geometry="${geo}"${link}><LogicalChannel Attribute="${attr}"${behavior}>${functions}</LogicalChannel></DMXChannel>`;
      }
      return `<DMXChannel DMXBreak="1" Offset="${offset}" Geometry="${geo}" InitialFunction="${key}.${attr}.Value"><LogicalChannel Attribute="${attr}" Snap="No" Master="${attr === 'Dimmer' ? 'Grand' : 'None'}"><ChannelFunction Name="Value" Attribute="${attr}" OriginalAttribute="${xml(ch.name)}" DMXFrom="0/${n}" Default="${def}/${n}" PhysicalFrom="${from}" PhysicalTo="${to}"/></LogicalChannel></DMXChannel>`;
    })
    .join('');
  const features = [...groups]
    .map(
      ([g, items]) =>
        `<FeatureGroup Name="${g}" Pretty="${g}">${[...items].map((t) => '<Feature Name="' + t + '"/>').join('')}</FeatureGroup>`,
    )
    .join('');
  const geometry = [...parts].map((g) => `<Geometry Name="${g}" Position="${identity}"/>`).join('');
  const drawing = legacy ? undefined : (moving ?? patchModel(p));
  const model = moving ? ' Model="BaseBody"' : drawing ? ' Model="Schematic"' : '';
  const wheelList = wheels.length ? '<Wheels>' + wheels.join('') + '</Wheels>' : '';
  const active = activation.size
    ? '<ActivationGroups>' +
      [...activation].map((a) => '<ActivationGroup Name="' + a + '"/>').join('') +
      '</ActivationGroups>'
    : '<ActivationGroups/>';
  const body = `<AttributeDefinitions>${active}<FeatureGroups>${features}</FeatureGroups><Attributes>${[...defs.values()].join('')}</Attributes></AttributeDefinitions>${wheelList}${drawing?.model ?? ''}<Geometries><Geometry Name="Base"${model} Position="${identity}">${moving?.geometry ?? ''}${geometry}</Geometry></Geometries>`;
  const mode = planningModeName(p);
  const label = name(p.name);
  const title = p.manufacturer + ' ' + p.name + ' · ' + p.mode;
  // Some CAD tools key their library by manufacturer and name, discarding
  // even a different fixture UUID. Keep the mode fingerprint before the label
  // so truncated library names still distinguish e.g. 8- and 64-cell fixtures.
  const uid = v5(
    (legacy
      ? ''
      : version === 'v2'
        ? 'planning-v2\n'
        : version === 'v3'
          ? 'planning-v3\n'
          : 'planning-v4\n') +
      title +
      '\n' +
      body +
      channels,
    namespace,
  );
  const display = legacy ? 'OA ' + label : 'OA ' + uid.slice(0, 8) + ' ' + label;
  const note = legacy ? '' : ' Schematic icon only. Do not use for clearance or rigging.';
  const text = `<?xml version="1.0" encoding="UTF-8"?><GDTF DataVersion="1.2"><FixtureType Name="${display}" Manufacturer="${xml(p.manufacturer)}" ShortName="${display}" LongName="${xml(title)}" Description="Open Ambilight planning profile. Verify against the manufacturer mode. NoFeature reserves unmapped slots.${note}" FixtureTypeID="${uid}" CanHaveChildren="Yes">${body}<DMXModes><DMXMode Name="${mode}" Geometry="Base" Description="Patch reference"><DMXChannels>${channels}</DMXChannels><Relations/><FTMacros/></DMXMode></DMXModes></FixtureType></GDTF>`;
  const source = strToU8(text);
  const files = { 'description.xml': source, ...drawing?.files };
  const bytes = zipSync(files, { level: 3, mtime: new Date(2020, 0, 1) });
  return {
    file: 'OA-' + label.replaceAll(' ', '-').slice(0, 40) + '-' + uid + '.gdtf',
    mode,
    bytes,
    reserved,
    partial,
    expanded: Object.values(files).reduce((n, f) => n + f.byteLength, 0),
    title,
    slots: p.channels.length,
  };
}
