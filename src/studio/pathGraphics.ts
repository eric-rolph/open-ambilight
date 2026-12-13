import { clamp, type Fixture, type Venue } from './model';
import { axes, type Point } from './heads';
import { type Frame } from './engine';
import { sampleFocusPath, type FocusPath } from './focusPath';
import { endOf } from './pathEdit';

const n = (x: number) => Number(x.toFixed(2));
export type PathView = 'plan' | 'front';
export function stageMap(width: number, height: number, v: Venue, view: PathView) {
  const meter = Math.min((width - 56) / v.width, (height - 54) / (view === 'plan' ? v.depth : v.height));
  const w = Math.max(1, v.width * meter),
    h = Math.max(1, (view === 'plan' ? v.depth : v.height) * meter);
  const l = (width - w) / 2,
    t = (height - h) / 2;
  const x = (u: number) => n(l + u * w),
    y = (u: number) => n(t + (1 - u) * h);
  const project = (p: Point) => [x(p.x), y(view === 'plan' ? p.depth : 1 - p.y)];
  const read = (u: number, z: number) => {
    const v = clamp(1 - (z - t) / h);
    return { x: clamp((u - l) / w), ...(view === 'plan' ? { depth: v } : { y: 1 - v }) };
  };
  return { l, t, w, h, x, y, project, read, meter };
}
export function pointSeries(path: FocusPath, points = 160) {
  const data: { p: Point; time: number; cut: boolean }[] = [];
  const duration = endOf(path);
  for (let i = 0; i < path.keys.length - 1; i++) {
    const a = path.keys[i],
      b = path.keys[i + 1];
    const count = a.curve === 'hold' ? 1 : Math.max(3, Math.ceil((points * (b.time - a.time)) / duration));
    for (let j = 0; j < count; j++) {
      const time = a.time + ((b.time - a.time) * j) / count;
      data.push({
        p: sampleFocusPath(path, time),
        time,
        cut: !j && !!i && path.keys[i - 1].curve === 'hold',
      });
    }
  }
  data.push({ p: path.keys.at(-1)!, time: duration, cut: path.keys.at(-2)?.curve === 'hold' });
  return data;
}
export function drawPlan(
  el: SVGSVGElement,
  v: Venue,
  view: PathView,
  path: FocusPath,
  pick: number,
  heads: Fixture[],
) {
  const width = el.clientWidth,
    height = el.clientHeight;
  if (width < 60 || height < 60) return;
  const { l, t, w, h, x, y, project, meter } = stageMap(width, height, v, view);
  const series = pointSeries(path);
  const route = series.map(({ p, cut }, i) => (i && !cut ? 'L' : 'M') + project(p)).join('');
  const jumps = series
    .map(({ p, cut }, i) => (cut ? 'M' + project(series[i - 1].p) + 'L' + project(p) : ''))
    .join('');
  const step = [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100].find((m) => meter * m >= 24) ?? 100;
  let grid = '';
  const div = step * meter;
  for (let k = 1; k * div < w - 0.1; k++) grid += 'M' + n(l + k * div) + ',' + n(t) + 'v' + n(h);
  for (let k = 1; k * div < h - 0.1; k++) grid += 'M' + n(l) + ',' + n(t + h - k * div) + 'h' + n(w);
  const middle = width / 2,
    midy = height / 2;
  const marks = path.keys.map(
    (
      k,
      i,
    ) => `<g data-fpk="${i}" transform="translate(${project(k)})" class="fp-node ${i === pick ? 'fp-picked' : ''}"><title>Key ${i + 1} · ${n(k.time)} s</title>
  <circle r="14" fill="transparent" /><circle r="${i === pick ? 10 : path.keys.length < 20 ? 8 : 4}" stroke-width="1.5" />
  ${i === pick || path.keys.length < 20 ? `<text y="3.6">${i + 1}</text>` : ''}</g>`,
  );
  el.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  el.innerHTML = `<rect x="${l}" y="${t}" width="${w}" height="${h}" rx="3" fill="#182334" stroke="#445574"/>
  <path d="${grid}" stroke="#27364b"/>
  <path d="M${middle} ${t}v${h} M${l} ${midy}h${w}" stroke="#62718a" stroke-dasharray="4 5"/>
  <path d="M${l} ${t + h}h${w}" stroke="#7e91aa" stroke-width="2"/>
  <g text-anchor="middle" fill="#96a6c1" font-size="10" letter-spacing="1.5"><text x="${middle}" y="${t - 11}">${view === 'plan' ? 'UPSTAGE' : 'FRONT ELEVATION'}</text>
  <text x="${middle}" y="${t + h + 18}">${view === 'plan' ? 'AUDIENCE' : 'DECK'}</text></g>
  <path d="${heads.map((f) => 'M' + project(f) + 'h.1').join('')}" stroke="#8699bd" stroke-linecap="round" stroke-width="4"/>
  <g id="fp-rays" stroke="#7cd6ff" stroke-opacity=".2" stroke-width="1" fill="none"></g>
  <g fill="none" stroke-linecap="round"><path d="${jumps}" stroke="#ffb889" stroke-width="1.8" stroke-dasharray="4 4"/>
  <path d="${route}" stroke="#5bcec0" stroke-width="6" opacity=".12"/><path d="${route}" stroke="#6de2cd" stroke-width="2.2"/></g>
  ${marks.filter((_, i) => i !== pick).join('')}${marks[pick]}
  <g id="fp-sight" pointer-events="none" fill="none" stroke="#ffd489" stroke-width="1.7"><circle r="14"/><path d="M-20 0h10M10 0h10M0 -20v10M0 10v10"/></g>`;
}
export function speedTrace(path: FocusPath, v: Venue) {
  const points = pointSeries(path, 260),
    segments: { time: number; speed: number }[] = [];
  let peak = 0;
  for (let i = 1; i < points.length; i++) {
    const { p: a, time: t } = points[i - 1],
      { p: b, time: u, cut } = points[i];
    const speed = cut
      ? 0
      : Math.hypot((a.x - b.x) * v.width, (a.depth - b.depth) * v.depth, (a.y - b.y) * v.height) / (u - t);
    peak = Math.max(speed, peak);
    segments.push({ time: (t + u) / 2, speed });
  }
  return { segments, peak };
}
export function drawStrip(
  svg: SVGSVGElement,
  v: Venue,
  path: FocusPath,
  pick: number,
  span: number,
  duration: number,
  bpm: number,
) {
  const { clientWidth: w, clientHeight: h } = svg;
  if (w < 40 || h < 32) return;
  svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
  const x = (s: number) => n(14 + ((w - 28) * s) / span),
    floor = h - 14;
  const { segments, peak } = speedTrace(path, v);
  const trace = segments
    .map((p) => 'L' + x(p.time) + ',' + n(floor - 8 - ((floor - 32) * p.speed) / Math.max(0.001, peak)))
    .join('');
  const beat = 60 / bpm;
  let step = beat;
  while ((step * (w - 28)) / span < 16) step *= 2;
  let lines = '';
  for (let i = 0; i * step < span; i++) {
    const px = x(i * step);
    lines += `<path d="M${px} 17 V${floor}" stroke="${i % 4 ? '#292e3c' : '#44495c'}"/>`;
    if (!(i % 4) && px < w - 64)
      lines += `<text x="${px}" y="12" fill="#a3aec5" font-size="10">${n(i * step)}s</text>`;
  }
  const knots = path.keys.map(
    (p, i) =>
      `<g data-fpk="${i}" transform="translate(${x(p.time)} ${floor})" style="cursor:ew-resize"><title>Key ${i + 1} · ${n(p.time)}s</title><circle r="12" fill="transparent"/><rect x="-5" y="-5" width="10" height="10" rx="1" transform="rotate(45)" stroke="#101624" stroke-width="1.5" fill="${i === pick ? '#fff' : '#6ae4cd'}"/></g>`,
  );
  svg.innerHTML = `${lines}<path d="M14 ${floor}${trace}L${x(endOf(path))} ${floor}Z" fill="#3f879b" fill-opacity=".24"/><path d="M14 ${floor - 8}${trace}" stroke-width="1.4" stroke="#79becf" fill="none"/>
  <path d="M14 ${floor}H${x(span)}" stroke="#586279"/>
  ${duration < span ? `<rect x="${x(duration)}" y="0" width="${w - x(duration)}" height="${h}" fill="#e79555" opacity=".14"/><path d="M${x(duration)} 0V${h}" stroke="#ffae73" stroke-dasharray="4 3"/>` : ''}
  <text x="${w - 11}" y="12" text-anchor="end" font-size="10" fill="#a3aec5">${n(span)}s</text>
  ${knots.filter((_, i) => i !== pick).join('')}${knots[pick]}
  <path id="fp-playhead" d="M0 2V${h}" stroke="#ffd489" stroke-width="1.6" pointer-events="none"/>`;
  return peak;
}

export function updatePathPlot(
  svg: SVGSVGElement,
  v: Venue,
  view: PathView,
  p: Point,
  heads: Fixture[],
  frame: Frame | undefined,
) {
  if (!svg.clientWidth || !svg.querySelector('#fp-sight')) return;
  const { project } = stageMap(svg.clientWidth, svg.clientHeight, v, view);
  svg.querySelector('#fp-sight')!.setAttribute('transform', 'translate(' + project(p) + ')');
  if (!frame) return;
  let rays = '',
    sum = 0,
    valid = 0;
  const stride = Math.ceil(heads.length / 24);
  for (let i = 0; i < heads.length; i += stride) {
    const f = heads[i],
      aim = frame.aim.get(f.id);
    if (!aim) continue;
    const { ray } = axes(f, aim);
    const len = Math.hypot((p.x - f.x) * v.width, (p.y - f.y) * v.height, (p.depth - f.depth) * v.depth);
    const end = {
      x: f.x + (ray.x * len) / v.width,
      y: f.y + (ray.y * len) / v.height,
      depth: f.depth + (ray.depth * len) / v.depth,
    };
    sum += Math.hypot((end.x - p.x) * v.width, (end.y - p.y) * v.height, (end.depth - p.depth) * v.depth);
    valid++;
    rays += 'M' + project(f) + 'L' + project(end);
  }
  svg.querySelector('#fp-rays')!.innerHTML = '<path d="' + rays + '"/>';
  return valid ? sum / valid : undefined;
}
