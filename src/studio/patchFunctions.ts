import type { Personality } from './personalities';
import { type Segment, type Optic, planningOptic } from './patchOptics';

// Display declarations only. No output roles are derived from this table.
// The source charts are listed in docs/gdtf-planning.md. Retain the previous
// planningOptic result unchanged for linked v2 library comparisons.
type Sets = NonNullable<Segment['sets']>;
const idle = (start: number, name: string, attr?: string): Segment => ({ start, name, attr, from: 0, to: 0 });
const reserve = (start: number): Segment => ({ start, attr: 'NoFeature', name: 'Reserved ' + start });
const presets = (start: number, count: number, stride: number, label: string): Sets =>
  Array.from({ length: count }, (_, i) => [start + i * stride, label + ' ' + (i + 1)]);
function spin(attr: string, forward: number, stop: number, reverse: number, parked = true): Segment[] {
  // Signed relative rates, not fabricated RPM or Hz.
  return [
    { start: forward, name: 'Forward', attr, from: 1, to: 0 },
    parked ? idle(stop, 'Stop', attr) : reserve(stop),
    { start: reverse, name: 'Reverse', attr, from: 0, to: -1 },
  ];
}

// VL3600 Profile IP chart pp. 11-12. After 10.6 s the curve has repeated
// timings at irregular boundaries. Store each plateau exactly once.
const vlSteps = [
  [
    11,
    1,
    [
      54, 56, 58, 60, 63, 65, 68, 70, 73, 75, 78, 81, 83, 86, 88, 91, 93, 96, 98, 101, 104, 106, 109, 111,
      114, 116, 119, 121, 124, 127, 129, 132, 134, 137, 139, 142, 144, 147, 149, 152, 155, 157, 160, 162, 165,
      167, 170, 172, 175, 178,
    ],
  ],
  [65, 5, [180, 183, 185, 188, 190, 193, 195, 198]],
  [
    110,
    10,
    [200, 203, 206, 208, 211, 213, 216, 218, 221, 223, 226, 229, 231, 234, 236, 239, 241, 244, 246, 249, 251],
  ],
] as const;
const times: Sets = vlSteps.flatMap(([start, step, boundaries]) =>
  boundaries.map((dmx, i): Sets[number] => {
    const t = start + step * i;
    return [dmx, t + ' s', { from: t, to: t }];
  }),
);
// PositionMSpeed is the "Focus timing" lane controlling pan and tilt.
// Four bespoke attributes avoid narrowing a multi-mechanism timer to a
// single motor. GDTF 1.2 Annex A permits user-defined attributes.
const timers = new Map([
  ['Focus timing', 'PositionMSpeed'],
  ['Optics timing', 'OpticsTiming'],
  ['Color timing', 'ColorTiming'],
  ['Beam timing', 'BeamTiming'],
  ['Gobo timing', 'GoboTiming'],
]);
function timing(attr: string): Optic {
  return {
    attr,
    group: 'Control',
    unit: 'Time',
    home: 255,
    segments: [
      idle(0, 'Full speed'),
      { start: 1, name: 'Short', from: 0.2, to: 10.6 },
      { start: 54, name: 'Timed', from: 11, to: 310, sets: times },
      idle(255, 'Follow cue'),
    ],
  };
}

function vlWheelControl(wheel: string): Optic {
  const color = wheel === 'Color1';
  const attr = wheel + (color ? 'Mode' : 'WheelMode');
  const paths: Segment = {
    start: 0,
    name: 'Select path',
    sets: [
      [0, 'Shortest'],
      [6, 'Normal'],
    ],
  };
  const spinAttr = wheel + 'WheelSpin';
  const shake = wheel + 'WheelShake';
  const segments: Segment[] = color
    ? [
        paths,
        { start: 11, name: 'Forward', attr: spinAttr, from: 1, to: 1 },
        idle(16, 'Stop', spinAttr),
        { start: 21, name: 'Reverse', attr: spinAttr, from: -1, to: -1 },
        { start: 26, name: 'Shake shortest', attr: shake },
        { start: 57, name: 'Shake normal', attr: shake },
        reserve(88),
      ]
    : [
        paths,
        reserve(11),
        ...spin(spinAttr, 21, 51, 61),
        { start: 91, name: 'Shake shortest', attr: shake },
        { start: 121, name: 'Shake normal', attr: shake },
      ];
  if (!color) {
    if (wheel === 'Gobo1') segments.push(reserve(151));
    else
      segments.push(
        { start: 151, name: 'Twist shortest', attr: wheel + 'PosShake' },
        { start: 181, name: 'Twist normal', attr: wheel + 'PosShake' },
        reserve(211),
      );
  }
  return { attr, group: 'Control', segments };
}

// Repeated selection bands operate on the same physical slots. In
// particular VL's second and third banks do not triple the gobo count.
function wheelMap(base: Optic, rivale: boolean, vl: boolean): Optic {
  const attr = base.attr;
  const [first, ...tail] = base.segments!;
  const labels = first.sets!;
  const count = vl
    ? ({ Gobo1: 11, Gobo2: 8, Gobo3: 4, Color1: 7, Color2: 5 } as Record<string, number>)[attr]
    : labels.length;
  const slots = labels.slice(0, count).map((s) => s[1]);
  const sets: Sets = labels.map(([v, label], i) => [v, label, { slot: 1 + (i % count) }]);
  const result: Optic = { ...base, slots, segments: [{ ...first, wheel: attr, sets }, ...tail] };
  if (vl) return result;
  // Preserve the static selection area and add documented effects only.
  const segments = result.segments!;
  segments.length = 1;
  if (attr === 'Color1') {
    if (rivale) segments.push({ start: 32, name: 'Index', attr: 'Color1WheelIndex' });
    segments.push(...spin('Color1WheelSpin', 128, 190, 194));
  } else {
    const start = tail[0].start,
      step = (190 - start) / (count - 1);
    if (!Number.isInteger(step)) throw Error('Invalid gobo shake band.');
    const shakes: Sets = slots
      .slice(1)
      .map((label, i) => [start + i * step, label, { slot: i + 2, from: 0, to: 1 }]);
    segments.push(
      { start, name: 'Shake', attr: attr + 'SelectShake', wheel: attr, sets: shakes },
      ...spin(attr + 'WheelSpin', 190, 222, 224, !(rivale && attr === 'Gobo2')),
    );
  }
  return result;
}

function luciusPresets(attr: string, group: string, first: number, count: number): Optic {
  return {
    attr,
    group,
    snap: true,
    segments: [
      {
        start: 0,
        name: 'Select',
        sets: [
          [0, 'Off'],
          ...presets(first, count, 8, 'Preset'),
          ...(attr === 'ColorMacro1' ? [[248, 'Random CMY'] as [number, string]] : []),
        ],
      },
    ],
  };
}
function roguePresets(): Optic {
  return {
    attr: 'ColorMacro1',
    group: 'Color',
    snap: true,
    segments: [
      { start: 0, name: 'Select', sets: [[0, 'Off'], ...presets(5, 34, 5, 'Color')] },
      idle(175, 'Off'),
      { start: 180, name: 'Scroll', from: 1, to: 0 },
      idle(202, 'Hold'),
      { start: 208, name: 'Reverse', from: -1, to: 0 },
      idle(230, 'Off 2'),
      { start: 235, name: 'Snap', from: 1, to: 0 },
      idle(250, 'Off 3'),
    ],
  };
}

// Rev. 5. Preserve these ranges in planning files. The direct output path
// leaves autonomous programs off and addresses each zone explicitly.
function washFunctions(n: string): Optic | undefined {
  if (n === 'Color presets') return roguePresets();
  if (n === 'CTC')
    return {
      attr: 'CTC', group: 'Color', unit: 'Temperature', home: 96,
      segments: [{ start: 0, name: 'Color temperature', from: 2800, to: 10000 }],
    };
  if (n === 'Zone selection') {
    const masks = [
      '12345', '2345', '345', '45', '5', '', '1', '12', '123', '1234', '12345',
      '1', '2', '3', '4', '5', '12', '23', '34', '45', '15', '123', '234',
      '345', '145', '125', '1234', '2345', '1345', '1245', '1235', '12345',
    ];
    const sets: Sets = masks.map((m, i) => [8 * i, m ? `${i + 1} Zones ${m.split('').join(' ')}` : 'Off']);
    return { attr: 'LEDZoneMode', group: 'Control', snap: true, segments: [{ start: 0, name: 'Zone', sets }] };
  }
  if (n === 'Programs' || n === 'Movement macros') {
    const move = n === 'Movement macros';
    const sets: Sets = [[0, 'Off'], ...(move ? presets(8, 16, 16, 'Movement')
      : [...presets(16, 24, 5, 'Zone'), ...presets(136, 24, 5, 'Color')])];
    return {
      attr: move ? 'Effects2' : 'Effects1', group: 'Control', snap: true,
      segments: [{ start: 0, name: 'Program', sets }],
    };
  }
  if (n === 'Program speed' || n === 'Movement macro speed') {
    const move = n === 'Movement macro speed';
    return {
      attr: move ? 'Effects2Rate' : 'Effects1Rate', group: 'Control',
      segments: [{ start: 0, name: 'Speed', from: move ? 1 : 0, to: move ? 0 : 1 }],
    };
  }
}

export function planningFunctions(p: Personality, i: number): Optic | undefined {
  const base = planningOptic(p, i);
  if (!p.catalog) return base;
  const n = p.channels[i].name;
  const rivale = /^rivale-(42|65)$/.test(p.catalog),
    lucius = /^lucius-(43|68)$/.test(p.catalog),
    vl = /^vl3600-(49|54)$/.test(p.catalog);
  if (base && /^(Gobo|Color)\d$/.test(base.attr) && (rivale || lucius || vl))
    return wheelMap(base, rivale, vl);
  if (vl) {
    const timer = timers.get(n);
    if (timer) return timing(timer);
    if (n === 'Color control') return vlWheelControl('Color1');
    if (n === 'Gobo 1 control' || n === 'Gobo 2 control' || n === 'VLFX control')
      return vlWheelControl(n === 'VLFX control' ? 'Gobo3' : 'Gobo' + n[5]);
  }
  if ((rivale || lucius) && n === 'Autofocus') {
    const segments: Segment[] = [
      idle(0, 'Off'),
      ...[5, 7.5, 10, 15].map((m, k) => ({
        start: 51 + 50 * k,
        name: m === 7.5 ? '750 cm' : m + ' m',
        from: m,
        to: m,
      })),
    ];
    return { attr: 'Focus1Distance', group: 'Focus', unit: 'Length', segments, snap: true };
  }
  if (rivale) {
    if (n === 'CTP')
      return {
        attr: 'CTP',
        group: 'Color',
        unit: 'Percent',
        segments: [{ start: 0, name: 'Correction', from: 0, to: 100 }],
      };
    if (n === 'Pan rotation' || n === 'Tilt rotation') {
      const attr = n.split(' ')[0] + 'Rotate';
      return {
        attr,
        group: 'Position',
        segments: [idle(0, 'Spinout'), idle(64, 'Shortcut'), ...spin(attr, 128, 190, 194)],
      };
    }
  }
  if (lucius) {
    if (n === 'Color macros') return luciusPresets('ColorMacro1', 'Color', 32, 27);
    if (n === 'Framing macros') return luciusPresets('ShaperMacros', 'Shapers', 8, 31);
    if (n === 'Prism' && base)
      return {
        ...base,
        segments: [
          base.segments![0],
          { start: 128, name: 'Macro', attr: 'Prism1Macro', sets: presets(128, 16, 8, 'Preset') },
        ],
      };
  }
  if (p.catalog.startsWith('rogue-r2x-wash-')) return washFunctions(n) ?? base;
  if (/^x4-bar-20-(88|89)$/.test(p.catalog) && n === 'Crossfade')
    return {
      attr: 'GlobalMSpeed',
      group: 'Control',
      unit: 'Time',
      segments: [{ start: 0, name: 'Crossfade', from: 0, to: 2 }],
    };
  return base;
}
