import { frameDescription } from './framing';
import { computeFixtureLedCoords } from '../engine/stageDesigner';
import {
  fixtureNumbers,
  effects,
  groups,
  kinds,
  moves,
  patterns,
  profiles,
  roles,
  signals,
  summarize,
  triggerLabel,
  validateShow,
  type Fixture,
  type Cue,
  type Show,
} from './model';
import { buildPatch } from './patch';
import { visibleColors } from './arcColor';
import { cueDuration, type CuePart } from './transition';
import { partRows, plotNumbers } from './partClocks';
import { planMarks, type MarkPlan } from './marks';
import { stackMargins } from './markReports';

const fmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const num = (n: number) => fmt.format(n);
const esc = (value: unknown) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const two = (n: number) => String(n).padStart(2, '0');
const ink = {
  truss: '#214d95',
  wings: '#803b81',
  center: '#254255',
  rim: '#b04b17',
  floor: '#087665',
  ambient: '#68628b',
};

function timecode(seconds: number) {
  const ms = Math.round(seconds * 1000);
  const base = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    .map(two)
    .join(':');
  return ms % 1000 ? `${base}.${String(ms % 1000).padStart(3, '0')}` : base;
}

/** Both run sheets use the same plot numbers, cue durations and recorded focus values. */
export function cueDetails(show: Show) {
  const numbers = new Map(show.fixtures.map((f, i) => [f.id, i + 1]));
  return show.cues.map((cue, index) => {
    const active = cue.layers.filter((layer) => layer.enabled);
    const layers = active.map((l) => {
      const target = l.mask
        ? 'Fixtures ' + (fixtureNumbers(l.mask, show.fixtures) || 'none')
        : l.target === 'all'
          ? 'All'
          : groups[l.target];
      const trigger = l.signal === 'off' ? '' : ` / ${signals[l.signal]} ${num(l.amount * 100)}%`;
      const motion = l.movement ? ' / ' + moves[l.movement] : '';
      const optic =
        (l.zoom === undefined ? '' : ' / ' + num(l.zoom) + '°') +
        (l.focusDistance === undefined ? '' : ' / Lens focus ' + num(l.focusDistance * 100) + '%') +
        (l.iris === undefined ? '' : ' / Iris ' + num(l.iris * 100) + '%') +
        (l.frost === undefined ? '' : ' / Frost ' + num(l.frost * 100) + '%') +
        (l.framing ? ' / Frame ' + frameDescription(l.framing) : '') +
        (l.gobo ? ' / Preview ' + patterns[l.gobo] : '');
      return `${l.name} / ${target} / ${effects[l.effect]} ${num(l.level * 100)}%${trigger}${motion}${optic}`;
    });
    const focus = Object.entries(cue.focus).flatMap(([id, aim]) => {
      const n = numbers.get(id);
      return n ? [`#${n}  ${num(aim.pan)}° / ${num(aim.tilt)}°`] : [];
    });
    return {
      cue,
      number: index + 1,
      // There is no preceding GO for the first cue to follow.
      stackTrigger: index === 0 ? 'GO' : triggerLabel(cue.trigger),
      start: timecode(cue.time),
      length: Number(((show.cues[index + 1]?.time ?? show.duration) - cue.time).toFixed(6)),
      layers,
      focus,
      palettes: active.map((l) => visibleColors(cue, l)),
    };
  });
}

const css = `
#oa-paper { display:none }
@media print {
  @page {
    size:landscape;
    margin:11mm 12mm 14mm;
    @bottom-left {content:"Open Ambilight    /    Lighting plan";font:8pt "Segoe UI",sans-serif;color:#45546d}
    @bottom-right {content:counter(page) "  /  " counter(pages);font:8pt "Segoe UI",sans-serif;color:#45546d}
  }
  html,body {display:block!important;height:auto!important;width:auto!important;overflow:visible!important;
    margin:0!important;padding:0!important;background:white!important}
  body > :not(#oa-paper) {display:none!important}
  #oa-paper {display:block;color:#19273e;background:white;font:9pt/1.28 "Inter Variable","Segoe UI",sans-serif;
    font-variant-numeric:tabular-nums;print-color-adjust:exact;-webkit-print-color-adjust:exact;overflow-wrap:anywhere}
  #oa-paper * {box-sizing:border-box;letter-spacing:normal}
  #oa-paper .oa-p-sheet + .oa-p-sheet {break-before:page}
  #oa-paper .oa-p-topline {display:flex;align-items:center;gap:4mm;padding:0 0 3mm;border-bottom:1.5pt solid #273959;break-after:avoid}
  #oa-paper .oa-p-title {flex:1;font-size:17pt;line-height:1.1;font-weight:730}
  #oa-paper .oa-p-meta {max-width:57%;text-align:right;font-size:8pt;color:#49586f}
  #oa-paper .oa-p-meta strong {font-size:10pt;color:#273959}
  #oa-paper .oa-p-legend {display:flex;align-items:center;justify-content:center;gap:6mm;font-size:8.5pt}
  #oa-paper .oa-p-dot {display:inline-block;width:2.5mm;height:2.5mm;border-radius:100%;margin-right:1.4mm;border:.3pt solid #5558}
  #oa-paper .oa-p-specs {display:flex;justify-content:space-between;gap:4mm;padding:2.6mm 0;color:#45546d;font-size:9pt;break-after:avoid}
  #oa-paper .oa-p-plot {display:block;width:100%;height:125mm;margin:1mm 0 1.5mm}
  #oa-paper .oa-p-caption {margin:3mm 0 1.5mm;font-size:8.5pt;color:#45546d;break-after:avoid}
  #oa-paper .oa-p-alert {color:#8b2d0a;font-weight:700}
  #oa-paper .oa-p-notes {white-space:pre-wrap}
  #oa-paper table {width:100%;border-collapse:collapse;text-align:left;font:8.5pt/1.28 "Inter Variable","Segoe UI",sans-serif;
    font-variant-numeric:tabular-nums}
  #oa-paper th,#oa-paper td {padding:1.45mm 1.6mm;text-align:left;vertical-align:top;border:0;border-bottom:.4pt solid #cdd5df}
  #oa-paper th {color:#263954;background:#eaf0f8;font-weight:650;overflow-wrap:normal}
  #oa-paper .oa-p-parts td {padding-block:1.1mm}
  #oa-paper .oa-p-parts svg {display:block;width:32mm;height:3.4mm}
  #oa-paper .oa-p-parts tr.oa-p-change td {border-top:1pt solid #8091ac}
  #oa-paper .oa-p-ready {color:#087665;font-weight:680}
  #oa-paper .oa-p-marks th:last-child {width:21%}
  #oa-paper .oa-p-marks .oa-p-muted {font-size:8pt}
  #oa-paper .oa-p-wave {display:block;width:100%;height:auto;margin:3mm 0;break-inside:avoid;break-after:avoid}
  #oa-paper .oa-p-angles th:first-child {width:10mm}
  #oa-paper .oa-p-angles th:nth-child(2) {width:33mm}
  #oa-paper .oa-p-angles span {display:inline-block;min-width:42mm;white-space:nowrap;padding:1mm 3mm 1mm 0}
  #oa-paper .oa-p-n {text-align:right;white-space:nowrap}
  #oa-paper .oa-p-tag {color:#214d95;font-weight:680}
  #oa-paper .oa-p-palette {display:inline-block;margin-right:1.6mm;white-space:nowrap}
  #oa-paper .oa-p-palette i {display:inline-block;vertical-align:middle;width:4mm;height:2.4mm;border:.25pt solid #45546d55}
  #oa-paper tr {break-inside:avoid}
  #oa-paper thead {display:table-header-group}
  #oa-paper .oa-p-muted {color:#5d6b80}
  #oa-paper .oa-p-block {margin-top:6mm;font-size:12pt;font-weight:680;break-after:avoid}
}
`;

type Point = { x: number; y: number };
const pt = (p: Point) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;

// Repeated SVG patterns can embed a separate bitmap per panel in a printed
// PDF. Draw a sparse, rotation-aware matrix grid using vector line segments.
function matrixGlyph(box: Point[]) {
  const [a, b, c, d] = box;
  const hatch = (from: Point, to: Point, opposite: Point) => {
    const dx = to.x - from.x,
      dy = to.y - from.y;
    const count = Math.min(24, Math.max(2, Math.ceil(Math.hypot(dx, dy) / 12)));
    let path = '';
    for (let i = 1; i < count; i++) {
      const at = (p: Point) => pt({ x: p.x + (dx * i) / count, y: p.y + (dy * i) / count });
      path += 'M' + at(from) + 'L' + at(opposite);
    }
    return path;
  };
  return `<path stroke="#b2bed0" stroke-width="1" d="${hatch(a, b, d)}${hatch(b, c, a)}"/><polygon points="${box.map(pt).join(' ')}"/>`;
}

// Search adjacent lanes before moving a label farther away. A leader makes
// stacked fixtures and coincident anchors legible in a front projection.
function labelPosition(origin: Point, used: Point[]) {
  for (let r = 0; r < 8; r++) {
    for (let j = -r; j <= r; j++) {
      for (const side of [-1, 1]) {
        const x = Math.max(42, Math.min(1158, origin.x + 45 * j));
        const y = Math.max(12, Math.min(483, origin.y + side * (23 + 23 * (r - Math.abs(j)))));
        if (!used.some((p) => Math.abs(p.x - x) < 44 && Math.abs(p.y - y) < 21)) return { x, y };
      }
    }
  }
  return origin;
}

function elevation(show: Show, first: number, last: number) {
  const { width, height } = show.venue;
  const scale = Math.min(1070 / width, 404 / height);
  const left = 600 - (width * scale) / 2,
    base = 247 + (height * scale) / 2;
  const project = (p: Point) => ({ x: left + p.x * width * scale, y: base - (1 - p.y) * height * scale });
  const step = Math.max(1, Math.ceil(50 / scale));
  let grid = '',
    shapes = '',
    leaders = '',
    labels = '';
  const used: Point[] = [];
  for (let i = 0; i <= width; i += step) {
    const x = left + i * scale;
    grid += `<path d="M${x} ${base}v-${height * scale}"/><text x="${x}" y="${base + 54}">${i} m</text>`;
  }
  for (let i = 0; i <= height; i += step) {
    const y = base - i * scale;
    grid += `<path d="M${left} ${y}h${width * scale}"/><text x="${left - 32}" y="${y + 5}">${i} m</text>`;
  }
  for (let i = first; i < last; i++) {
    const f = show.fixtures[i],
      color = ink[f.group];
    const points = computeFixtureLedCoords(f).map(project);
    const anchor =
      f.kind === 'ring'
        ? points[Math.floor((points.length * ((i - first) % 3)) / 3)]
        : f.kind === 'arch'
          ? points[Math.floor(points.length / 2)]
          : f.kind === 'window'
            ? points[0]
            : project(f);
    const shape =
      points.length === 1
        ? `<circle r="6" fill="white"/>${f.kind === 'moving_head' ? '<path d="M-10 -3v8q10 11 20 0v-8M0 11v5"/>' : ''}`
        : '';
    shapes += `<g stroke="${color}" stroke-width="${shape ? 2.4 : 3.6}" fill="none" ${f.enabled ? '' : 'stroke-dasharray="3 3"'}>`;
    if (shape) {
      shapes += `<g transform="translate(${pt(anchor)})">${shape}</g>`;
    } else if (f.kind === 'matrix') {
      const box = [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ].map(([dx, dy]) => {
        const a = (f.rotation * Math.PI) / 180;
        return project({
          x: f.x + dx * f.width * Math.cos(a) - dy * f.height * Math.sin(a),
          y: f.y + dx * f.width * Math.sin(a) + dy * f.height * Math.cos(a),
        });
      });
      shapes += matrixGlyph(box);
    } else {
      const close = ['ring', 'window'].includes(f.kind) ? 'Z' : '';
      shapes += `<path d="M${points.map(pt).join(' ')}${close}"/>`;
    }
    shapes += '</g>';
    const label = labelPosition(anchor, used);
    used.push(label);
    const w = i > 998 ? 40 : i > 98 ? 32 : 24;
    leaders += `<path d="M${pt(anchor)}L${pt(label)}" stroke="${color}" stroke-width="1.2"/>`;
    labels += `<g transform="translate(${pt(label)})"><rect x="${-w / 2}" y="-10" width="${w}" height="19" rx="4"
      fill="white" stroke="${color}" stroke-width="1.2"/><text y="4" fill="${color}">${i + 1}</text></g>`;
  }
  return `<svg class="oa-p-plot" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 514" text-anchor="middle" font-size="14">
    <g stroke="#d4dbe7" fill="#52647b" stroke-width=".3">${grid}</g>
    <rect x="${left}" y="${base - height * scale}" width="${width * scale}" height="${height * scale}" fill="none" stroke="#8495ad"/>
    <path d="M${left} ${base}h${width * scale}" stroke="#273959" stroke-width="2"/>
    ${shapes}${leaders}<g font-size="13" font-weight="650">${labels}</g></svg>`;
}

const no = (value: string | number) => `<td class="oa-p-n">${value}</td>`;
const tag = (n: number) => `<td class="oa-p-tag">${n}</td>`;
const label = (f: Fixture) =>
  `<td>${esc(f.name)}${f.enabled ? '' : ' <span class="oa-p-muted">(off)</span>'}</td>`;
const addr = (u: number, c: number) => `${u}.${String(c).padStart(3, '0')}`;
function table(headers: string[], rows: string[]) {
  const cells = headers.map((name) =>
    name.startsWith('#') ? `<th class="oa-p-n">${name.slice(1)}</th>` : `<th>${name}</th>`,
  );
  return `<table><thead><tr>${cells.join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

type MarkGroup = { call: MarkPlan; ids: string[] };

/** One common time scale makes the space between waves visible. Keep full
 * numeric tables for long stacks, which would make a single axis illegible. */
function markWaves(show: Show, groups: MarkGroup[], patch: Map<string, number>) {
  const waves = groups.filter(({ call }) => call.status !== 'blocked');
  if (!waves.length || waves.some(({ call }) => call.target !== waves[0].call.target)) return '';
  const target = waves[0].call.target;
  const due = show.cues[target].time;
  const first = Math.min(...waves.map(({ call }) => show.cues[call.dark].time));
  const last = Math.max(due, ...waves.map(({ call }) => call.ready));
  const x = (t: number) => +(160 + (710 * (t - first)) / (last - first)).toFixed(3);
  const height = waves.length * 26 + 76;
  const tick = (t: number) => Number(t.toFixed(3)) + ' s';
  const axis = Array.from({ length: 5 }, (_, i) => {
    const t = first + ((last - first) * i) / 4;
    return `<path stroke="#cdd5df" d="M${x(t)} 38V${height - 26}"/>
      <text x="${x(t)}" y="31" text-anchor="middle">${tick(t)}</text>`;
  }).join('');
  const bars = waves
    .map(({ call: p, ids }, i) => {
      const y = 52 + i * 26;
      const label = plotNumbers(ids, patch);
      const color = p.status === 'ready' ? '#214d95' : '#a43d18';
      return `<g transform="translate(0 ${y})">
      <text x="8" y="4" font-weight="650">${label.length <= 10 ? '#' + label : ids.length + ' fixtures'}</text>
      <text x="140" y="4" text-anchor="end">${esc(p.mark.mode)}</text>
      <path d="M${x(Math.min(p.blackAt, due))} 0H${x(due)}" stroke="#dce5f0" stroke-width="11"/>
      <path d="M${x(p.start)} 0H${x(p.end)}" stroke="${color}" stroke-width="11"/>
      <path d="M${x(p.end)} 0H${x(p.ready)}" stroke="#2c9285" stroke-width="11"/>
      <path d="M${x(p.start)} -7v14" stroke="${color}" stroke-width="1.5"/>
      <text x="1008" y="4" text-anchor="end" fill="${color}">${p.status === 'ready' ? 'Ready ' + tick(p.ready) : 'Short ' + tick(-p.margin)}</text>
    </g>`;
    })
    .join('');
  return `<svg class="oa-p-wave" viewBox="0 0 1020 ${height}" font-size="12" fill="#364963" role="img" aria-label="Mark timing for cue ${target + 1}">
    <text x="8" y="14" font-weight="700">Cue ${target + 1} · Timeline</text>
    <g font-size="11"><rect x="676" y="4" width="11" height="9" fill="#dce5f0"/><text x="691" y="13">Dark window</text>
      <rect x="783" y="4" width="11" height="9" fill="#a43d18"/><text x="798" y="13">Short · skipped</text>
      <rect x="885" y="4" width="11" height="9" fill="#214d95"/><text x="900" y="13">Move</text>
      <rect x="951" y="4" width="11" height="9" fill="#2c9285"/><text x="967" y="13">Settle</text></g>
    ${axis}${bars}
    <path stroke="#19273e" stroke-width="1.8" d="M${x(due)} 38V${height - 21}"/>
    <text x="${x(due)}" y="${height - 5}" text-anchor="middle" font-weight="700">GO · ${tick(due)}</text></svg>`;
}

// Group identical calls by fixture range so a single move for 200 heads
// fits on one line. Keep separate rows when the available darkness differs.
function markSheet(show: Show, calls: MarkPlan[]) {
  const stack = stackMargins(show);
  const indices = new Map(show.cues.map((cue, i) => [cue.id, i]));
  const groups = new Map<string, MarkGroup>();
  const patch = new Map(show.fixtures.map((f, i) => [f.id, i + 1]));
  for (const call of calls) {
    const { target, dark, blackAt, source, start, end, ready, status, reason, mark } = call;
    const key = JSON.stringify([
      target,
      dark,
      blackAt,
      source,
      start,
      end,
      ready,
      status,
      reason,
      mark.mode,
      mark.from,
      mark.delay,
      mark.duration,
      mark.settle,
      mark.lanes,
    ]);
    if (!groups.has(key)) groups.set(key, { call, ids: [] });
    groups.get(key)!.ids.push(call.id);
  }
  const seconds = (n: number) => Number(n.toFixed(6));
  const rows: string[] = [];
  let previous = -1;
  for (const { call: p, ids } of groups.values()) {
    const { mode, from, lanes, delay, duration, settle } = p.mark;
    const destination = show.cues[p.target];
    const index = from ? (indices.get(from) ?? -1) : p.source;
    const source = show.cues[index];
    const call = source
      ? 'Cue ' + (source.callNumber ?? index + 1) + ' · ' + esc(source.name)
      : from
        ? 'Missing · ' + esc(from)
        : '—';
    const live = stack(p);
    const status = p.status === 'ready' ? 'oa-p-ready' : 'oa-p-alert';
    const timing =
      p.status === 'blocked'
        ? no('—') + no('—') + no('—')
        : no(seconds(p.start)) + no(seconds(p.end)) + no(seconds(p.ready));
    const fixtures =
      ids.length === 1
        ? ['#' + (p.fixture + 1) + ' · ' + esc(show.fixtures[p.fixture].name)]
        : plotNumbers(ids, patch).split(', ');
    // Fragmented ranges can run longer than a page. Repeat the call for
    // each run of up to 16 ranges to keep every printed row self-contained.
    for (let i = 0; i < fixtures.length; i += 16) {
      const change = previous !== p.target ? ' class="oa-p-change"' : '';
      previous = p.target;
      rows.push(`<tr${change}>
        <td><strong>Cue ${p.target + 1}</strong> · ${esc(destination.name)}<br/>${seconds(destination.time)} s</td>
        <td>${fixtures.slice(i, i + 16).join(', ')}</td>
        <td><strong>${esc(mode)}</strong> · ${call}<br/><span class="oa-p-muted">${p.dark >= 0 ? 'Dark · cue ' + (p.dark + 1) + ' · ' + seconds(p.blackAt) + ' s' : ''}</span></td>
        <td>${esc(lanes.join(', '))}</td>
        ${no([delay, duration, settle].map(seconds).join(' / '))}${timing}
        ${no(p.status === 'blocked' ? '—' : seconds(p.margin))}
        ${no(live === undefined ? '—' : live < -1e-6 ? '<span class="oa-p-alert">' + seconds(live) + '</span>' : seconds(live))}
        <td><span class="${status}">${p.status.toUpperCase()}</span>${p.status === 'ready' ? ' · Fits on timeline' : ' · ' + esc(p.reason)}
        ${live !== undefined && live < -1e-6 ? '<br/><span class="oa-p-alert">Early Live stack trigger</span>' : ''}</td></tr>`);
    }
  }
  return (
    (groups.size <= 10 ? markWaves(show, [...groups.values()], patch) : '') +
    '<div class="oa-p-parts oa-p-marks">' +
    table(
      [
        'Destination',
        'Fixtures',
        'Mode and source',
        'Attributes',
        '#Delay / move / settle',
        '#Start',
        '#End',
        '#Ready',
        '#Margin',
        '#Auto',
        'Status and notes',
      ],
      rows,
    ) +
    '</div>'
  );
}

function partBar(cue: Cue, part: CuePart) {
  const span = cueDuration(cue);
  const x = (value: number) => (span ? Number(((120 * value) / span).toFixed(3)) : 0);
  const start = x(part.delay),
    end = x(part.delay + part.duration);
  const color = part.lanes.includes('color')
    ? '#843a8d'
    : part.lanes.includes('up')
      ? '#097365'
      : part.lanes.includes('down')
        ? '#ae4620'
        : part.lanes.some((l) => l === 'position' || l === 'pan' || l === 'tilt')
          ? '#2556a2'
          : '#916318';
  const shape =
    part.duration === 0 || part.ease === 'hold'
      ? `<path fill="${color}" d="M${end} 1l4 5-4 5-4-5z"/>`
      : `<rect x="${start}" y="3" width="${Math.max(1, end - start)}" height="6" fill="${color}"/>`;
  return `<svg viewBox="-4 0 128 12" aria-hidden="true"><path stroke="#d1dbea" stroke-width="2" d="M0 6h120"/>
    ${shape}<path stroke="#243c62" d="M${x(cue.fade)} 0v12"/></svg>`;
}

function plan(show: Show): string {
  validateShow(show);
  const patch = buildPatch(show.fixtures);
  const { circuits, watts, cable } = summarize(show.fixtures);
  const { width, height, depth } = show.venue;
  const date = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  const head = (title: string) => `<div class="oa-p-topline"><div class="oa-p-title">${title}</div>
    <div class="oa-p-meta"><strong>${esc(show.name)}</strong><br/>Open Ambilight &nbsp; / &nbsp; ${date}</div></div>`;
  const specs = (items: string[]) =>
    `<div class="oa-p-specs">${items.map((item) => `<span>${item}</span>`).join('')}</div>`;
  const sheets: string[] = [];
  const total = show.fixtures.length;
  const batch = 80;
  for (let i = 0; i < Math.max(total, 1); i += batch) {
    const last = Math.min(total, i + batch);
    const range = total > batch ? ` &nbsp; / &nbsp; Fixtures ${i + 1}–${last}` : '';
    const legend = roles
      .filter((r) => show.fixtures.slice(i, last).some((f) => f.group === r))
      .map(
        (r) =>
          `<span><i class="oa-p-dot" style="background:${ink[r]}"></i>${groups[r]} ${num(show.levels[r] * 100)}%</span>`,
      )
      .join('');
    sheets.push(
      head('Front elevation' + range) +
        specs([
          `${num(width)} m wide × ${num(height)} m high × ${num(depth)} m deep`,
          `${num(total)} fixtures`,
          `${num(patch.pixels)} pixels`,
          `${num(patch.universes.length)} universes`,
          patch.valid
            ? 'No patch conflicts'
            : `<strong class="oa-p-alert">${patch.errors.length} patch issues</strong>`,
        ]) +
        elevation(show, i, last) +
        `<div class="oa-p-legend">${legend}</div>
      <div class="oa-p-caption">Audience view. Read distances from the left edge and floor. Dashed symbols show disabled fixtures. Numbers match the patch schedule.</div>`,
    );
  }

  const patchRows = patch.rows.map(({ fixture: f, endUniverse, endChannel, errors }, i) => {
    const end = errors.length ? 'Check' : addr(endUniverse, endChannel);
    const error = errors.length ? `<div class="oa-p-alert">${esc(errors.join(' '))}</div>` : '';
    const position = [f.x * width, f.depth * depth, (1 - f.y) * height].map(num).join(' / ');
    const mode = f.personality;
    const profile = mode
      ? `${mode.manufacturer} ${mode.name} · ${mode.mode} (${mode.channels.length} ch)`
      : profiles[f.profile];
    return `<tr>${tag(i + 1)}${label(f)}<td>${kinds[f.kind]}${error}</td><td>${esc(profile)}</td>${no(num(f.ledCount))}
      ${no(addr(f.dmxUniverse, f.dmxChannel))}${no(end)}<td>${esc(f.circuit) || '—'}</td>
      ${no(num(f.watts))}${no(num(f.cable))}${no(position)}</tr>`;
  });
  if (total) {
    sheets.push(
      head('Patch schedule') +
        specs([
          `${num(patch.channels)} channels`,
          'One-based universe.channel',
          'Position in meters from the left edge, front and floor',
        ]) +
        table(
          [
            'No.',
            'Fixture',
            'Type',
            'Profile',
            '#Pixels',
            '#Start',
            '#End',
            'Circuit',
            '#Watts',
            '#Cable m',
            '#Left / Depth / Height',
          ],
          patchRows,
        ),
    );
  }

  const modes = new Map<string, { mode: NonNullable<Fixture['personality']>; ids: string[] }>();
  for (const { id, personality: mode } of show.fixtures) {
    if (!mode) continue;
    const key = JSON.stringify(mode);
    if (!modes.has(key)) modes.set(key, { mode, ids: [] });
    modes.get(key)!.ids.push(id);
  }
  for (const { mode, ids } of modes.values()) {
    const rows = mode.channels.map((ch, i) => {
      const raw = ['off', 'fixed', 'gobo', 'wheel', 'shutterOpen'].includes(ch.role);
      return `<tr>${tag(i + 1)}<td>${esc(ch.name)}</td><td>${esc(ch.role)}</td>${no(ch.cell ? num(ch.cell) : '—')}${no(raw ? num(ch.value ?? 0) : ch.range ? ch.range[0] + '–' + ch.range[1] : '—')}</tr>`;
    });
    sheets.push(
      head('Channel assignments') +
        specs([
          esc(mode.manufacturer + ' ' + mode.name + ' · ' + mode.mode),
          num(mode.channels.length) + ' slots',
          'Fixtures ' + fixtureNumbers(ids, show.fixtures),
        ]) +
        '<div class="oa-p-caption">Offsets begin at 1. Confirm every assignment against the installed mode. Off sends 0. Fixed values clear on blackout. Wheel and gobo use the listed DMX values independently of the preview.</div>' +
        table(['Slot', 'Channel', 'Assignment', '#Cell', '#Raw value'], rows),
    );
  }
  const loads = Array.from(
    circuits,
    ([name, c]) => `<tr><td>${esc(name)}</td>${no(num(c.count))}${no(num(c.watts))}${no(num(c.cable))}</tr>`,
  );
  loads.push(
    `<tr><td><strong>All circuits</strong></td>${no(num(total))}${no(num(watts))}${no(num(cable))}</tr>`,
  );
  const focus = show.fixtures.flatMap((f, i) => {
    if (f.kind !== 'moving_head' && f.kind !== 'spot' && f.profile !== 'head' && !f.focus) return [];
    return [
      `<tr>${tag(i + 1)}${label(f)}<td>${groups[f.group]}</td>${no(num(f.pan) + '°')}${no(num(f.tilt) + '°')}
      ${no(f.zoom === undefined ? '—' : num(f.zoom) + '°')}${no(f.focusDistance === undefined ? '—' : num(100 * f.focusDistance) + '%')}
      <td>${esc(f.focus) || '—'}</td></tr>`,
    ];
  });
  if (total) {
    sheets.push(
      head('Circuits and focus') +
        '<div class="oa-p-caption">Planning totals include disabled fixtures. Template ratings and lengths are examples. Check each entry against the installed rig.</div>' +
        table(['Circuit', '#Fixtures', '#Entered watts', '#Cable m'], loads) +
        (focus.length
          ? '<div class="oa-p-block">Base focus</div><div class="oa-p-caption">Recorded cues can override these angles. Live movement effects apply after cue focus.</div>' +
            table(['No.', 'Fixture', 'Group', '#Pan', '#Tilt', '#Zoom', '#Lens focus', 'Focus note'], focus)
          : ''),
    );
  }

  const details = cueDetails(show);
  const multipart = details.some(({ cue }) => cue.transition?.parts);
  const seconds = (n: number) => Number(n.toFixed(4));
  const cueRows = details.map(({ number, cue, start, length, palettes, layers, stackTrigger }) => {
    const swatches = palettes
      .map(
        (cols) =>
          `<span class="oa-p-palette">${cols.map((c) => `<i style="background:${esc(c)}"></i>`).join('')}</span>`,
      )
      .join('');
    return `<tr>${tag(cue.callNumber ?? number)}${no(start)}<td><strong>${esc(cue.name)}</strong><br/>${swatches}</td>${no(num(length))}${no(seconds(cue.fade))}${multipart ? no(seconds(cueDuration(cue))) : ''}
      <td>${esc(stackTrigger)}</td><td>${layers.map(esc).join('<br/>') || 'No active layers'}</td><td class="oa-p-notes">${esc(cue.notes) || '—'}</td></tr>`;
  });
  const targets = details.flatMap(({ number, cue, focus }) => {
    const lines: string[] = [];
    for (let i = 0; i < focus.length; i += 16) {
      const angles = focus.slice(i, i + 16).map((a) => `<span>${esc(a)}</span>`);
      lines.push(`<tr>${tag(cue.callNumber ?? number)}<td>${esc(cue.name)}</td><td>${angles.join('')}</td></tr>`);
    }
    return lines;
  });
  sheets.push(
    head('Cue sheet') +
      specs([
        `${show.cues.length} cues`,
        `${timecode(show.duration)} running time`,
        `${num(show.bpm)} BPM`,
        `Grand master ${num(show.master * 100)}%`,
      ]) +
      '<div class="oa-p-caption">Start and length follow the track. In Live stack, call the first cue with GO. Time and beats count from the previous GO. Follow waits for the base fade and all parts to finish. Audio triggers need a fresh rise to the threshold.</div>' +
      table(
        [
          'Cue',
          '#Start',
          'Look',
          '#Length s',
          '#Fade s',
          ...(multipart ? ['#Finish s'] : []),
          'Live stack',
          'Active layers and sound input',
          'Notes',
        ],
        cueRows,
      ) +
      (targets.length
        ? '<div class="oa-p-block">Recorded focus</div><div class="oa-p-caption">Angles are pan / tilt by fixture number. Other fixtures use their base focus.</div>' +
          '<div class="oa-p-angles">' +
          table(['Cue', 'Look', 'Fixture angles'], targets) +
          '</div>'
        : ''),
  );
  const calls = planMarks(show);
  if (calls.length) {
    const ready = calls.filter((p) => p.status === 'ready').length;
    sheets.push(
      head('Mark calls') +
        specs([
          calls.length + (calls.length === 1 ? ' mark' : ' marks'),
          ready + ' ready',
          calls.length - ready + ' skipped',
          num(show.bpm) + ' BPM',
        ]) +
        '<div class="oa-p-caption">Times in seconds on the timeline. Only ready marks run. Short calls show the requested move. Margin measures time from settled to destination. Auto shows the same margin for sequential Live stack triggers at project tempo. Rehearse manual and audio calls.</div>' +
        markSheet(show, calls),
    );
  }
  let previousSource = '';
  const parts = Array.from(partRows(show), ({ slot, number, cue, part, fixtures, scale }) => {
    const source = slot === undefined ? 'Cue ' + (cue.callNumber ?? number) : 'Slot ' + slot + ' · Step ' + number;
    const change = previousSource !== source ? ' class="oa-p-change"' : '';
    previousSource = source;
    const start = seconds(scale * part.delay);
    const duration = seconds(scale * part.duration);
    const finish = seconds(scale * (part.delay + part.duration));
    return `<tr${change}><td><strong>${source}</strong> · ${esc(cue.name)}</td>${tag(part.number)}<td>${esc(part.name)}</td>
      <td>${fixtures}</td><td>${esc(part.lanes.join(', '))}</td><td>${esc(part.ease)}</td>
      <td>${partBar(cue, part)}</td>${no(start)}${no(duration)}${no(finish)}</tr>`;
  });
  if (parts.length)
    sheets.push(
      head('Cue parts') +
        specs([parts.length + (parts.length === 1 ? ' part' : ' parts'), num(show.bpm) + ' BPM']) +
        '<div class="oa-p-caption">Each scale runs from GO to the end of the transition. Ticks mark base fades. Diamonds mark snaps. Chase windows fit the step at this tempo. See the production ZIP for individual overrides.</div>' +
        '<div class="oa-p-parts">' +
        table(
          [
            'Look',
            'Part',
            'Name',
            'Fixtures',
            'Attributes',
            'Curve',
            'From GO',
            '#Start s',
            '#Window s',
            '#End s',
          ],
          parts,
        ) +
        '</div>',
    );
  return `<style>${css}</style>` + sheets.map((body) => `<div class="oa-p-sheet">${body}</div>`).join('');
}

let previous: (() => void) | undefined;
export function printPlan(show: Show): void {
  previous?.();
  const root = document.createElement('div');
  root.id = 'oa-paper';
  root.innerHTML = plan(show);
  document.body.append(root);
  const cleanup = () => {
    window.removeEventListener('afterprint', cleanup);
    root.remove();
    previous = undefined;
  };
  previous = cleanup;
  window.addEventListener('afterprint', cleanup);
  try {
    window.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
