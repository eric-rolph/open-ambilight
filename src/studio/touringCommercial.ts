/**
 * Extended commercial headline touring fixture catalog derived from our 32-show
 * Red Rocks & peer-venue parity audit (GLP JDC1 SPix/Normal, CHAUVET Color STRIKE M,
 * Ayrton Cobra, Robe MegaPointe / Spiider / Tetra2, Martin MAC Aura PXL / Atomic 3000 LED,
 * GLP impression X5 Bar 1000, Astera Titan Tube FP1, Molefay 4/8-Lite, Portman P1).
 *
 * Every mode carries an independent 512-slot wire verification vector in touringVectors.ts.
 */
import type { Channel, ChannelRole, Personality } from './personalities';
import type { Chart } from './touring';

const ch = (name: string, role: ChannelRole = 'off'): Channel => ({ name, role });
const optic = (name: string, value = 0, role: ChannelRole = 'optic'): Channel => ({ name, role, value });
const strobe = (
  name: string,
  value: number,
  range: [number, number, number, number],
): Channel => ({ name, role: 'strobe', value, range });
const axes = () => [
  ch('Pan', 'pan'),
  ch('Pan fine', 'panFine'),
  ch('Tilt', 'tilt'),
  ch('Tilt fine', 'tiltFine'),
];
const intensity = () => [ch('Dimmer', 'dimmer'), ch('Dimmer fine', 'dimmerFine')];
const amount = { 0: 'Off', 64: '25%', 128: '50%', 191: '75%', 255: '100%' };

function rgbwCells(count: number, startCell = 1, label = 'Cell'): Channel[] {
  const out: Channel[] = [];
  for (let i = 0; i < count; i++) {
    const cell = startCell + i;
    for (const role of ['red', 'green', 'blue', 'white'] as const) {
      out.push({ name: `${label} ${i + 1} ${role}`, role, cell });
    }
  }
  return out;
}

function rgbCells(count: number, startCell = 1, label = 'Cell'): Channel[] {
  const out: Channel[] = [];
  for (let i = 0; i < count; i++) {
    const cell = startCell + i;
    for (const role of ['red', 'green', 'blue'] as const) {
      out.push({ name: `${label} ${i + 1} ${role}`, role, cell });
    }
  }
  return out;
}

function dimmerCells(count: number, startCell = 1, label = 'Beam'): Channel[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `${label} ${i + 1}`,
    role: 'dimmer' as const,
    cell: startCell + i,
  }));
}

export const commercialTouringCatalog: Array<{ template: Personality; chart: Chart }> = [
  // 1. GLP JDC1 · Mode 1 Normal 23 ch (RGBW plates + central white strobe beam + 185° tilt)
  {
    template: {
      catalog: 'jdc1-normal-23',
      manufacturer: 'GLP',
      name: 'JDC1',
      mode: 'Mode 1 · Normal 23 ch',
      cells: 1,
      panRange: 1,
      tiltRange: 185,
      channels: [
        ch('Tilt', 'tilt'),
        ch('Tilt fine', 'tiltFine'),
        ch('Plates intensity', 'dimmer'),
        ch('Plates duration', 'strobeDuration'),
        strobe('Plates strobe', 255, [10, 250, 0.5, 25]),
        ch('Plates shutter'),
        ch('Beam intensity', 'beamDimmer'),
        ch('Beam duration'),
        ch('Beam rate'),
        ch('Beam shutter'),
        ch('Control'),
        ch('Plates red', 'red'),
        ch('Plates green', 'green'),
        ch('Plates blue', 'blue'),
        ch('Plates white', 'white'),
        ch('Plate FX 1'),
        ch('Plate FX 2'),
        ch('Plate FX 3'),
        ch('Beam FX 1'),
        ch('Beam FX 2'),
        ch('Beam FX 3'),
        ch('Sync FX'),
        ch('Special'),
      ],
    },
    chart: {
      url: 'https://glp.de/files/products/jdc1-product-data/JDC1_DMX_Channel_Index_EN_V.4.0_Rev.20191023.pdf#page=8',
      manual: 'https://glp.de/files/products/jdc1-product-data/GLP_JDC1_User_Manual_EN_Rev20240830-01.pdf',
      note: 'Mode 1 Normal · 185° tilt, grouped RGBW wash plates with strobe control and independent central white strobe tube.',
      stripOptic: 'hybrid',
      open: (n) => n === 0 || n >= 250,
    },
  },

  // 2. GLP JDC1 · Mode 3 SPix Pro 68 ch (12 RGBW plate cells + 12 white beam cells = 24 cells)
  {
    template: {
      catalog: 'jdc1-spix-68',
      manufacturer: 'GLP',
      name: 'JDC1',
      mode: 'Mode 3 · SPix Pro 68 ch',
      cells: 24,
      panRange: 1,
      tiltRange: 185,
      channels: [
        ch('Tilt', 'tilt'),
        ch('Tilt fine', 'tiltFine'),
        ch('Control'),
        ch('Plates master', 'dimmer'),
        ch('Beam master', 'beamDimmer'),
        strobe('Strobe rate', 255, [10, 250, 0.5, 25]),
        ch('Strobe duration', 'strobeDuration'),
        ch('Special'),
        ...rgbwCells(12, 1, 'Plate'),
        ...dimmerCells(12, 13, 'Tube'),
      ],
    },
    chart: {
      url: 'https://glp.de/files/products/jdc1-product-data/JDC1_DMX_Channel_Index_EN_V.4.0_Rev.20191023.pdf#page=17',
      manual: 'https://glp.de/files/products/jdc1-product-data/GLP_JDC1_User_Manual_EN_Rev20240830-01.pdf',
      note: 'Mode 3 SPix Pro · 12 independent RGBW plate zones (cells 1–12), 12 white strobe tube segments (cells 13–24), 185° tilt and hardware strobe.',
      stripOptic: 'hybrid',
      open: (n) => n >= 250,
    },
  },

  // 3. CHAUVET Professional Color STRIKE M · 30CH
  {
    template: {
      catalog: 'color-strike-m-30',
      manufacturer: 'CHAUVET Professional',
      name: 'Color STRIKE M',
      mode: '30CH',
      cells: 1,
      panRange: 1,
      tiltRange: 180,
      channels: [
        ch('Tilt', 'tilt'),
        ch('Tilt fine', 'tiltFine'),
        ch('Tilt speed'),
        ...intensity(),
        strobe('Plate strobe', 255, [6, 250, 1, 25]),
        ch('Red', 'red'),
        ch('Red fine', 'redFine'),
        ch('Green', 'green'),
        ch('Green fine', 'greenFine'),
        ch('Blue', 'blue'),
        ch('Blue fine', 'blueFine'),
        ch('Beam intensity', 'beamDimmer'),
        ch('Beam intensity fine'),
        ch('Beam strobe'),
        ch('Beam duration', 'strobeDuration'),
        ch('Plate macro'),
        ch('Plate macro speed'),
        ch('Beam macro'),
        ch('Beam macro speed'),
        ch('Color macros'),
        ch('CTC'),
        ch('Dimmer speed'),
        ch('Plate FX 1'),
        ch('Plate FX 2'),
        ch('Beam FX 1'),
        ch('Beam FX 2'),
        ch('Master sync'),
        ch('Reserved'),
        ch('Control'),
      ],
    },
    chart: {
      url: 'https://www.chauvetprofessional.com/wp-content/uploads/2021/05/Color_STRIKE_M_DMX_Chart_Rev4.pdf',
      manual: 'https://www.chauvetprofessional.com/products/color-strike-m/',
      note: '30CH · 180° tilt, 16-bit RGB wash plates, hardware strobe and independent white center strobe tubes.',
      stripOptic: 'hybrid',
      open: (n) => n >= 251,
    },
  },

  // 4. CHAUVET Professional Color STRIKE M · 74CH (14 RGB plates + 14 white strobe beams = 28 cells)
  {
    template: {
      catalog: 'color-strike-m-74',
      manufacturer: 'CHAUVET Professional',
      name: 'Color STRIKE M',
      mode: '74CH',
      cells: 28,
      panRange: 1,
      tiltRange: 180,
      channels: [
        ch('Tilt', 'tilt'),
        ch('Tilt fine', 'tiltFine'),
        ch('Tilt speed'),
        ch('Plate dimmer', 'dimmer'),
        strobe('Plate strobe', 255, [6, 250, 1, 25]),
        ...rgbCells(14, 1, 'Plate'),
        ch('Beam dimmer', 'beamDimmer'),
        ch('Beam strobe'),
        ch('Beam duration', 'strobeDuration'),
        ...dimmerCells(14, 15, 'Tube'),
        ch('Plate macro'),
        ch('Plate macro speed'),
        ch('Beam macro'),
        ch('Beam macro speed'),
        ch('Color macros'),
        ch('CTC'),
        ch('Dimmer speed'),
        ch('Master sync'),
        ch('Reserved'),
        ch('Control'),
      ],
    },
    chart: {
      url: 'https://www.chauvetprofessional.com/wp-content/uploads/2021/05/Color_STRIKE_M_DMX_Chart_Rev4.pdf',
      manual: 'https://www.chauvetprofessional.com/products/color-strike-m/',
      note: '74CH · 14 independent RGB plate zones (cells 1–14), 14 white strobe beam segments (cells 15–28), 180° tilt and strobe rate/duration.',
      stripOptic: 'hybrid',
      open: (n) => n >= 251,
    },
  },

  // 5. Ayrton Cobra · Standard 39 ch (0.6°–23° laser-phosphor beam + continuous infinite 360° pan/tilt)
  {
    template: {
      catalog: 'ayrton-cobra-39',
      manufacturer: 'Ayrton',
      name: 'Cobra',
      mode: 'Standard 39 ch',
      cells: 1,
      panRange: 540,
      tiltRange: 270,
      channels: [
        ...axes(),
        ch('Pan / tilt speed'),
        ch('Pan rotation', 'panSpin'),
        ch('Tilt rotation', 'tiltSpin'),
        strobe('Strobe', 15, [21, 95, 1, 25]),
        ...intensity(),
        ch('Zoom', 'zoom'),
        ch('Zoom fine', 'zoomFine'),
        ch('Focus', 'focus'),
        ch('Focus fine', 'focusFine'),
        optic('Color wheel', 0, 'wheel'),
        ch('Cyan', 'cyan'),
        ch('Cyan fine', 'cyanFine'),
        ch('Magenta', 'magenta'),
        ch('Magenta fine', 'magentaFine'),
        ch('Yellow', 'yellow'),
        ch('Yellow fine', 'yellowFine'),
        optic('CTO'),
        optic('Fixed gobo', 0, 'gobo'),
        optic('Rotating gobo', 0, 'gobo'),
        ch('Gobo index'),
        ch('Gobo index fine'),
        optic('Prism 1'),
        ch('Prism 1 index'),
        optic('Prism 2'),
        ch('Prism 2 index'),
        optic('Frost 1'),
        optic('Frost 2'),
        ch('Animation wheel'),
        ch('Color macros'),
        ch('Dimmer curve'),
        ch('CRI filter'),
        ch('Reserved 1'),
        ch('Reserved 2'),
        ch('Control'),
      ],
    },
    chart: {
      url: 'https://www.ayrton.eu/wp-content/uploads/2022/04/Cobra-DMX-chart.pdf',
      manual: 'https://www.ayrton.eu/produit/cobra/',
      note: 'Standard 39 ch · 0.6°–23° laser-phosphor razor beam, 16-bit CMY, continuous 360° pan/tilt spin and hardware strobe.',
      beam: [0.6, 23],
      open: (n) => (n >= 11 && n <= 20) || n >= 246,
      options: {
        'Color wheel': { 0: 'Open', 9: 'Red', 17: 'Deep blue', 25: 'Green', 33: 'Amber', 41: 'Magenta', 49: 'CTB' },
        'Fixed gobo': { 0: 'Open', 14: 'Pin spot', 24: 'Ring dots', 34: 'Star field', 44: 'Linear bars' },
        'Rotating gobo': { 0: 'Open', 14: 'Breakup 1', 24: 'Triangle', 34: 'Spiral', 44: 'Radial' },
        'Prism 1': { 0: 'Open', 192: 'Circular · 8 facets' },
        'Prism 2': { 0: 'Open', 192: 'Linear · 4 facets' },
        CTO: amount,
        'Frost 1': amount,
        'Frost 2': amount,
      },
    },
  },

  // 6. Robe MegaPointe · Mode 1 · 39 ch (1.8°–42° touring beam/spot/wash workhorse)
  {
    template: {
      catalog: 'robe-megapointe-39',
      manufacturer: 'Robe',
      name: 'MegaPointe',
      mode: 'Mode 1 · 39 ch',
      cells: 1,
      panRange: 540,
      tiltRange: 270,
      channels: [
        ...axes(),
        ch('Pan / tilt speed'),
        ch('Control'),
        optic('Color wheel', 0, 'wheel'),
        ch('Cyan', 'cyan'),
        ch('Magenta', 'magenta'),
        ch('Yellow', 'yellow'),
        optic('CTO'),
        optic('Static gobo', 0, 'gobo'),
        optic('Rotating gobo', 0, 'gobo'),
        ch('Gobo index'),
        ch('Gobo index fine'),
        ch('Beam shaper'),
        ch('Animation wheel'),
        ch('Animation rot'),
        optic('Prism 1'),
        ch('Prism 1 index'),
        optic('Prism 2'),
        ch('Prism 2 index'),
        optic('Frost'),
        ch('Zoom', 'zoom'),
        ch('Zoom fine', 'zoomFine'),
        ch('Focus', 'focus'),
        ch('Focus fine', 'focusFine'),
        ch('Autofocus'),
        strobe('Strobe', 32, [64, 95, 1, 20]),
        ...intensity(),
        ch('Color mix control'),
        ch('Color wheel fine'),
        ch('CMY macros'),
        ch('Effect wheel'),
        ch('Effect speed'),
        ch('Zoom mode'),
        ch('Dimmer curve'),
        ch('Power / reset'),
      ],
    },
    chart: {
      url: 'https://www.robe.cz/res/downloads/dmx_charts/DMX_charts_MegaPointe_v1.5.pdf',
      manual: 'https://www.robe.cz/megapointe',
      note: 'Mode 1 · 540° pan, 270° tilt, 1.8°–42° beam/spot/wash zoom, CMY, dual gobos, dual prisms, frost and strobe.',
      beam: [1.8, 42],
      open: (n) => (n >= 32 && n <= 63) || n >= 224,
      options: {
        'Color wheel': { 0: 'Open', 10: 'Deep red', 20: 'Deep blue', 30: 'Orange', 40: 'Green', 50: 'UV', 60: 'CTO' },
        'Static gobo': { 0: 'Open', 14: 'Beam reducer', 28: 'Dots', 42: 'Bars', 56: 'Breakup' },
        'Rotating gobo': { 0: 'Open', 14: 'Radial', 28: 'Petals', 42: 'Ring', 56: 'Triangles' },
        'Prism 1': { 0: 'Open', 96: 'Circular · 6 facets' },
        'Prism 2': { 0: 'Open', 160: 'Linear · 6 facets' },
        CTO: amount,
        Frost: amount,
      },
    },
  },

  // 7. Robe Spiider · Mode 1 · 27 ch (honeycomb multi-cell RGBW wash)
  {
    template: {
      catalog: 'robe-spiider-27',
      manufacturer: 'Robe',
      name: 'Spiider',
      mode: 'Mode 1 · 27 ch',
      cells: 1,
      panRange: 540,
      tiltRange: 230,
      channels: [
        ...axes(),
        ch('Pan / tilt speed'),
        ch('Control'),
        ch('Virtual color'),
        ch('Red', 'red'),
        ch('Red fine', 'redFine'),
        ch('Green', 'green'),
        ch('Green fine', 'greenFine'),
        ch('Blue', 'blue'),
        ch('Blue fine', 'blueFine'),
        ch('White', 'white'),
        ch('White fine', 'whiteFine'),
        optic('CTC'),
        ch('Color mix mode'),
        ch('Zoom', 'zoom'),
        ch('Zoom fine', 'zoomFine'),
        strobe('Strobe', 32, [64, 95, 1, 20]),
        ...intensity(),
        ch('Flower effect'),
        ch('Flower rot'),
        ch('Pattern'),
        ch('Pattern speed'),
        ch('Dimmer curve'),
      ],
    },
    chart: {
      url: 'https://www.robe.cz/res/downloads/dmx_charts/DMX_charts_Spiider.pdf',
      manual: 'https://www.robe.cz/spiider',
      note: 'Mode 1 · 540° pan, 230° tilt, 4°–50° honeycomb wash with 16-bit RGBW, CTC and hardware strobe.',
      beam: [4, 50],
      open: (n) => (n >= 32 && n <= 63) || n >= 224,
      options: {
        CTC: { 0: 'Off', 64: '3200 K', 128: '4500 K', 191: '5600 K', 255: '8000 K' },
      },
    },
  },

  // 8. Robe Spiider · Mode 4 · 49 ch (7 independent RGBW honeycomb zones)
  {
    template: {
      catalog: 'robe-spiider-49',
      manufacturer: 'Robe',
      name: 'Spiider',
      mode: 'Mode 4 · 49 ch',
      cells: 7,
      panRange: 540,
      tiltRange: 230,
      channels: [
        ...axes(),
        ch('Pan / tilt speed'),
        ch('Control'),
        ch('Virtual color'),
        optic('CTC'),
        ch('Zoom', 'zoom'),
        ch('Zoom fine', 'zoomFine'),
        strobe('Strobe', 32, [64, 95, 1, 20]),
        ...intensity(),
        ch('Flower effect'),
        ch('Flower rot'),
        ch('Pattern'),
        ch('Pattern speed'),
        ch('Pattern fade'),
        ch('Color mix mode'),
        ch('Dimmer curve'),
        ch('Reserved'),
        ...rgbwCells(7, 1, 'Zone'),
      ],
    },
    chart: {
      url: 'https://www.robe.cz/res/downloads/dmx_charts/DMX_charts_Spiider.pdf',
      manual: 'https://www.robe.cz/spiider',
      note: 'Mode 4 · 7 independent RGBW honeycomb zones (center + 6 outer sectors), 4°–50° zoom and hardware strobe.',
      beam: [4, 50],
      open: (n) => (n >= 32 && n <= 63) || n >= 224,
      options: {
        CTC: { 0: 'Off', 64: '3200 K', 128: '4500 K', 191: '5600 K', 255: '8000 K' },
      },
    },
  },

  // 9. Robe Tetra2 · Mode 4 · 92 ch (18-pixel linear moving zoom batten)
  {
    template: {
      catalog: 'robe-tetra2-92',
      manufacturer: 'Robe',
      name: 'Tetra2',
      mode: 'Mode 4 · 92 ch',
      cells: 18,
      panRange: 1,
      tiltRange: 205,
      channels: [
        ch('Tilt', 'tilt'),
        ch('Tilt fine', 'tiltFine'),
        ch('Tilt speed'),
        ch('Control'),
        ch('Zoom', 'zoom'),
        ch('Zoom fine', 'zoomFine'),
        strobe('Strobe', 32, [64, 95, 1, 20]),
        ...intensity(),
        ch('Virtual color'),
        ch('CTO'),
        ch('Flower 1'),
        ch('Flower 2'),
        ...rgbwCells(18, 1, 'Pixel'),
        ch('Pattern'),
        ch('Pattern speed'),
        ch('Pattern fade'),
        ch('Pixel strobe'),
        ch('Color mix'),
        ch('Dimmer curve'),
        ch('Reserved'),
      ],
    },
    chart: {
      url: 'https://www.robe.cz/res/downloads/dmx_charts/DMX_charts_Tetra2.pdf',
      manual: 'https://www.robe.cz/tetra2',
      note: 'Mode 4 · 18 independent RGBW pixels, 205° motorized tilt, 4°–45° zoom and strobe.',
      beam: [4, 45],
      stripOptic: 'batten',
      open: (n) => (n >= 32 && n <= 63) || n >= 224,
    },
  },

  // 10. Martin MAC Aura PXL · Compact 33 ch (Cell 1 main RGBW beam + Cell 2 Aura backlight)
  {
    template: {
      catalog: 'mac-aura-pxl-33',
      manufacturer: 'Martin',
      name: 'MAC Aura PXL',
      mode: 'Compact 33 ch',
      cells: 2,
      panRange: 540,
      tiltRange: 230,
      channels: [
        ...axes(),
        strobe('Strobe', 20, [50, 200, 1, 25]),
        ...intensity(),
        { name: 'Beam red', role: 'red', cell: 1 },
        { name: 'Beam green', role: 'green', cell: 1 },
        { name: 'Beam blue', role: 'blue', cell: 1 },
        { name: 'Beam white', role: 'white', cell: 1 },
        optic('CTC'),
        ch('Zoom', 'zoom'),
        ch('Zoom fine', 'zoomFine'),
        { name: 'Aura dimmer', role: 'dimmer', cell: 2 },
        { name: 'Aura red', role: 'red', cell: 2 },
        { name: 'Aura green', role: 'green', cell: 2 },
        { name: 'Aura blue', role: 'blue', cell: 2 },
        ch('Aura strobe'),
        ch('Aura CTC'),
        ch('Color wheel'),
        ch('FX 1 select'),
        ch('FX 1 speed'),
        ch('FX 2 select'),
        ch('FX 2 speed'),
        ch('FX sync'),
        ch('P3 mix'),
        ch('Pan / tilt speed'),
        ch('Dimmer curve'),
        ch('Video mode'),
        ch('Reserved 1'),
        ch('Reserved 2'),
        ch('Control'),
      ],
    },
    chart: {
      url: 'https://www.martin.com/en-US/site_elements/mac-aura-pxl-user-manual',
      manual: 'https://www.martin.com/en-US/products/mac-aura-pxl',
      note: 'Compact 33 ch · Independent main RGBW beam (cell 1) and glowing Aura backlight (cell 2), 7°–52° zoom and strobe.',
      beam: [7, 52],
      open: (n) => (n >= 20 && n <= 49) || n >= 245,
      options: {
        CTC: { 0: 'Off', 64: '3200 K', 128: '4500 K', 191: '5600 K', 255: '9000 K' },
      },
    },
  },

  // 11. Martin Atomic 3000 LED · Extended 14 ch (Cell 1 xenon white strobe + Cell 2 RGB aura)
  {
    template: {
      catalog: 'atomic-3000-led-14',
      manufacturer: 'Martin',
      name: 'Atomic 3000 LED',
      mode: 'Extended 14 ch',
      cells: 2,
      panRange: 1,
      tiltRange: 1,
      channels: [
        { name: 'Beam intensity', role: 'dimmer', cell: 1 },
        ch('Beam duration', 'strobeDuration'),
        strobe('Beam rate', 0, [6, 255, 0.5, 25]),
        ch('Beam FX'),
        { name: 'Aura intensity', role: 'dimmer', cell: 2 },
        ch('Aura strobe'),
        { name: 'Aura red', role: 'red', cell: 2 },
        { name: 'Aura green', role: 'green', cell: 2 },
        { name: 'Aura blue', role: 'blue', cell: 2 },
        ch('Aura color wheel'),
        ch('Aura FX'),
        ch('FX speed'),
        ch('Sync'),
        ch('Control'),
      ],
    },
    chart: {
      url: 'https://www.martin.com/en-US/site_elements/atomic-3000-led-user-manual',
      manual: 'https://www.martin.com/en-US/products/atomic-3000-led',
      note: 'Extended 14 ch · High-intensity white strobe tube (cell 1) with independent RGB aura reflector backlight (cell 2).',
      stripOptic: 'hybrid',
      open: (n) => n <= 5,
    },
  },

  // 12. GLP impression X5 Bar 1000 · Mode 3 · 88 ch (18-pixel RGBW zoom tilt bar)
  {
    template: {
      catalog: 'x5-bar-1000-88',
      manufacturer: 'GLP',
      name: 'impression X5 Bar 1000',
      mode: 'Mode 3 · 88 ch',
      cells: 18,
      panRange: 1,
      tiltRange: 195,
      channels: [
        ch('Tilt', 'tilt'),
        ch('Tilt fine', 'tiltFine'),
        strobe('Shutter / strobe', 255, [10, 240, 1, 25]),
        ...intensity(),
        ch('Zoom', 'zoom'),
        ch('CTO'),
        ch('Color quality'),
        ch('Tint'),
        ch('Pattern'),
        ch('Pattern speed'),
        ch('Pattern transition'),
        ch('Color mix'),
        ch('Dimmer curve'),
        ch('Reserved'),
        ch('Control'),
        ...rgbwCells(18, 1, 'Cell'),
      ],
    },
    chart: {
      url: 'https://glp.de/en/products/led-bars/impression-x5-bar-1000',
      manual: 'https://glp.de/en/products/led-bars/impression-x5-bar-1000',
      note: 'Mode 3 · 18 independent RGBW cells, 195° motorized tilt, 60°–5° zoom and hardware strobe.',
      beam: [60, 5],
      stripOptic: 'batten',
      open: (n) => n >= 245,
    },
  },

  // 13. Astera Titan Tube FP1 · 16-Pixel RGB 48 ch
  {
    template: {
      catalog: 'astera-titan-48',
      manufacturer: 'Astera',
      name: 'Titan Tube FP1',
      mode: '16-Pixel RGB · 48 ch',
      cells: 16,
      panRange: 1,
      tiltRange: 1,
      channels: rgbCells(16, 1, 'Pixel'),
    },
    chart: {
      url: 'https://astera-led.com/products/titan/',
      manual: 'https://astera-led.com/downloads/',
      note: '16-pixel wireless/wired architectural LED tube for perimeter outlines, polyhedral sculptures and scenic frames.',
      beam: [120, 120],
      stripOptic: 'batten',
    },
  },

  // 14. Astera Titan Tube FP1 · 16-Pixel RGBW 64 ch
  {
    template: {
      catalog: 'astera-titan-64',
      manufacturer: 'Astera',
      name: 'Titan Tube FP1',
      mode: '16-Pixel RGBW · 64 ch',
      cells: 16,
      panRange: 1,
      tiltRange: 1,
      channels: rgbwCells(16, 1, 'Pixel'),
    },
    chart: {
      url: 'https://astera-led.com/products/titan/',
      manual: 'https://astera-led.com/downloads/',
      note: '16-pixel RGBW architectural LED tube with dedicated white extraction per pixel.',
      beam: [120, 120],
      stripOptic: 'batten',
    },
  },

  // 15. Molefay 4-Lite DWE Audience Blinder · 4 ch (tungsten amber-shift)
  {
    template: {
      catalog: 'molefay-4lite-4',
      manufacturer: 'Mole-Richardson',
      name: '4-Lite DWE Blinder',
      mode: '4 ch · Tungsten',
      cells: 4,
      panRange: 1,
      tiltRange: 1,
      channels: dimmerCells(4, 1, 'Cell'),
    },
    chart: {
      url: 'https://www.mole.com/products',
      manual: 'https://www.mole.com/products',
      note: 'Four-cell DWE 650 W halogen audience blinder with 3200 K → 1400 K tungsten amber-shift preview.',
      beam: [55, 55],
      stripOptic: 'tungsten',
    },
  },

  // 16. Molefay 8-Lite DWE Audience Blinder · 8 ch (tungsten amber-shift)
  {
    template: {
      catalog: 'molefay-8lite-8',
      manufacturer: 'Mole-Richardson',
      name: '8-Lite DWE Blinder',
      mode: '8 ch · Tungsten',
      cells: 8,
      panRange: 1,
      tiltRange: 1,
      channels: dimmerCells(8, 1, 'Cell'),
    },
    chart: {
      url: 'https://www.mole.com/products',
      manual: 'https://www.mole.com/products',
      note: 'Eight-cell DWE halogen stadium/amphitheatre audience blinder with warm tungsten amber-shift decay.',
      beam: [55, 55],
      stripOptic: 'tungsten',
    },
  },

  // 17. Portman P1 Retro Lamp · 7 ch (hexagonal warm halogen scenic lamp)
  {
    template: {
      catalog: 'portman-p1-7',
      manufacturer: 'Portman Lights',
      name: 'P1 Retro Lamp',
      mode: '7 ch · Tungsten',
      cells: 7,
      panRange: 1,
      tiltRange: 1,
      channels: dimmerCells(7, 1, 'Halogen'),
    },
    chart: {
      url: 'https://portmanlights.com/products/p1-retro-lamp/',
      manual: 'https://portmanlights.com/downloads/',
      note: 'Seven-cell hexagonal vintage tungsten scenic lamp (center + 6 outer cells) with warm filament amber-shift.',
      beam: [75, 75],
      stripOptic: 'tungsten',
    },
  },
];
