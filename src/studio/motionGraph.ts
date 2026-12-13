import { clamp, type Layer, type Show } from './model';
import { parameters, axes, type Parameter } from './figures';
import { atBeat, nextAt } from './motionEdit';
import { colorBand, digits, displayBeats } from './motionView';
import type { Choreography } from './choreography';
import { clock, esc } from './ui';
import { beatTicks, songGrid } from './songTiming';

function path(
  curve: Choreography,
  layer: Layer,
  p: Parameter,
  x: (at: number) => number,
  y: (v: number) => number,
) {
  const points = curve.keys.map((k) => [x(k.at), y(atBeat(layer, curve, k.at)[p])]);
  let d = 'M' + points[0].join(' ');
  points.slice(1).forEach(([right, height], i) => {
    const [left, prev] = points[i],
      ease = curve.keys[i].ease;
    const third = (right - left) / 3;
    d +=
      ease === 'hold'
        ? 'H' + right + 'V' + height
        : ease === 'linear'
          ? 'L' + right + ' ' + height
          : 'C' +
            (left + third) +
            ' ' +
            prev +
            ',' +
            (right - third) +
            ' ' +
            height +
            ',' +
            right +
            ' ' +
            height;
  });
  return { d, points };
}
export function sparkline(c: Choreography, l: Layer) {
  const { d } = path(
    c,
    l,
    'level',
    (t) => (t * 80) / c.beats,
    (v) => 21 - v * 18,
  );
  return `<svg aria-hidden="true" width="100%" height="23" viewBox="0 0 80 23" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.7" vector-effect="non-scaling-stroke"/></svg>`;
}
export function drawCurve(svg: SVGSVGElement, l: Layer, c: Choreography, p: Parameter, active: number) {
  const w = svg.clientWidth,
    h = svg.clientHeight;
  if (!w || !h) return;
  const [, lo, hi, color] = parameters[p];
  const x = (t: number) => 10 + ((w - 20) * t) / c.beats;
  const lane = (a: Parameter) => (v: number) =>
    h - 12 - ((h - 40) * (v - parameters[a][1])) / (parameters[a][2] - parameters[a][1]);
  const { d, points } = path(c, l, p, x, lane(p));
  let step = 0.125;
  while (c.beats / step > (w - 20) / 41) step *= 2;
  const endText = displayBeats(c.beats);
  let lines = '';
  for (let t = 0; t < c.beats; t += step) {
    const px = x(t);
    lines += `<path d="M${px} 21V${h - 12}" stroke="${t % 4 ? '#2a2c39' : '#393c4e'}"/>${px < w - 18 - 6.8 * (endText.length + digits(t).length) ? `<text x="${px}" y="13">${digits(t)}</text>` : ''}`;
  }
  const extra = axes
    .filter((a) => a !== p && c.keys.some((k) => k[a] !== undefined))
    .map(
      (a) =>
        `<path d="${path(c, l, a, x, lane(a)).d}" stroke="${parameters[a][3]}" stroke-width="1.25" opacity=".27" fill="none"/>`,
    )
    .join('');
  const circles = points
    .map(
      ([px, py], i) =>
        `<g data-knot="${i}"><circle cx="${px}" cy="${py}" r="10" fill="transparent"/><circle cx="${px}" cy="${py}" r="${i === active ? 6 : 4}" fill="${i === active ? color : '#171924'}" stroke="${i === active ? 'white' : color}" stroke-width="2"/></g>`,
    )
    .join('');
  svg.innerHTML = `<defs><linearGradient id="cm-fill" x1="0" x2="0" y1="0" y2="1"><stop stop-color="${color}" stop-opacity=".22"/><stop offset="1" stop-color="${color}" stop-opacity=".03"/></linearGradient></defs>
 <g font-size="10" fill="#acb0c5">${lines}<text x="${w - 10}" y="13" text-anchor="end">${endText}</text></g>
 ${[lo, (lo + hi) / 2, hi].map((v) => `<path d="M10 ${lane(p)(v)} H${w - 10}" stroke="#393a48" stroke-dasharray="3 4"/>`).join('')}
 <path fill="url(#cm-fill)" d="${d}V${h - 12}H10Z"/>${extra}
 <path d="${d}" stroke-width="2.3" stroke="${color}" fill="none"/>${l.choreography ? circles : `<text x="50%" y="55%" text-anchor="middle" fill="#dadbf3">Double-click to draw or choose a shape</text>`}`;
}

export function overview(s: Show, peaks: Float32Array | undefined) {
  return `<canvas id="cm-envelope"></canvas>${s.cues.map((c, i) => `<button type="button" data-cm-cue="${i}" aria-label="${esc(c.name)}" title="${clock(c.time, true)} · ${esc(c.name)}" style="width:${(100 * (nextAt(s, i) - c.time)) / s.duration}%;--band:${colorBand(c.layers[0])}"></button>`).join('')}<i id="cm-songhead"></i>`;
}
export function waveform(
  canvas: HTMLCanvasElement,
  s: Pick<Show, 'duration' | 'bpm'>,
  peaks?: Float32Array,
  grid = songGrid(s),
) {
  const w = (canvas.width = Math.round(canvas.clientWidth * 2)),
    h = (canvas.height = Math.round(canvas.clientHeight * 2));
  if (!w || !h) return;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#969ebf';
  if (peaks?.length) {
    for (let x = 0; x < w; x += 3) {
      const start = Math.floor((x * peaks.length) / w),
        end = Math.min(peaks.length, Math.ceil(((x + 3) * peaks.length) / w));
      let peak = 0;
      for (let i = start; i < end; i++) peak = Math.max(peak, peaks[i]);
      const high = clamp(peak, 0.03, 1) * (h - 12);
      ctx.fillRect(x, (h - 8 - high) / 2, 2, high);
    }
  }
  for (const tick of beatTicks(grid, s.duration, w)) {
    ctx.fillStyle = tick.major ? '#ffffff35' : '#ffffff12';
    ctx.fillRect(tick.x, 0, 1, h);
  }
}
