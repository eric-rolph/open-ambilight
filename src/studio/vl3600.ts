import type { Channel, ChannelRole, Personality } from './personalities';
import { nativeSlots } from './nativeFrame';

// Positions inside the static ranges in Vari-Lite's VL3600 Profile IP map, pp. 1–6.
const options: Record<string, Record<number, string>> = {
  CTO: { 0: 'Off', 64: '25%', 128: '50%', 191: '75%', 255: '100%' },
  'Color adjustment': { 0: 'Open', 45: 'CRI boost', 75: '½ minus green', 105: '¼ minus green', 150: 'CTB' },
  'Color wheel': {
    0: 'Open',
    48: 'Red',
    80: 'Dark blue',
    112: 'Yellow',
    144: 'Kelly green',
    176: 'Amber',
    208: 'Congo blue',
  },
  'Fixed gobo': {
    0: 'Open',
    31: '1 · Leafy breakup',
    52: '2 · Medium circle',
    73: '3 · Square pile',
    94: '4 · Confusion',
    115: '5 · Dust',
    136: '6 · Neurons',
    157: '7 · Radial breakup',
    178: '8 · Staples',
    199: '9 · Blobs',
    220: '10 · Pipes breakup',
  },
  'Indexed gobo': {
    0: 'Open',
    8: '1 · Night sky',
    13: '2 · New twirler',
    18: '3 · Bricked out',
    23: '4 · Horizontal slits',
    28: '5 · Super alpha rays',
    33: '6 · Reverse honeycomb',
    38: '7 · On the rocks',
  },
  'Indexed VLFX': { 0: 'Open', 22: '1 · Amoeboid chamber', 45: '2 · Dichrofusion', 68: '3 · Concurrent' },
  Iris: { 0: 'Open', 50: '¼ travel', 100: '½ travel', 150: '¾ travel', 200: 'Closed' },
  Frost: { 0: 'Off', 15: 'Light', 23: 'Heavy', 37: 'Both' },
};

export const vl3600Chart = {
  url: 'https://vari-lite.s3.eu-west-1.amazonaws.com/graphics/technical/documents/vl3600-profile-ip-dmx.pdf',
  manual: 'https://vari-lite.s3.eu-west-1.amazonaws.com/manuals/vl3600-profile-ip-series-users.pdf',
  note: 'Match the VL3600 Profile IP channel count. Extended 54 ch is the factory default. Verify 540° pan, 270° tilt and zoom direction. The 5.5–50° zoom scale is approximate. Program Gobo 2, VLFX and dual prism motion in Tracking.',
  beam: [5.5, 50] as const,
  open: (n: number) => (n >= 0 && n <= 5) || (n >= 126 && n <= 130) || (n >= 246 && n <= 250),
  options,
};

const ch = (name: string, role: ChannelRole = 'off'): Channel => ({ name, role });
const hold = (name: string, value = 0, role: 'optic' | 'wheel' | 'gobo' = 'optic'): Channel => ({
  name,
  role,
  value,
});
// A rotation rate of zero is at the middle of each 16-bit range, not at DMX zero.
const stopped = (name: string) => [hold(name, 127), hold(name + ' fine', 255)];

export function vl3600(extended: boolean, original = false): Personality {
  return {
    catalog: extended ? 'vl3600-54' : 'vl3600-49',
    manufacturer: 'Vari-Lite',
    name: 'VL3600 Profile IP',
    mode: extended ? '16-bit Extended 54 ch' : '16-bit 49 ch',
    cells: 1,
    panRange: 540,
    tiltRange: 270,
    channels: [
      ch('Dimmer', 'dimmer'),
      ch('Dimmer fine', 'dimmerFine'),
      ch('Pan', 'pan'),
      ch('Pan fine', 'panFine'),
      ch('Tilt', 'tilt'),
      ch('Tilt fine', 'tiltFine'),
      ch('Focus', 'focus'),
      ch('Focus fine', 'focusFine'),
      ch('Zoom', 'zoom'),
      ch('Zoom fine', 'zoomFine'),
      // Vari-Lite wire order is C, Y, M.
      ch('Cyan', 'cyan'),
      ch('Yellow', 'yellow'),
      ch('Magenta', 'magenta'),
      hold('CTO'),
      hold('Color adjustment'),
      hold('Color wheel', 0, 'wheel'),
      ch('Color control'),
      hold('Fixed gobo', 0, 'gobo'),
      ch('Gobo 1 control'),
      hold('Indexed gobo', 0, 'gobo'),
      ...stopped('Gobo 2 index'),
      ch('Gobo 2 control'),
      hold('Indexed VLFX', 0, 'gobo'),
      ...stopped('VLFX index'),
      ch('VLFX control'),
      hold('Iris'),
      ...(original ? [...['1A', '1B', '2A', '2B', '3A', '3B', '4A', '4B'].map((id) => ch('Blade ' + id)),
        hold('Frame rotation', 128)] : nativeSlots(false)),
      ch('Triangular prism'),
      ...stopped('Prism 1 index'),
      ch('Flat prism'),
      ...stopped('Prism 2 index'),
      hold('Frost'),
      { name: 'Steady open', role: 'fixed', value: 0 },
      ch('Reserved'),
      ch('Programmer control'),
      // The extended mode inserts five follow-cue defaults before fan and fixture control.
      ...(extended
        ? ['Focus', 'Optics', 'Color', 'Beam', 'Gobo'].map((name) => hold(name + ' timing', 255))
        : []),
      ch('Fan control'),
      ch('Luminaire control'),
    ],
  };
}
