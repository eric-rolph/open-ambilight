import { checkSavedLightingMode, importOfl } from './fixtureImport';
import { type Personality, type Channel, validatePersonality } from './personalities';

const schema =
  'https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json';
const title = (s: string) => s[0].toUpperCase() + s.slice(1);
const colors = ['red', 'green', 'blue', 'white', 'cyan', 'magenta', 'yellow'];

function capability(p: Personality, c: Channel, slot: number) {
  if (c.role === 'dimmer') return { type: 'Intensity' };
  if (colors.includes(c.role)) return { type: 'ColorIntensity', color: title(c.role) };
  if (c.role === 'focus') return { type: 'Focus', distanceStart: 'near', distanceEnd: 'far' };
  if (c.role === 'pan' || c.role === 'tilt' || c.role === 'zoom') {
    const span = c.role === 'pan' ? p.panRange : p.tiltRange;
    if (c.role === 'zoom' && !c.range) return { type: 'Zoom', angleStart: 'narrow', angleEnd: 'wide' };
    const [from, to] = c.range?.slice(2) ?? [-span / 2, span / 2];
    if (from >= to)
      throw Error('Reversed travel at slot ' + slot + '. Use Save mode to retain its direction.');
    return { type: title(c.role), angleStart: from + 'deg', angleEnd: to + 'deg' };
  }
  throw Error(
    'Slot ' + slot + ' (' + c.role + ') needs a richer mapping. Use Save mode to keep all channel functions.',
  );
}

/** Single-mode interchange. Verify the exact byte ownership before offering a file. */
export function exportOflMode(p: Personality, date = new Date()) {
  validatePersonality(p);
  checkSavedLightingMode(p);
  if (/mode|Mode/.test(p.mode))
    throw Error('OFL disallows “mode” in mode names. Rename the mode before export.');
  const availableChannels: Record<string, unknown> = {};
  const templateChannels: Record<string, unknown> = {};
  const channels: (string | null)[] = p.channels.map(() => null);
  const key = (c: Channel) => title(c.role) + (c.cell ? ' $pixelKey' : '');
  p.channels.forEach((c, i) => {
    if (c.role === 'off' || c.role.endsWith('Fine')) return;
    const name = key(c);
    const table = c.cell ? templateChannels : availableChannels;
    const fine = p.channels.findIndex((f) => f.role === c.role + 'Fine' && c.cell === f.cell);
    const def = {
      name: c.cell ? name : c.name,
      ...(fine < 0 ? {} : { fineChannelAliases: [name + ' fine'] }),
      capability: capability(p, c, i + 1),
    };
    if (table[name] && JSON.stringify(table[name]) !== JSON.stringify(def))
      throw Error('Mixed pixel resolutions require separate templates. Use Save mode.');
    table[name] = def;
    const resolved = name.replace('$pixelKey', String(c.cell));
    channels[i] = resolved;
    if (fine >= 0) channels[fine] = resolved + ' fine';
  });
  const matrix = !!Object.keys(templateChannels).length;
  const available = !!Object.keys(availableChannels).length;
  if (!matrix && !available) throw Error('Map a supported channel before exporting OFL.');
  const day = date.toISOString().slice(0, 10);
  const category = matrix
    ? 'Pixel Bar'
    : availableChannels.Pan && availableChannels.Tilt
      ? 'Moving Head'
      : p.channels.some((c) => colors.includes(c.role))
        ? 'Color Changer'
        : availableChannels.Dimmer
          ? 'Dimmer'
          : 'Other';
  const json = JSON.stringify(
    {
      $schema: schema,
      name: p.name,
      categories: [category],
      meta: { authors: ['Open Ambilight'], createDate: day, lastModifyDate: day },
      comment:
        'Studio planning export · ' +
        p.manufacturer +
        ' · ' +
        p.mode +
        '. Verify against the manufacturer chart before use.',
      ...(matrix ? { matrix: { pixelCount: [p.cells, 1, 1] }, templateChannels } : {}),
      ...(available ? { availableChannels } : {}),
      modes: [{ name: p.mode, channels }],
    },
    null,
    2,
  );
  const [read] = importOfl(json, p.manufacturer);
  validatePersonality(read);
  if (
    read.cells !== p.cells ||
    read.channels.length !== p.channels.length ||
    read.channels.some((r, i) => {
      const c = p.channels[i];
      return (
        c.role !== r.role ||
        c.cell !== r.cell ||
        (c.role === 'zoom' && JSON.stringify(c.range) !== JSON.stringify(r.range)) ||
        (c.role === 'pan' && p.panRange !== read.panRange) ||
        (c.role === 'tilt' && p.tiltRange !== read.tiltRange)
      );
    })
  )
    throw Error('The OFL round trip changed channel assignments or travel. Use Save mode.');
  return json;
}
