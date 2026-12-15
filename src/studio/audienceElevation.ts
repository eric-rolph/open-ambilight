import { type Sweep, summarize } from './audienceReview';
import type { OccupiedArea } from './audienceRecords';
import { esc } from './ui';

export function runs(values: number[]) {
  const parts: string[] = [];
  for (let i = 0; i < values.length; i++) {
    const start = values[i];
    while (values[i + 1] === values[i] + 1) i++;
    parts.push(start === values[i] ? String(start) : start + '–' + values[i]);
  }
  return parts.join(', ') || 'None flagged';
}

// Project the swept height interval on the elevation. Bound it against the
// chart frame before drawing. Only the volume tests account for lateral aim.
export function elevation(
  s: Sweep,
  source: number,
  height: number,
  focus: number,
  areas: OccupiedArea[],
  compact: boolean,
) {
  const { rows, sources, slopes } = s,
    hits = summarize(s, source);
  const active = (i: number) => source < 0 || source === i;
  const width = compact ? 470 : 860,
    top = 24,
    bottom = 265,
    right = width - 22,
    left = 48;
  const lower = Math.min(-3, ...areas.map((a) => a.rise - 1));
  const upper = Math.max(
    rows.length ? 38 : 12,
    ...areas.map((a) => a.rise + a.height + 1),
    ...sources.map((p) => p.height + 3),
    ...rows.map((r) => r.rise + height + 2),
  );
  const near = Math.min(
    -5,
    ...sources.map((p) => p.distance - 3),
    ...areas.map((a) => a.distance - a.depth / 2 - 1),
  );
  const far = Math.max(
    rows.length ? 95 : 10,
    ...areas.map((a) => a.distance + a.depth / 2 + 1),
    ...sources.map((p) => p.distance + 5),
  );
  const x = (v: number) => left + ((right - left) * (v - near)) / (far - near);
  const y = (v: number) => bottom - ((bottom - top) * (v - lower)) / (upper - lower);
  const step = x(1.22) - x(0);
  const tick = (span: number) =>
    [2, 5, 10, 20, 50, 100, 250, 500, 1000].find((d) => d >= span / (compact ? 5 : 7)) ?? 1000;
  let grid = '';
  const dh = tick(upper - lower),
    dd = tick(far - near);
  for (let h = Math.ceil(lower / dh) * dh; h <= upper; h += dh)
    grid += `<path d="M${left} ${y(h)}H${right}" stroke="${h ? '#2b3041' : '#555c72'}"/><text x="${left - 8}" y="${y(h) + 4}" text-anchor="end">${h} m</text>`;
  for (let d = 0; d <= far; d += dd)
    grid += `<path d="M${x(d)} ${top}V${bottom}" stroke="#303549" stroke-dasharray="2 4"/><text x="${x(d)}" y="286" text-anchor="middle">${d ? d + ' m' : 'Apron'}</text>`;
  const beams = sources
    .map((p, i) => {
      if (!active(i)) return '';
      const a = slopes[i],
        sx = x(p.distance),
        sy = y(p.height);
      if (!a)
        return `<circle cx="${sx}" cy="${sy}" r="5" fill="#ffcf87"/><title>Unresolved source ${i + 1}</title>`;
      // Clip in distance, including breakpoints on both edges.
      const distances = [p.distance, far];
      for (const m of [a.low, a.high])
        if (m)
          for (const v of [lower, upper]) {
            const d = p.distance + (v - p.height) / m;
            if (d > p.distance && d < far) distances.push(d);
          }
      distances.sort((a, b) => a - b);
      const points = (m: number) =>
        distances.map((d) => [
          x(d),
          y(Math.max(lower - 1, Math.min(upper + 1, p.height + m * (d - p.distance)))),
        ]);
      return `<polygon fill="#b29aff" fill-opacity="${0.19 / Math.max(1, Math.sqrt(source < 0 ? sources.length : 1))}" points="${[...points(a.low), ...points(a.high).reverse()].join(' ')}"/>
 ${[...new Set([a.low, a.high])].map((m) => `<polyline fill="none" stroke="#c2a6ff" stroke-opacity=".72" stroke-width="1.5" points="${points(m).join(' ')}"/>`).join('')}
 <circle cx="${sx}" cy="${sy}" r="3.8" fill="#eadfff"/>`;
    })
    .join('');
  const boxes = areas
    .map(
      (a, i) =>
        `<rect x="${x(a.distance - a.depth / 2)}" y="${y(a.rise + a.height)}" width="${x(a.depth) - x(0)}" height="${y(0) - y(a.height)}" stroke="${hits.areas.includes(i) ? '#ffae86' : '#84b6d7'}" fill="#8fafd626" stroke-dasharray="4 2"><title>${esc(a.name)}</title></rect>`,
    )
    .join('');
  const steps = rows
    .map(({ row, distance, rise }) => {
      const sx = x(distance) - step / 2,
        sy = y(rise),
        flag = hits.audience.includes(row);
      return `<rect x="${sx}" y="${sy}" width="${step + 0.4}" height="${bottom - sy}" fill="#30384f"/>
 <rect x="${sx}" y="${y(rise + height)}" width="${Math.max(1, step - 0.7)}" height="${sy - y(rise + height)}" fill="${flag ? '#ff897d' : '#7487a8'}"/>
 ${row >= 8 && row <= 15 ? `<rect x="${sx}" y="${sy + 2}" width="${step}" height="4" fill="${hits.crew.includes(row) ? '#ffce86' : '#99a3bd'}"/>` : ''}`;
    })
    .join('');
  const r = rows[focus - 1];
  const marker = r
    ? `<path d="M${x(r.distance)} ${top + 5}V${bottom}" stroke="#fff" stroke-dasharray="3 3"/><circle cx="${x(r.distance)}" cy="${y(r.rise + height)}" r="4" stroke="#fafaff" stroke-width="2" fill="#191827"/>
 <text x="${x(r.distance)}" y="17" text-anchor="middle" style="fill:#fff">Row ${focus}</text>
 <text x="${x(rows[10].distance)}" y="${y(rows[10].rise) + 21}" text-anchor="middle" style="fill:#ffda99">Mix</text>
 ${rows.map((r) => `<rect data-row="${r.row}" fill="transparent" x="${x(r.distance) - step / 2}" y="${top}" width="${step + 0.2}" height="${bottom - top}"><title>Row ${r.row} · ${r.rise.toFixed(1)} m</title></rect>`).join('')}`
    : '';
  return `<svg class="ar-profile" viewBox="0 0 ${width} 300" role="img" aria-label="Side elevation with height above deck and distance from apron in metres. Possible audience overlaps at rows ${runs(hits.audience)}">
 <defs><clipPath id="ar-bounds"><rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}"/></clipPath></defs>
 ${grid}<g clip-path="url(#ar-bounds)">${beams}${steps}${boxes}</g>${marker}</svg>`;
}
