import { strToU8 } from 'fflate';
import { writeGLB } from './scenicGltf';
import type { Personality } from './personalities';

// Original hanging icons. Dimensions are graphic sizes in millimetres,
// deliberately shared across brands. No mass, throw or clearance data.
type Point = [number, number];
type Part = { outline: Point[]; top: number; bottom: number };
function box(w: number, d: number, top: number, bottom: number, x = 0): Part {
  const l = x - w / 2,
    r = x + w / 2;
  return {
    top,
    bottom,
    outline: [
      [l, -d / 2],
      [r, -d / 2],
      [r, d / 2],
      [l, d / 2],
    ],
  };
}
function barrel(r: number, top: number, bottom: number): Part {
  const a = Math.round(r * 0.414);
  return {
    top,
    bottom,
    outline: [
      [a, r],
      [-a, r],
      [-r, a],
      [-r, -a],
      [-a, -r],
      [a, -r],
      [r, -a],
      [r, a],
    ],
  };
}
function body(p: Personality) {
  if (p.cells > 1) {
    const moving = p.channels.some((c) => c.role === 'tilt');
    const w = moving ? 1000 : Math.min(1200, Math.max(240, p.cells * 16));
    const count = Math.min(p.cells, 20);
    const height = moving ? 145 : 55,
      depth = moving ? 120 : 55;
    const parts = [box(w, depth, 0, height)];
    for (let i = 0; i < count; i++)
      parts.push(
        box(
          Math.floor((w / count) * 0.8),
          depth - 12,
          height,
          height + 15,
          Math.round(w * ((i + 0.5) / count - 0.5)),
        ),
      );
    return { file: moving ? 'bar' : 'strip', parts };
  }
  if (p.channels.some((c) => c.role === 'pan')) {
    const wash = p.channels.some((c) => c.role === 'white');
    return {
      file: wash ? 'wash' : 'profile',
      parts: [
        box(420, 230, 0, 90),
        box(390, 155, 90, 125),
        box(40, 100, 125, 360, -175),
        box(40, 100, 125, 360, 175),
        barrel(150, 160, wash ? 380 : 480),
        barrel(wash ? 140 : 110, wash ? 380 : 480, wash ? 410 : 510),
      ],
    };
  }
  return { file: 'spot', parts: [box(220, 160, 0, 50), barrel(105, 50, 235), barrel(90, 235, 260)] };
}

// Positive depth hangs below the local suspension origin. Write glTF Y-up
// in metres. Each convex horizontal section has two caps and a closed rim.
function mesh(parts: Part[]) {
  const points: number[] = [];
  for (const { outline, top, bottom } of parts) {
    const vertex = (i: number, z: number) => {
      const [x, y] = outline[i % outline.length];
      points.push(x / 1000, -z / 1000, -y / 1000);
    };
    for (let i = 0; i < outline.length; i++) {
      if (i > 0 && i + 1 < outline.length) {
        vertex(0, top);
        vertex(i, top);
        vertex(i + 1, top);
        vertex(0, bottom);
        vertex(i + 1, bottom);
        vertex(i, bottom);
      }
      vertex(i, top);
      vertex(i, bottom);
      vertex(i + 1, bottom);
      vertex(i, top);
      vertex(i + 1, bottom);
      vertex(i + 1, top);
    }
  }
  return new Uint8Array(writeGLB(new Float32Array(points)));
}

function span(outline: Point[], axis: number) {
  const values = outline.map((p) => p[axis]);
  return [Math.min(...values), Math.max(...values)];
}
export function patchModel(p: Personality) {
  const { file, parts } = body(p);
  const outline = parts.flatMap((part) => part.outline);
  const w = span(outline, 0)[1] * 2,
    d = span(outline, 1)[1] * 2,
    h = Math.max(...parts.map((s) => s.bottom));
  function symbol(kind: 'top' | 'front' | 'side') {
    const width = kind === 'side' ? d : w,
      height = kind === 'top' ? d : h;
    const paths = parts.map(({ outline, top, bottom }) => {
      const [a, b] = span(outline, kind === 'side' ? 1 : 0);
      const contour: Point[] =
        kind === 'top'
          ? outline
          : [
              [a, top],
              [b, top],
              [b, bottom],
              [a, bottom],
            ];
      const line = contour
        .map(([x, y]) => [x + width / 2, y + (kind === 'top' ? height / 2 : 0)].join(' '))
        .join(' L');
      return '<path fill="#C8C8C8" stroke="#000000" stroke-width="2" d="M' + line + ' Z"/>';
    });
    return strToU8(
      `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">${paths.join('')}</svg>`,
    );
  }
  const files = {
    ['models/gltf/' + file + '.glb']: mesh(parts),
    ['models/svg/' + file + '.svg']: symbol('top'),
    ['models/svg_front/' + file + '.svg']: symbol('front'),
    ['models/svg_side/' + file + '.svg']: symbol('side'),
  };
  const model = `<Models><Model Name="Schematic" Length="${w / 1000}" Width="${d / 1000}" Height="${h / 1000}" PrimitiveType="Cube" File="${file}" SVGOffsetX="${w / 2}" SVGOffsetY="${d / 2}" SVGFrontOffsetX="${w / 2}" SVGFrontOffsetY="0" SVGSideOffsetX="${d / 2}" SVGSideOffsetY="0"/></Models>`;
  return { model, files };
}
