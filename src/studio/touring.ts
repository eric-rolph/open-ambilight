/** Local chart references. A show stores a copy and its ID, never source URLs or ranges. */
import { vl3600, vl3600Chart } from './vl3600';
import { nativeSlots } from './nativeFrame';
import type { Channel, ChannelRole, Personality } from './personalities';
import { commercialTouringCatalog } from './touringCommercial';

export interface Chart {
  url: string;
  manual: string;
  note: string;
  /** Approximate beam angles at DMX zero and full, in wire order. */
  beam?: readonly [number, number];
  stripOptic?: 'hybrid' | 'batten' | 'tungsten';
  /** Console preview displays only documented steady-open ranges. */
  open?: (value: number) => boolean;
  /** Stationary optics keyed by name and permitted wire byte. */
  options?: Record<string, Record<number, string>>;
}
const amount = { 0: 'Off', 64: '25%', 128: '50%', 191: '75%', 255: '100%' };
const iris = { 0: 'Full diameter', 48: '¼ travel', 96: '½ travel', 143: '¾ travel', 191: 'Minimum diameter' };
const rivale: Chart = {
  url: 'https://www.ayrton.eu/wp-content/uploads/2024/04/Rivale-Profile-DMX-chart_V117.pdf',
  manual: 'https://www.ayrton.eu/wp-content/uploads/2024/04/RivaleProfile_Web_EN_Alu.pdf',
  note: 'V117 · Select 540° pan and 270° tilt. Zoom uses 4–52°. Use Tracking → Wheels for gobo position and rotation. Use Prisms for independent split and rotation.',
  beam: [4, 52],
  open: (n) => (n >= 11 && n <= 20) || (n >= 118 && n <= 126) || (n >= 181 && n <= 191) || n >= 246,
  options: {
    'Color wheel': {
      0: 'Open',
      5: '¼ CTB',
      9: 'Magenta',
      13: 'Congo blue',
      17: 'Green',
      21: 'Orange',
      25: 'Blue',
      29: 'Red',
    },
    'Fixed gobo': {
      0: 'Open',
      14: '1 · Tunnel',
      24: '2 · Smoke rings',
      34: '3 · Fireworks',
      44: '4 · Abstract square',
      54: '5 · Iron filings',
      64: '6 · Lost in the brain',
      74: '7 · Deep forest',
      84: '8 · Tree bark',
      94: '9 · Mirror ball',
    },
    'Indexed gobo': {
      0: 'Open', 14: '1 · Dot line', 24: '2 · Star field', 34: '3 · Nested triangle',
      44: '4 · Infinite stairs', 54: '5 · Bread stix', 64: '6 · Circle of squares', 74: '7 · Nested rings',
    },
    'Prism 1': { 0: 'Open', 192: 'Circular · 5 facets' },
    'Prism 2': { 0: 'Open', 192: 'Linear · 4 facets' },
    Iris: iris,
    CTO: amount,
    'Frost 1': amount,
    'Frost 2': amount,
  },
};
const lucius: Chart = {
  url: 'https://assets.centryngroup.com/dl/files/ElationProteusLucius_DMXTraits.pdf',
  manual: 'https://assets.centryngroup.com/dl/files/PRL546__DL__008.pdf',
  note: 'Select 540° pan and verify 250° tilt. Zoom uses 5.5–50°. Tracking → Wheels controls both rotating gobos. Prisms controls both drives and the 16 circular prism macros.',
  beam: [5.5, 50],
  open: (n) => n % 64 >= 32,
  options: {
    'Color wheel': { 0: 'Open', 19: 'Red', 43: 'Green', 67: 'High CRI', 91: 'Orange', 115: 'Medium blue' },
    'Fixed gobo': {
      0: 'Open',
      14: 'Gobo 1',
      24: 'Gobo 2',
      34: 'Gobo 3',
      44: 'Gobo 4',
      54: 'Gobo 5',
      64: 'Gobo 6',
      74: 'Gobo 7',
    },
    'Indexed gobo': { 0: 'Open', 14: 'Gobo 1', 24: 'Gobo 2', 34: 'Gobo 3', 44: 'Gobo 4', 54: 'Gobo 5', 64: 'Gobo 6' },
    'Rotating gobo 2': { 0: 'Open', 14: 'Gobo 1', 24: 'Gobo 2', 34: 'Gobo 3', 44: 'Gobo 4', 54: 'Gobo 5', 64: 'Gobo 6', 74: 'Gobo 7' },
    Prism: { 0: 'Open', 96: 'Circular · 4 facets' },
    'Linear prism': { 0: 'Open', 160: 'Linear · 4 facets' },
    Iris: iris,
    CTO: amount,
    'Frost 1': amount,
    'Frost 2': amount,
  },
};
const rogue: Chart = {
  url: 'https://chauvetprofessional.com/wp-content/uploads/2019/10/Rogue_R2X_Wash_DMX_Chart_Rev5.pdf',
  manual: 'https://chauvetprofessional.com/wp-content/uploads/pdf/en/ROGUER2XWASH.pdf',
  note: 'DMX chart rev. 5 · Select 540° pan and 230° tilt. Single RGBW wash with zoom scaled to the 7.3–35.2° beam range.',
  beam: [7.3, 35.2],
  open: (n) => (n >= 20 && n <= 24) || (n >= 65 && n <= 229 && n % 20 >= 5 && n % 20 <= 9) || n >= 245,
};
const strike: Chart = {
  url: 'https://chauvetprofessional.com/wp-content/uploads/2021/02/STRIKE_Array_4_DMX_Chart_Rev3.pdf',
  manual: 'https://chauvetprofessional.com/product/strike-array-4/',
  note: 'DMX chart rev. 3 · Stage lighting only. Each white output uses the brightest RGB component of its cell.',
};

const glp = (highResolution: boolean): Chart => ({
  url:
    'https://glp.de/files/products/impression-x4-bar-20-product-data/impression_X4_Bar_20_User_Manual_v1.8_EN.pdf#page=' +
    (highResolution ? 26 : 23),
  manual: 'https://glp.de/en/products/discontinued/impression-x4-bar-20-en',
  note: 'Manual v1.8 · Verify tilt direction and pixel order. Use normal zoom (50° to 7°). On upright bars, +90° roll maps positive tilt to audience right. Check mounting before use.',
  beam: [50, 7],
  stripOptic: 'batten',
  open: (n) => n >= 240,
});
const ch = (name: string, role: ChannelRole = 'off'): Channel => ({ name, role });
const optic = (name: string, value = 0, role: ChannelRole = 'optic'): Channel => ({ name, role, value });
const shutter = (value: number): Channel => ({ name: 'Steady open', role: 'fixed', value });
const axes = () => [
  ch('Pan', 'pan'),
  ch('Pan fine', 'panFine'),
  ch('Tilt', 'tilt'),
  ch('Tilt fine', 'tiltFine'),
];
const intensity = () => [ch('Dimmer', 'dimmer'), ch('Dimmer fine', 'dimmerFine')];

function profile(product: 'lucius' | 'rivale', extended: boolean, legacy = false, originalBlades = legacy, fineIris = !originalBlades): Personality {
  const indexed = (oldName: string) => legacy ? ch(oldName) : optic('Indexed gobo', 0, 'gobo');
  const insert = (name: string) => legacy ? ch(name) : optic(name);
  const fine = (name: string, role: ChannelRole = 'off') => (extended ? [ch(name + ' fine', role)] : []);
  // Only current extended profiles own the low byte. Earlier patched modes
  // explicitly reserve this slot, including the first native blade revision.
  const irisTrim = extended && fineIris ? [optic('Iris fine')] : fine('Iris');
  const blades = ['1A', '1B', '2A', '2B', '3A', '3B', '4A', '4B'].flatMap((id) => [
    ch('Blade ' + id),
    ...fine('Blade ' + id),
  ]);
  const colors = [
    ch('Cyan', 'cyan'),
    ...fine('Cyan', 'cyanFine'),
    ch('Magenta', 'magenta'),
    ...fine('Magenta', 'magentaFine'),
    ch('Yellow', 'yellow'),
    ...fine('Yellow', 'yellowFine'),
    optic('CTO'),
    ...fine('CTO'),
  ];
  const focus = [ch('Focus', 'focus'), ch('Focus fine', 'focusFine')];
  const zoom = [ch('Zoom', 'zoom'), ch('Zoom fine', 'zoomFine')];
  const autofocus = extended ? [ch('Autofocus'), ch('Autofocus fine')] : [];
  if (product === 'rivale')
    return {
      catalog: extended ? 'rivale-65' : 'rivale-42',
      manufacturer: 'Ayrton',
      name: 'Rivale Profile',
      mode: extended ? 'Extended 65 ch · V117' : 'Standard 42 ch · V117',
      cells: 1,
      panRange: 540,
      tiltRange: 270,
      channels: [
        ...axes(),
        ...(extended ? [ch('Pan / tilt speed')] : []),
        ch('Pan rotation'),
        ch('Tilt rotation'),
        shutter(15),
        ...intensity(),
        ...zoom,
        ...focus,
        ...autofocus,
        optic('Color wheel', 0, 'wheel'),
        ch('Color wheel fine'),
        ...colors,
        ch('CTP'),
        ...fine('CTP'),
        ...(extended ? [ch('Reserved'), ch('Reserved'), ch('Reserved')] : []),
        indexed('Rotating gobo'),
        ch('Gobo index', legacy ? 'off' : 'goboMotion'),
        ch('Gobo index fine', legacy ? 'off' : 'goboMotionFine'),
        optic('Fixed gobo', 0, 'gobo'),
        ch('Animation wheel'),
        optic('Iris'),
        ...irisTrim,
        insert('Prism 1'),
        ch('Index 1'),
        ...fine('Index 1'),
        insert('Prism 2'),
        ch('Index 2'),
        ...fine('Index 2'),
        optic('Frost 1'),
        optic('Frost 2'),
        ...(originalBlades ? [...blades, optic('Frame parallel', 128), ...fine('Frame rotation')] : nativeSlots(extended)),
        ch('Control'),
      ],
    };
  return {
    catalog: extended ? 'lucius-68' : 'lucius-43',
    manufacturer: 'Elation',
    name: 'Proteus Lucius',
    mode: extended ? 'Extended 68 ch' : 'Standard 43 ch',
    cells: 1,
    panRange: 540,
    tiltRange: 250,
    channels: [
      ...axes(),
      ...colors,
      optic('Color wheel', 0, 'wheel'),
      ...fine('Color wheel'),
      indexed('Rotating gobo 1'),
      ch('Index 1', legacy ? 'off' : 'goboMotion'),
      ch('Index 1 fine', legacy ? 'off' : 'goboMotionFine'),
      insert('Rotating gobo 2'),
      ch('Index 2'),
      ch('Index 2 fine'),
      optic('Fixed gobo', 0, 'gobo'),
      ...fine('Fixed gobo'),
      insert('Prism'),
      ch('Prism index'),
      ...fine('Prism index'),
      insert('Linear prism'),
      ch('Linear index'),
      ...fine('Linear index'),
      ...focus,
      ...zoom,
      ...autofocus,
      shutter(50),
      ...intensity(),
      ch('Dimmer mode'),
      optic('Iris'),
      ...irisTrim,
      optic('Frost 1'),
      optic('Frost 2'),
      ch('Animation wheel'),
      ch('Animation index'),
      ...(extended ? [ch('CMY speed'), ch('Color macros')] : []),
      ...(originalBlades ? [...blades, optic('Frame parallel', 127), ...fine('Frame rotation')] : nativeSlots(extended)),
      ...(extended ? [ch('Framing speed'), ch('Framing macros'), ch('Pan / tilt speed')] : []),
      ch('Control'),
    ],
  };
}

const wash: Personality = {
  catalog: 'rogue-r2x-wash-15',
  manufacturer: 'CHAUVET Professional',
  name: 'Rogue R2X Wash',
  mode: '15CH',
  cells: 1,
  panRange: 540,
  tiltRange: 230,
  channels: [
    ...axes(),
    ch('Pan / tilt speed'),
    ...intensity(),
    shutter(22),
    ch('Red', 'red'),
    ch('Green', 'green'),
    ch('Blue', 'blue'),
    ch('White', 'white'),
    ch('Color presets'),
    ch('Zoom', 'zoom'),
    ch('Control'),
  ],
};
// Rev. 5. MS puts the common controls before the emitter block. Swapping
// these layouts on the same footprint can put color data on Control.
function registerWash(width: 17 | 22 | 23 | 33 | 54 | 55 | 56, ms = false) {
  const cells = width >= 33 ? 5 : 1;
  const fine = width !== 17 && width !== 33;
  const ctc = width === 23 || width === 55;
  const pixels: Channel[] = [];
  for (let i = 1; i <= cells; i++) {
    const zone = cells === 1 ? {} : { cell: i };
    for (const role of ['red', 'green', 'blue', 'white'] as const) {
      const name = (cells === 1 ? '' : 'Zone ' + i + ' ') + role;
      pixels.push({ ...ch(name, role), ...zone });
      if (fine) pixels.push({ ...ch(name + ' fine', `${role}Fine`), ...zone });
    }
  }
  const controls = [
    ch('Color presets'), ch('Zone selection'), ch('Programs'), ch('Program speed'),
    ...(width === 56 ? [ch('Movement macros'), ch('Movement macro speed')] : []),
    ch('Zoom', 'zoom'), ch('Control'),
  ];
  register({
    ...wash,
    catalog: 'rogue-r2x-wash-' + width + (ms ? '-ms' : ''),
    mode: width + 'CH' + (ms ? ' MS' : ''),
    cells,
    channels: [
      ...axes(), ch('Pan / tilt speed'), ...(fine ? intensity() : [ch('Dimmer', 'dimmer')]),
      shutter(22), ...(ctc ? [optic('CTC', 96)] : []),
      ...(ms ? [...controls, ...pixels] : [...pixels, ...controls]),
    ],
  }, {
    ...rogue,
    note: 'Rev. 5 · 540° pan, 230° tilt. ' +
      (cells === 5 ? 'Five RGBW zones in DMX order. ' : 'One RGBW mix. ') +
      (width === 33 || width === 54 ? 'Verify ' + (ms ? 'MS' : 'standard') + ' control order. ' : '') +
      (ctc ? 'Color temperature values are nominal. ' : '') + 'Internal programs disabled.',
    options: ctc ? { CTC: {
      0: '2800 K', 14: '3200 K', 60: '4500 K', 96: '5500 K', 131: '6500 K', 255: '10000 K',
    } } : undefined,
  });
}
const array = (cells: 1 | 4): Personality => ({
  catalog: 'strike-array-4-' + cells,
  manufacturer: 'CHAUVET Professional',
  name: 'STRIKE Array 4',
  mode: cells + ' Ch',
  cells,
  panRange: 1,
  tiltRange: 1,
  channels:
    cells === 1
      ? [ch('Dimmer', 'dimmer')]
      : [1, 2, 3, 4].map((cell) => ({ name: 'White ' + cell, role: 'dimmer', cell })),
});

function x4Bar(highResolution: boolean): Personality {
  const cells = Array.from({ length: 20 }, (_, i) => {
    const cell = i + 1;
    return (['red', 'green', 'blue', 'white'] as const).map((role) => ({
      name: 'Cell ' + cell + ' ' + role,
      role,
      cell,
    }));
  });
  return {
    catalog: highResolution ? 'x4-bar-20-89' : 'x4-bar-20-88',
    manufacturer: 'GLP',
    name: 'impression X4 Bar 20',
    mode: highResolution ? 'SPixH 89 ch' : 'SPix 88 ch',
    cells: 20,
    panRange: 1,
    tiltRange: 210,
    channels: [
      ch('Tilt', 'tilt'),
      ch('Tilt fine', 'tiltFine'),
      shutter(255),
      ...(highResolution ? intensity() : [ch('Dimmer', 'dimmer')]),
      ch('CTO'),
      ch('Special'),
      ch('Crossfade'),
      ch('Zoom', 'zoom'),
      ...cells.flat(),
    ],
  };
}
const catalog = new Map<string, { template: Personality; chart: Chart }>();
const previous = new Map<string, { template: Personality; chart: Chart }>();
const noBlades = new Map<string, { template: Personality; chart: Chart }>();
const coarseIris = new Map<string, { template: Personality; chart: Chart }>();
function registerOld(template: Personality, chart: Chart) {
  noBlades.set(template.catalog!, {template, chart: {...chart,
    note: 'Legacy map · Reapply the current factory mode to enable native blade motors.'}});
}
for (const extended of [false,true]) registerOld(vl3600(extended, true), vl3600Chart);
for (const product of ['rivale', 'lucius'] as const) for (const extended of [false, true]) {
  const template = profile(product, extended, true);
  const chart = product === 'rivale' ? rivale : lucius;
  registerOld(profile(product, extended, false, true), chart);
  if (extended) coarseIris.set(template.catalog!, {
    template: profile(product, true, false, false, false),
    chart: { ...chart, note: 'Legacy iris · Reapply the current factory mode to use fine aperture travel.' },
  });
  const options = Object.fromEntries(Object.entries(chart.options!).filter(([name]) =>
    template.channels.some(ch => ch.name === name && ch.role !== 'off')));
  previous.set(template.catalog!, { template, chart: { ...chart, options,
    note: 'Legacy optics · Reapply the current factory mode to enable the indexed wheel and prisms.' } });
}
function reference(mode: Personality) {
  if (!mode.catalog) return;
  const old = previous.get(mode.catalog);
  if (old && !mode.channels.some(c => c?.name === 'Indexed gobo')) return old;
  if (noBlades.has(mode.catalog) && !mode.channels.some(c => c?.role === 'nativeMotor')) return noBlades.get(mode.catalog);
  if (coarseIris.has(mode.catalog) && mode.channels.some(c => c?.name === 'Iris fine' && c.role === 'off'))
    return coarseIris.get(mode.catalog);
  return catalog.get(mode.catalog);
}
function register(template: Personality, chart: Chart) {
  catalog.set(template.catalog!, { template, chart });
}
register(profile('lucius', false), lucius);
register(profile('lucius', true), lucius);
register(profile('rivale', false), rivale);
register(profile('rivale', true), rivale);
register(wash, rogue);
register(array(1), strike);
register(array(4), { ...strike, stripOptic: 'hybrid' });
register(x4Bar(false), glp(false));
register(x4Bar(true), glp(true));
// GLP JDC1, Channel Index v4.0 pp. 33–36. Easy has no Plate shutter.
// Keep the central Beam dark and its entire control block inactive.
register(
  {
    catalog: 'jdc1-easy-11',
    manufacturer: 'GLP',
    name: 'JDC1',
    mode: 'Mode 6 · Easy 11 ch',
    cells: 1,
    panRange: 1,
    tiltRange: 185,
    channels: [
      ch('Tilt', 'tilt'),
      ch('Tilt fine', 'tiltFine'),
      ch('Beam intensity'),
      ch('Beam duration'),
      ch('Beam rate'),
      ch('Beam shutter'),
      ch('Special / control'),
      ch('Plates red', 'red'),
      ch('Plates green', 'green'),
      ch('Plates blue', 'blue'),
      ch('Plates white', 'white'),
    ],
  },
  {
    url: 'https://glp.de/files/products/jdc1-product-data/JDC1_DMX_Channel_Index_EN_V.4.0_Rev.20191023.pdf#page=33',
    manual: 'https://glp.de/files/products/jdc1-product-data/GLP_JDC1_User_Manual_EN_Rev20240830-01.pdf#page=60',
    note: 'Mode 6 Easy only · Both RGBW plates share one color. Verify 185° tilt travel and direction. The center beam stays off. Check that Dimmer Flash is disabled on the unit.',
    stripOptic: 'hybrid',
  },
);

register(vl3600(false), vl3600Chart);
register(vl3600(true), vl3600Chart);
for (const width of [17, 22, 23, 33, 54, 55, 56] as const) {
  registerWash(width);
  if (width === 33 || width === 54) registerWash(width, true);
}
for (const entry of commercialTouringCatalog) {
  register(entry.template, entry.chart);
}

export function touringModes(): Personality[] {
  return Array.from(catalog.values(), ({ template }) => structuredClone(template));
}
export function touringChart(mode: Personality) {
  return reference(mode)?.chart;
}
const genericBeam = [2, 60] as const;
// Most revisions only change channel assignments. Resolve common lens limits
// once per factory ID, retaining full revision lookup for differing optics.
// Never cache the channel map of a mutable editor draft.
const commonBeam = new Map<string, readonly [number, number]>();
for (const [id, { chart }] of catalog) {
  const beam = chart.beam ?? genericBeam;
  if ([previous, noBlades, coarseIris].every(bank => {
    const variant = bank.get(id);
    if (!variant) return true;
    const range = variant.chart.beam ?? genericBeam;
    return range[0] === beam[0] && range[1] === beam[1];
  })) commonBeam.set(id, beam);
}
export function zoomRange(mode: Personality): readonly [number, number] {
  if (mode.catalog) return commonBeam.get(mode.catalog) ?? touringChart(mode)?.beam ?? genericBeam;
  const range = mode.channels.find((ch) => ch.role === 'zoom')?.range;
  return range ? [range[2], range[3]] : genericBeam;
}

/** Compare a saved mode with the independent reference, including every muted slot. */
export function checkTouring(mode: Personality) {
  if (mode.catalog === undefined) return;
  const entry = reference(mode);
  if (!entry) throw Error('Unknown factory mode. Choose a fixture profile again.');
  const { template, chart } = entry;
  if (
    mode.manufacturer !== template.manufacturer ||
    mode.name !== template.name ||
    mode.mode !== template.mode ||
    mode.panRange !== template.panRange ||
    mode.tiltRange !== template.tiltRange ||
    mode.cells !== template.cells ||
    mode.channels.length !== template.channels.length
  )
    throw Error('Factory profile changed. Choose the original mode again.');
  template.channels.forEach((expected, i) => {
    const actual = mode.channels[i];
    const values = chart.options?.[expected.name];
    const valid = values
      ? actual.value !== undefined && Object.hasOwn(values, actual.value)
      : actual.value === expected.value;
    if (
      actual.name !== expected.name ||
      actual.role !== expected.role ||
      actual.cell !== expected.cell ||
      !valid
    )
      throw Error('Factory assignment changed at slot ' + (i + 1) + '. Choose a documented setting.');
  });
}
