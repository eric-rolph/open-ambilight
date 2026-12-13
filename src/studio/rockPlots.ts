import type { StageGroupRole } from '../types';

// Editorial studies, not rental plots. Both editors consume the same normalized
// mounting points. Counts and sources are documented in docs/red-rocks.md.
export const studies = {
  waves: 'Red Rocks · Linear waves',
  sandstone: 'Red Rocks · Sandstone',
  breakup: 'Red Rocks · Profile texture',
} as const;
export type Study = keyof typeof studies;
export const isStudy = (id: string | null): id is Study => !!id && Object.hasOwn(studies, id);
export const rockRoom = { width: 34, height: 14, depth: 20, backdrop: 'rock' as const };
export type Unit = {
  role: StageGroupRole;
  label: string;
  x: number;
  y: number;
  z: number;
  type: 'head' | 'batten' | 'hybrid';
  pan: number;
  tilt: number;
  zoom: number;
  focus: string;
  row: number;
  count: number;
};

export function touringPlot(id: Study) {
  const plot: Unit[] = [];
  function row(
    label: string,
    role: StageGroupRole,
    count: number,
    y: number,
    z: number,
    span: number,
    tilt: number,
    zoom: number,
    focus: string,
    type: Unit['type'] = 'head',
    pan = 0,
    offset = 0,
  ) {
    for (let i = 0; i < count; i++) {
      const x = 0.5 + offset + span * ((i + 0.5) / count - 0.5);
      plot.push({
        role,
        label: label + ' ' + (i + 1),
        x,
        y,
        z,
        tilt,
        pan: pan ? (0.5 - x) * pan : 0,
        zoom,
        focus,
        type,
        row: i,
        count,
      });
    }
  }
  if (id === 'waves') {
    // Six rows of vertical bars on two shallow returns as seen in the
    // production photos. The hinge, spacing and trims are estimates.
    for (let i = 0; i < 6; i++)
      row(
        'Tilt line ' + (i + 1) + ' /',
        (['truss', 'rim', 'center'] as const)[i % 3],
        20,
        0.16 + 0.114 * i,
        0.751,
        0.59,
        87,
        5,
        'Vertical tilt bar',
        'batten',
      );
    for (const bar of plot) bar.z -= 0.45 * Math.abs(bar.x - 0.5);
    for (let i = 0; i < 2; i++)
      row(
        'Hybrid ' + (i + 1) + ' /',
        'wings',
        6,
        0.175 + i * 0.59,
        0.235,
        0.57,
        51,
        42,
        'Color plate',
        'hybrid',
      );
  } else if (id === 'sandstone') {
    // Leave the rock face exposed. Use the middle and rear pipes for depth.
    row('Front profile', 'ambient', 16, 0.18, 0.29, 0.61, -28, 21, 'Key light', 'head', 90);
    row('Mid profile', 'truss', 16, 0.245, 0.53, 0.61, 18, 7, 'Aerial fan', 'head', 77);
    row('Back profile', 'rim', 16, 0.312, 0.77, 0.61, 28, 12, 'Backlight', 'head', 68);
    row('Sandstone', 'floor', 20, 0.916, 0.69, 0.64, -55, 31, 'Rock face', 'head', -27);
    for (const side of [-1, 1])
      row(
        'Shin ' + (side < 0 ? 'L' : 'R'),
        'floor',
        6,
        0.918,
        0.46,
        0.125,
        -18,
        12,
        'Low sidelight',
        'head',
        136,
        0.238 * side,
      );
    row('Front special', 'wings', 8, 0.26, 0.29, 0.56, -32, 19, 'Key light', 'head', 83);
  } else {
    row('Front profile', 'ambient', 8, 0.17, 0.29, 0.61, -26, 21, 'Key light', 'head', 78);
    row('Texture', 'truss', 12, 0.245, 0.53, 0.61, 19, 11, 'Breakup', 'head', 90);
    row('Overhead', 'wings', 12, 0.312, 0.77, 0.61, 29, 16, 'Backlight', 'head', 71);
  }
  return plot;
}
