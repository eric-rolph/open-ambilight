import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom';
import { v5 } from 'uuid';
import { groups, roles, validateRig, validateShow, type Show } from './model';
import { stableUuid } from './mvr';

const ns = 'http://www.w3.org/2000/svg';
const ink = 'http://www.inkscape.org/namespaces/inkscape';
const colors = ['#12559a', '#93395b', '#006457', '#8f4600', '#6749a3', '#456318'];
const esc = (v: string) =>
  v
    .replace(/[\x00-\x1f\ud800-\udfff\ufffe\uffff]/gu, '�')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const round = (mm: number) => Math.round(mm * 1e4) / 1e4;
const limit = 16 * 1024 * 1024;
function plot(show: Show) {
  validateRig(show.fixtures, show.venue);
  if (!show.fixtures.length) throw Error('Choose a stage with fixtures.');
  const width = show.venue.width * 1000,
    depth = show.venue.depth * 1000;
  const pad = Math.max(width, depth) * 0.065;
  const box = [-pad, -pad, width + pad * 2, depth + pad * 2].map(round);
  const lamps = show.fixtures.map((f, i) => ({
    id: stableUuid(f.id).toLowerCase(),
    x: round(f.x * width),
    y: round((1 - f.depth) * depth),
    f,
    i,
  }));
  if (new Set(lamps.map((l) => l.id)).size !== lamps.length)
    throw Error('Resolve duplicate fixture identities before SVG exchange.');
  const layout = lamps.map((l) => [l.id, l.x, l.y, round(l.f.y * show.venue.height * 1000)]).sort();
  const key =
    'oa-plan-' + v5(JSON.stringify([box, show.venue.height, layout]), '566d0d22-d713-4401-9d33-cce349c13336');
  return { width, depth, box, lamps, key, pad };
}

/** Top view in stage millimetres. Fixture centers are circles inside named groups.
 * Inkscape can translate the group, move its children, or combine both. */
export function exportSvgPlot(show: Show): string {
  const { width, depth, box, lamps, key, pad } = plot(show);
  const size = Math.min(width, depth) * 0.013;
  const byPosition = new Map<string, number>();
  for (const { x, y } of lamps) {
    const k = x + ',' + y;
    byPosition.set(k, (byPosition.get(k) ?? 0) + 1);
  }
  const count = [...byPosition.values()].filter((n) => n > 1).length;
  const lines: string[] = [];
  const grid = 10 ** Math.ceil(Math.log10(Math.max(width, depth) / 45));
  for (let x = grid; x < width; x += grid) lines.push('M' + x + ' 0V' + depth);
  for (let y = grid; y < depth; y += grid) lines.push('M0 ' + y + 'H' + width);
  const layers = roles.map((role, index) => {
    const items = lamps.filter((l) => l.f.group === role);
    if (!items.length) return '';
    const units = items.map(({ id, x, y, f, i }) => {
      const stack = byPosition.get(x + ',' + y)!;
      const label =
        '#' +
        (i + 1) +
        ' · ' +
        f.name +
        ' · ' +
        f.dmxUniverse +
        '.' +
        f.dmxChannel +
        ' · ' +
        round((1 - f.y) * show.venue.height) +
        ' m';
      const text = stack > 1 ? '×' + stack : String(i + 1);
      return `<g id="oa-unit-${id}" inkscape:label="${esc(label)}" transform="translate(${x},${y})">
<title>${esc(label)}</title>
<circle id="oa-pin-${id}" cx="0" cy="0" r="${size}" fill="${colors[index]}" stroke="white" stroke-width="${size * 0.09}"/>
<text text-anchor="middle" y="${size * 0.27}" font-size="${size * (text.length > 3 ? 0.61 : 0.77)}" fill="white">${text}</text>
</g>`;
    });
    return `<g id="oa-${role}" inkscape:groupmode="layer" inkscape:label="${groups[role]} · ${items.length}">${units.join('\n')}</g>`;
  });
  const legend = roles
    .map(
      (role, i) =>
        `<text x="${(width * i) / 6}" y="${depth + pad * 0.54}" font-size="${Math.min(width / 53, pad * 0.24)}" fill="${colors[i]}">${groups[role]}</text>`,
    )
    .join('');
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="${ns}" xmlns:inkscape="${ink}" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" id="${key}" viewBox="${box.join(' ')}" width="${box[2] / 50}mm" height="${box[3] / 50}mm" font-family="Arial, sans-serif" font-weight="bold">
<title>${esc(show.name)} · Fixture plan</title>
<g id="oa-deck" inkscape:groupmode="layer" inkscape:label="Stage · reference" sodipodi:insensitive="true" fill="#203047">
<rect x="${box[0]}" y="${box[1]}" width="${box[2]}" height="${box[3]}" fill="white"/>
<rect id="oa-frame" x="0" y="0" width="${width}" height="${depth}" fill="#f1f5fa" stroke="#8193aa" stroke-width="${size * 0.04}"/>
<path d="${lines.join('')}" stroke="#d7e0ea" stroke-width="${size * 0.025}"/>
<text y="${-pad * 0.42}" font-size="${Math.min(width / 48, pad * 0.28)}">PLAN   /   ${show.venue.width} × ${show.venue.depth} m   ·   ${lamps.length} units   ·   ${count} stacks</text>
<text x="${width}" y="${-pad * 0.42}" text-anchor="end" font-size="${Math.min(width / 50, pad * 0.23)}">UPSTAGE ↑   /   1:50</text>${legend}
</g>
${layers.join('\n')}
</svg>`;
  if (new TextEncoder().encode(svg).length > limit)
    throw Error('Export fewer fixtures. SVG plot exceeds 16 MiB.');
  return svg;
}

const num = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
function numbers(s: string) {
  return s
    .trim()
    .split(/\s*,\s*|\s+/)
    .map((x) => {
      if (!num.test(x) || !Number.isFinite(+x))
        throw Error('Invalid SVG coordinate. Use plain numbers in stage millimetres.');
      return +x;
    });
}
const identity = [1, 0, 0, 1, 0, 0];
function compose([a, b, c, d, e, f]: number[], [r, s, t, u, x, y]: number[]) {
  return [a * r + c * s, b * r + d * s, a * t + c * u, b * t + d * u, a * x + c * y + e, b * x + d * y + f];
}
function transform(parent: number[], raw: string | null) {
  let m = parent;
  if (!raw) return m;
  let rest = raw.trim();
  for (let n = 0; rest; n++) {
    const match = /^(\w+)\s*\(([^()]*)\)/.exec(rest);
    if (!match || n >= 32) throw Error('Invalid SVG transform list.');
    const values = numbers(match[2]),
      [a, b, c] = values,
      k = values.length;
    let local: number[];
    if (match[1] === 'matrix' && k === 6) local = values;
    else if (match[1] === 'translate' && k <= 2) local = [1, 0, 0, 1, a, b ?? 0];
    else if (match[1] === 'scale' && k <= 2) local = [a, 0, 0, b ?? a, 0, 0];
    else if (match[1] === 'rotate' && (k === 1 || k === 3)) {
      const t = (a * Math.PI) / 180,
        cs = Math.cos(t),
        sn = Math.sin(t);
      local = [cs, sn, -sn, cs, 0, 0];
      if (k === 3) local = compose([1, 0, 0, 1, b, c], compose(local, [1, 0, 0, 1, -b, -c]));
    } else throw Error('Use translate, scale, rotate or matrix transforms in the SVG plot.');
    m = compose(m, local);
    if (!m.every(Number.isFinite) || !(Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-12))
      throw Error('Degenerate SVG transform.');
    rest = rest.slice(match[0].length).trim();
    if (rest.startsWith(',')) {
      rest = rest.slice(1).trim();
      if (!rest) throw Error('Incomplete SVG transform.');
    }
  }
  return m;
}
const tags = new Set('svg title desc g path rect circle text tspan line polyline polygon defs'.split(' '));
function at(x: number, y: number) {
  return round(x / 1000) + ' m, ' + round(y / 1000) + ' m';
}

export function reviewSvgPlot(show: Show, svg: string) {
  const { lamps, key, width, depth, box } = plot(show);
  if (
    svg.length > limit ||
    new TextEncoder().encode(svg).length > limit ||
    /<\s*!\s*(?:DOCTYPE|ENTITY)|<\?(?!xml\s)/i.test(svg) ||
    (svg.match(/</g)?.length ?? 0) > 140000
  )
    throw Error('Choose a plain, self-contained SVG plot under 16 MiB.');
  const root = new DOMParser({ locator: false, onError: onWarningStopParsing }).parseFromString(
    svg,
    'application/xml',
  ).documentElement;
  if (!root || root.localName !== 'svg' || root.getAttribute('id') !== key)
    throw Error(
      'Choose an SVG plot exported from this exact stage layout. Re-export after changing the rig.',
    );
  const bounds = numbers(root.getAttribute('viewBox') ?? '');
  if (bounds.length !== 4 || bounds.some((v, i) => Math.abs(v - box[i]) > 1e-4))
    throw Error('The SVG page size or origin changed.');
  const expected = new Set(lamps.map((l) => l.id)),
    seen = new Set<string>();
  const points = new Map<string, number[]>();
  function visit(el: Element, parent: number[], unit = '', level = 0) {
    const tag = el.localName ?? '',
      id = el.getAttribute('id') ?? '';
    if (
      level > 48 ||
      ((el.namespaceURI !== ns || !tags.has(tag)) &&
        !(el.namespaceURI === 'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd' && tag === 'namedview') &&
        !(el.namespaceURI === ink && ['page', 'grid'].includes(tag)))
    )
      throw Error('Unsupported SVG content. Keep the exported groups and shapes.');
    if (id && seen.has(id)) throw Error('Duplicate SVG identifier. Do not clone fixture groups.');
    if (id) seen.add(id);
    for (let i = 0; i < el.attributes.length; i++) {
      const attr = el.attributes.item(i)!;
      if (
        /^(?:on|href$|src$|transform-origin)/i.test(attr.localName ?? '') ||
        (attr.name !== 'inkscape:label' && /url\s*\(|@import/i.test(attr.value)) ||
        (attr.localName === 'style' &&
          /(?:transform|translate|rotate|scale|(?:^|;)\s*(?:cx|cy|x|y)\s*:|\\|\/\*)/i.test(attr.value))
      )
        throw Error('External links, active content and CSS positioning are unsupported.');
    }
    if (
      (tag === 'svg' && level !== 0) ||
      (el.hasAttribute('transform') &&
        !['g', 'circle', 'text', 'tspan', 'path', 'line', 'polyline', 'polygon'].includes(tag))
    )
      throw Error('Keep the SVG page and reference frame fixed.');
    const m = transform(parent, el.getAttribute('transform'));
    if (
      id === 'oa-frame' &&
      (tag !== 'rect' ||
        m.some((v, i) => v !== identity[i]) ||
        ['x', 'y', 'width', 'height'].some((k, i) => Number(el.getAttribute(k)) !== [0, 0, width, depth][i]))
    )
      throw Error('Keep the SVG reference frame fixed.');
    if (id.startsWith('oa-unit-')) {
      const target = id.slice(8);
      if (unit || tag !== 'g' || !expected.has(target)) throw Error('Unknown or nested SVG fixture group.');
      unit = target;
    }
    if (tag === 'circle' || id.startsWith('oa-pin-')) {
      if (!unit || tag !== 'circle' || id !== 'oa-pin-' + unit)
        throw Error('Keep each fixture circle with its original group and ID.');
      const [x, y] = ['cx', 'cy'].map((k) => {
        const v = numbers(el.getAttribute(k) ?? '0');
        if (v.length !== 1) throw Error('Invalid fixture center.');
        return v[0];
      });
      points.set(unit, [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    }
    for (let child = el.firstChild; child; child = child.nextSibling)
      if (child.nodeType === 1) {
        const part = child as Element;
        if (['g', 'circle'].includes(part.localName ?? '') && !['svg', 'g'].includes(tag))
          throw Error('Keep fixtures inside visible SVG layers.');
        visit(part, m, unit, level + 1);
      }
  }
  visit(root, identity);
  if (!seen.has('oa-frame') || points.size !== lamps.length)
    throw Error('Missing fixture or stage frame. Keep every original fixture.');
  const preview: { number: number; name: string; before: string; after: string }[] = [];
  const fixtures = lamps.map(({ id, x, y, i, f }) => {
    const [u, v] = points.get(id)!;
    if (
      !Number.isFinite(u) ||
      !Number.isFinite(v) ||
      u < -0.001 ||
      v < -0.001 ||
      u > width + 0.001 ||
      v > depth + 0.001
    )
      throw Error('Keep ' + f.name + ' within the stage boundaries.');
    if (Math.abs(x - u) < 0.001 && Math.abs(y - v) < 0.001) return f;
    const next = {
      ...f,
      x: Math.max(0, Math.min(1, u / width)),
      depth: Math.max(0, Math.min(1, 1 - v / depth)),
    };
    preview.push({ number: i + 1, name: f.name, before: at(x, depth - y), after: at(u, depth - v) });
    return next;
  });
  const warnings = [
    'Only fixture X and depth change. Verify stacked fixtures, hanging offsets and clearance.',
  ];
  return {
    show: preview.length ? validateShow({ ...show, fixtures }) : show,
    rows: lamps.length,
    changed: preview.length,
    warnings,
    preview,
  };
}
