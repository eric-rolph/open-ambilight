import { zipSync, strToU8 } from 'fflate';
import { v5 } from 'uuid';
import { checkSavedLightingMode } from './fixtureImport';
import type { Fixture } from './model';
import { validatePersonality, type Channel, type Personality, type ChannelRole } from './personalities';
import { zoomRange } from './touring';

// GDTF 1.2, https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md
// A patch description for rig exchange. No manufacturer macros, wheel
// libraries, fixture meshes or claims about optical output.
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
export function patchProfile(f: Unit) {
  const p = f.personality ?? generic(f);
  validatePersonality(p);
  checkSavedLightingMode(p);
  const defs = new Map<string, string>(),
    groups = new Set<string>(),
    parts = new Set<string>(),
    keys = new Set<string>();
  const secondary = new Map<string, number>();
  p.channels.forEach((c, i) => {
    if (c.role.endsWith('Fine')) secondary.set(c.role.slice(0, -4) + '/' + (c.cell ?? 0), i + 1);
  });
  let reserved = 0;
  const channels = p.channels
    .map((ch, i) => {
      const { attr, group, axis, from, to, unit } = attrInfo(ch, p);
      if (ch.role.endsWith('Fine') && Object.hasOwn(attributes, ch.role.slice(0, -4))) return '';
      const end = attr === 'NoFeature' ? undefined : secondary.get(ch.role + '/' + (ch.cell ?? 0));
      const offset = end ? `${i + 1},${end}` : String(i + 1);
      const n = end ? 2 : 1;
      const geo = attr === 'NoFeature' ? 'Slot' + (i + 1) : ch.cell ? 'Cell' + ch.cell : 'Base';
      if (attr === 'NoFeature') reserved++;
      if (geo !== 'Base') parts.add(geo);
      const key = geo + '_' + attr;
      if (keys.has(key)) throw Error('Duplicate attribute ' + key + '. Check the cell assignments.');
      keys.add(key);
      groups.add(group);
      defs.set(
        attr,
        `<Attribute Name="${attr}" Pretty="${attr}" Feature="${group}.${group}" PhysicalUnit="${unit}"/>`,
      );
      const def = axis ? (end ? 32768 : 128) : 0;
      return `<DMXChannel DMXBreak="1" Offset="${offset}" Geometry="${geo}" InitialFunction="${key}.${attr}.Value"><LogicalChannel Attribute="${attr}" Snap="No" Master="${attr === 'Dimmer' ? 'Grand' : 'None'}"><ChannelFunction Name="Value" Attribute="${attr}" OriginalAttribute="${xml(ch.name)}" DMXFrom="0/${n}" Default="${def}/${n}" PhysicalFrom="${from}" PhysicalTo="${to}"/></LogicalChannel></DMXChannel>`;
    })
    .join('');
  const features = [...groups]
    .map((g) => `<FeatureGroup Name="${g}" Pretty="${g}"><Feature Name="${g}"/></FeatureGroup>`)
    .join('');
  const geometry = [...parts].map((g) => `<Geometry Name="${g}" Position="${identity}"/>`).join('');
  const body = `<AttributeDefinitions><ActivationGroups/><FeatureGroups>${features}</FeatureGroups><Attributes>${[...defs.values()].join('')}</Attributes></AttributeDefinitions><Geometries><Geometry Name="Base" Position="${identity}">${geometry}</Geometry></Geometries>`;
  const mode = name(p.mode);
  const label = name(p.name);
  const title = p.manufacturer + ' ' + p.name + ' · ' + p.mode;
  const uid = v5(title + '\n' + body + channels, namespace);
  const text = `<?xml version="1.0" encoding="UTF-8"?><GDTF DataVersion="1.2"><FixtureType Name="OA ${label}" Manufacturer="${xml(p.manufacturer)}" ShortName="OA ${label}" LongName="${xml(title)}" Description="Open Ambilight planning profile. Verify against the manufacturer mode. NoFeature reserves unmapped slots." FixtureTypeID="${uid}" CanHaveChildren="Yes">${body}<DMXModes><DMXMode Name="${mode}" Geometry="Base" Description="Patch reference"><DMXChannels>${channels}</DMXChannels><Relations/><FTMacros/></DMXMode></DMXModes></FixtureType></GDTF>`;
  const source = strToU8(text);
  const bytes = zipSync({ 'description.xml': source }, { level: 3, mtime: new Date(2020, 0, 1) });
  return {
    file: 'OA-' + label.replaceAll(' ', '-').slice(0, 40) + '-' + uid + '.gdtf',
    mode,
    bytes,
    reserved,
    expanded: source.byteLength,
    title,
    slots: p.channels.length,
  };
}
