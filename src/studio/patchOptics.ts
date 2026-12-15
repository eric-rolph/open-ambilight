import { nativeMap } from './nativeFrame';
import type { Personality } from './personalities';
import { touringChart } from './touring';

// Chart data and conventions in docs/gdtf-planning.md. Only called AFTER
// validatePersonality has matched every factory slot against the catalog.
// Function boundaries are coarse bytes. The writer expands them to native
// words, except for the explicitly word-sized VL index/rotation controls.
export interface Segment {
  start: number;
  name: string;
  attr?: string;
  from?: number;
  to?: number;
  sets?: [number, string, { slot?: number; from?: number; to?: number }?][];
  wheel?: string;
  mode?: [string, number, number];
}
export interface Optic {
  attr: string;
  group: string;
  home?: number;
  snap?: boolean;
  unit?: string;
  segments?: Segment[];
  words?: boolean;
  slots?: string[];
}

const reserved = (start: number): Segment => ({ start, name: 'Reserved ' + start, attr: 'NoFeature' });
const fixed = (start: number, name: string, state: number): Segment => ({
  start,
  name,
  from: state,
  to: state,
});
const speed = (start: number, name: string, from: number, to: number, attr?: string): Segment => ({
  start,
  name,
  from,
  to,
  attr,
});
const begins = (step: number, count: number) => Array.from({ length: count }, (_, i) => i * step);

// Static states only. Preserve boundaries on both sides of every intervening
// pulse, strobe or random range without assigning it a playable function.
function shutter(open: (n: number) => boolean, closed: (n: number) => boolean, home: number): Optic {
  const segments: Segment[] = [];
  let previous = -2;
  for (let i = 0; i < 256; i++) {
    const s = open(i) ? 1 : closed(i) ? 0 : -1;
    if (s === previous) continue;
    const label = s ? 'Open' : 'Closed';
    const repeat = s === 0 ? i > 0 : segments.some((f) => f.name === label);
    const title = repeat ? label + ' ' + i : label;
    segments.push(s < 0 ? reserved(i) : fixed(i, title, s));
    previous = s;
  }
  return { attr: 'Shutter1', group: 'Beam', snap: true, home, segments };
}

function rotating(attr: string, group: string): Optic {
  const spin = attr + 'Rotate';
  return {
    attr,
    group,
    segments: [
      { start: 0, name: 'Index' },
      speed(128, 'Forward', 1, 0, spin),
      { ...fixed(190, 'Stop', 0), attr: spin },
      speed(194, 'Reverse', 0, -1, spin),
    ],
  };
}

// VL indexes use the same 16-bit word for two distinct functions. The
// selector on the associated wheel decides which meaning the word has.
function vlPosition(master: string, indexMax: number, rotateMax: number): Optic {
  const attr = master + 'Pos';
  const spin = attr + 'Rotate';
  const target = 'Base_' + master;
  const mode: [string, number, number] = [target, indexMax + 1, rotateMax];
  return {
    attr,
    group: master.startsWith('Gobo') ? 'Gobo' : 'Beam',
    home: 32767,
    words: true,
    segments: [
      { start: 0, name: 'Index', mode: [target, 0, indexMax] },
      { ...speed(0, 'Reverse', -1, 0, spin), mode },
      { ...fixed(32757, 'Stop', 0), attr: spin, mode },
      { ...speed(32781, 'Forward', 0, 1, spin), mode },
    ],
  };
}

const reviewed =
  /^(?:rivale-(?:42|65)|lucius-(?:43|68)|vl3600-(?:49|54)|rogue-r2x-wash-(?:15|17|22|23|33(?:-ms)?|54(?:-ms)?|55|56)|x4-bar-20-(?:88|89))$/;
export function planningOptic(p: Personality, i: number): Optic | undefined {
  if (!p.catalog || !reviewed.test(p.catalog)) return;
  const chart = touringChart(p)!;
  const ch = p.channels[i];
  const rivale = p.catalog.startsWith('rivale-'),
    vl = p.catalog.startsWith('vl3600-'),
    glp = p.catalog.startsWith('x4-');
  const n = ch.name;

  // Match held lookup labels to their actual interval starts. The byte
  // stored by Studio for a preset is usually near the middle of its range.
  function wheel(attr: string, starts: number[], until = 256, repeat = 0): Optic {
    const labels = Object.entries(chart.options![n]);
    if (
      labels.length !== starts.length ||
      labels.some(([v], k) => +v < starts[k] || +v >= (starts[k + 1] ?? until))
    )
      throw Error('Unexpected chart options on ' + n);
    const sets: [number, string][] = starts.map((v, k) => [v, labels[k][1]]);
    if (repeat) {
      for (const [count, kind] of [
        [1, 'Rotate'],
        [2, 'Step'],
      ] as const) {
        sets.push([repeat * count + (repeat === 40 ? 1 : 0), 'Open ' + (count + 1)]);
        for (let j = 1; j < starts.length; j++)
          sets.push([repeat * count + starts[j], kind + ' ' + labels[j][1]]);
      }
      sets.push([repeat * 3 + (repeat === 40 ? 1 : 0), 'Open 4']);
    } else if (until === 256 && vl) sets.push([attr === 'Color1' ? 224 : 231, 'Open 2']);
    return {
      attr,
      group: attr.startsWith('Gobo') ? 'Gobo' : attr.startsWith('Color') ? 'Color' : 'Beam',
      snap: true,
      segments: [{ start: 0, name: 'Select', sets }, ...(until < 256 ? [reserved(until)] : [])],
    };
  }
  if (ch.role === 'nativeMotor') {
    if (n !== 'Module turn') return { attr: n.replace(' ', ''), group: 'Shapers' };
    const { arc, center } = nativeMap(p)!;
    return {
      attr: 'ShaperRot',
      group: 'Shapers',
      unit: 'Angle',
      home: center,
      segments:
        arc === 45
          ? [speed(0, 'Left', -arc, 0), fixed(127, 'Parallel', 0), speed(129, 'Right', 0, arc)]
          : [speed(0, 'Turn', -arc, arc)],
    };
  }
  switch (n) {
    case 'Steady open': {
      const lastClosed = rivale ? 10 : glp ? 15 : p.catalog.startsWith('rogue-') ? 19 : 31;
      return shutter(
        chart.open!,
        vl ? (v) => (v >= 6 && v <= 10) || v >= 251 : (v) => v <= lastClosed,
        ch.value!,
      );
    }
    case 'CTO':
      return {
        attr: 'CTO',
        group: 'Color',
        unit: glp ? 'None' : 'Percent',
        segments: glp ? [fixed(0, 'Off', 0), speed(8, 'Correction', 0, 1)] : [speed(0, 'Correction', 0, 100)],
      };
    case 'Color wheel':
      return vl
        ? wheel('Color1', begins(32, 7))
        : rivale
          ? wheel('Color1', begins(4, 8), 32)
          : wheel('Color1', [0, 8, 32, 56, 80, 104], 128);
    case 'Color adjustment':
      return wheel('Color2', [0, 31, 61, 91, 121], 181);
    case 'Fixed gobo':
      return vl
        ? wheel('Gobo1', begins(21, 11))
        : rivale
          ? wheel('Gobo2', begins(10, 10), 100)
          : wheel('Gobo3', begins(10, 8), 78);
    case 'Indexed gobo':
      return vl
        ? wheel('Gobo2', [0, 6, 11, 16, 21, 26, 31, 36], 256, 40)
        : rivale
          ? wheel('Gobo1', begins(10, 8), 78)
          : wheel('Gobo1', begins(10, 7), 70);
    case 'Indexed VLFX':
      return wheel('Gobo3', [0, 11, 34, 57], 256, 80);
    case 'Rotating gobo 2':
      return wheel('Gobo2', begins(10, 8), 78);
    case 'Gobo index':
      return rotating('Gobo1Pos', 'Gobo');
    case 'Index 1':
    case 'Index 2':
      return rotating((rivale ? 'Prism' : 'Gobo') + n.at(-1) + 'Pos', rivale ? 'Beam' : 'Gobo');
    case 'Prism 1':
    case 'Prism 2':
      return wheel('Prism' + n.at(-1), [0, 128]);
    case 'Prism':
      return wheel('Prism1', [0, 64], 128);
    case 'Linear prism':
      return wheel('Prism2', [0, 64]);
    case 'Prism index':
    case 'Linear index':
      return rotating(n === 'Prism index' ? 'Prism1Pos' : 'Prism2Pos', 'Beam');
    case 'Triangular prism':
    case 'Flat prism':
      return {
        attr: n === 'Triangular prism' ? 'Prism1' : 'Prism2',
        group: 'Beam',
        snap: true,
        segments: [
          {
            start: 0,
            name: 'Select',
            sets: [
              [0, 'Open'],
              [6, 'Index'],
              [11, 'Rotate'],
              [16, 'Step'],
            ],
          },
          reserved(21),
        ],
      };
    case 'Gobo 2 index':
      return vlPosition('Gobo2', 40, 120);
    case 'VLFX index':
      return vlPosition('Gobo3', 79, 239);
    case 'Prism 1 index':
    case 'Prism 2 index':
      return vlPosition('Prism' + n[6], 10, 20);
    case 'Iris':
      return { attr: 'Iris', group: 'Beam', segments: [speed(0, 'Iris', 1, 0), reserved(vl ? 201 : 192)] };
    case 'Frost 1':
    case 'Frost 2':
      return { attr: 'Frost' + n.at(-1), group: 'Beam', segments: [{ start: 0, name: n }] };
    case 'Frost':
      return {
        attr: 'Frost1',
        group: 'Beam',
        snap: true,
        segments: [
          {
            start: 0,
            name: 'Select',
            sets: [
              [0, 'Off'],
              [11, 'Light'],
              [21, 'Heavy'],
              [26, 'Open'],
              [37, 'Both'],
            ],
          },
        ],
      };
    case 'Animation wheel':
      return rivale
        ? {
            attr: 'AnimationSystem1PosRotate',
            group: 'Gobo',
            segments: [
              fixed(0, 'Stop', 0),
              speed(8, 'Forward', 1, 0),
              fixed(128, 'Stop 2', 0),
              speed(136, 'Reverse', 0, -1),
            ],
          }
        : {
            attr: 'AnimationSystem1',
            group: 'Gobo',
            segments: [fixed(0, 'Open', 0), speed(8, 'Insert', 0, 1)],
          };
    case 'Animation index':
      return rotating('AnimationSystem1Pos', 'Gobo');
    case 'Pan / tilt speed':
      return {
        attr: 'PositionMSpeed',
        group: 'Position',
        segments: [speed(0, 'Travel', 1, 0), ...(p.catalog.startsWith('rogue-') ? [] : [reserved(226)])],
      };
    case 'CMY speed':
    case 'Framing speed':
      return {
        attr: n === 'CMY speed' ? 'ColorMixMSpeed' : 'FrameMSpeed',
        group: n === 'CMY speed' ? 'Color' : 'Shapers',
        segments: [speed(0, 'Travel', 1, 0)],
      };
  }
}

export function planningHome(p: Personality, i: number, otherwise: number) {
  const ch = p.channels[i];
  if (!p.catalog || !reviewed.test(p.catalog)) return otherwise;
  if (['pan', 'tilt', 'focus', 'zoom'].includes(ch.role)) {
    if (p.catalog.startsWith('vl3600-')) return 32767;
    if (p.catalog.startsWith('lucius-')) return 127 * 256 + 127;
    if (p.catalog.startsWith('rivale-')) return 32768;
  }
  if (p.catalog === 'vl3600-54' && ch.name.endsWith(' timing')) return 255;
  return otherwise;
}
