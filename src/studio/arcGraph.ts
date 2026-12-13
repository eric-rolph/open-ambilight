import { clamp, type Show, type Cue } from './model';
import type { ArcEvidence } from './arcMusic';
import { arcEnd, arcOf } from './arcPlan';
import { arcLevel, type ArcLook } from './arcLook';
import { followsArcColor, visibleColors } from './arcColor';
import { percent, type Dimension } from './arcDesign';
import { pad, clock } from './ui';
import type { Zoom } from './syncGraph';
import { leadOf } from './figures';

export function swatches(c: Cue) {
  const lead = c.layers[leadOf(c)];
  const layer = lead?.enabled ? lead : c.layers.find((l) => l.enabled);
  if (!layer) return ['#000000', '#000000', '#000000'];
  const follows = followsArcColor(c, layer);
  const rainbow = follows ? c.arc?.palette === 'rainbow' : layer.effect === 'rainbow';
  if (rainbow && (follows || layer.colors[0] !== '#000000'))
    return ['#fb336f', '#ff9945', '#ffe678', '#58f2cd', '#3baeff', '#b96cff'];
  if (!follows && (layer.effect === 'solid' || rainbow)) return Array<string>(3).fill(layer.colors[0]);
  return visibleColors(c, layer);
}
export function gradientOf(c: Cue) {
  return 'linear-gradient(110deg,' + swatches(c).join(',') + ')';
}
function extent(canvas: HTMLCanvasElement) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const ctx = canvas.getContext('2d')!;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.font = '11px Inter, sans-serif';
  ctx.textBaseline = 'middle';
  return { w, h, ctx };
}
function wave(
  ctx: CanvasRenderingContext2D,
  peaks: Float32Array,
  z: Zoom,
  duration: number,
  w: number,
  y: number,
  height: number,
) {
  const k = peaks.length / duration;
  ctx.fillStyle = '#7694ac';
  for (let i = 0; i < w; i++) {
    const a = Math.floor(k * (z.left + (z.size * i) / w)),
      b = Math.min(peaks.length, Math.ceil(k * (z.left + (z.size * (i + 1)) / w)));
    let m = 0;
    for (let j = a; j < b; j++) m = Math.max(m, Math.abs(peaks[j]));
    const amp = clamp(m) * height * 0.46;
    ctx.fillRect(i, y - amp, 1, Math.max(1, amp * 2));
  }
}
function label(c: CanvasRenderingContext2D, s: string, x: number, y: number, limit: number) {
  if (limit < 14) return;
  while (s.length > 1 && c.measureText(s).width > limit) s = s.slice(0, -2).trimEnd() + '…';
  if (s !== '…') c.fillText(s, x, y);
}
export function plotShape(canvas: HTMLCanvasElement, look: ArcLook, beats: number) {
  const { w, h, ctx: c } = extent(canvas);
  if (!w || !h) return;
  c.fillStyle = '#10121d';
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < beats && i < 1000; i += Math.max(1, Math.ceil(beats / 30))) {
    c.fillStyle = i % 4 ? '#212332' : '#303446';
    c.fillRect((i * w) / beats, 0, 1, h);
  }
  c.beginPath();
  for (let x = 0; x <= w; x++) c.lineTo(x, h - 2 - (h - 6) * arcLevel(look, (beats * x) / w, beats));
  c.lineWidth = 1.6;
  c.strokeStyle = '#7ce8d3';
  c.stroke();
  c.lineTo(w, h);
  c.lineTo(0, h);
  c.closePath();
  c.fillStyle = '#53dcc22d';
  c.fill();
}
export class ArcGraph {
  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly mini: HTMLCanvasElement,
    readonly peaks: Float32Array,
  ) {}
  relative(e: PointerEvent | WheelEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { u: clamp((e.clientX - r.x) / r.width), v: clamp((e.clientY - r.y) / r.height) };
  }
  getValue(v: number) {
    return percent((100 * (0.795 - v)) / 0.443);
  }
  draw(s: Show, old: Show, evidence: ArcEvidence[], key: Dimension, index: number, ids: number[], z: Zoom) {
    const { w, h, ctx: c } = extent(this.canvas);
    if (!w || !h) return;
    const x = (t: number) => ((t - z.left) * w) / z.size;
    const y = (value: number) => h * (0.795 - (0.443 * value) / 100);
    const selected = new Set(ids);
    c.fillStyle = '#10111b';
    c.fillRect(0, 0, w, h);
    const t = h * 0.108,
      band = h * 0.158;
    const bar = 240 / s.bpm;
    let stride = bar;
    if (z.size < bar * 3) stride = bar / 8;
    while ((stride * w) / z.size < 56) stride *= 2;
    c.font = '11px ui-monospace,Consolas,monospace';
    for (let time = Math.ceil(z.left / stride) * stride; time < z.left + z.size; time += stride) {
      const a = Math.round(x(time));
      c.fillStyle = '#2c2f40';
      c.fillRect(a, t - 3, 1, h - t);
      c.fillStyle = '#adb0c7';
      c.fillText(clock(time, stride < 1), a + 4, t / 2);
    }
    c.fillStyle = '#1b1d2a';
    c.fillRect(0, t, w, h * 0.19);
    for (const v of [0, 25, 50, 75, 100]) {
      c.fillStyle = v % 50 ? '#20212e' : '#2e3040';
      c.fillRect(0, Math.round(y(v)), w, 1);
    }
    if (this.peaks.length) wave(c, this.peaks, z, s.duration, w, h * 0.205, h * 0.183);
    c.font = '560 11px Inter,sans-serif';
    const points: { i: number; x: number; y: number; color: string; wide: boolean }[] = [];
    s.cues.forEach((cue, i) => {
      const end = arcEnd(s, i),
        a = x(cue.time),
        b = x(end),
        start = Math.max(0, a),
        stop = Math.min(b, w);
      if (stop <= start) return;
      const value = arcOf(cue),
        base = arcOf(old.cues[i]),
        ev = evidence[i],
        color = swatches(cue);
      const multi = c.createLinearGradient(start, 0, stop, 0);
      color.forEach((ink, j) => multi.addColorStop(j / (color.length - 1), ink));
      const active = i === index;
      if (!this.peaks.length) {
        c.fillStyle = '#4f697e';
        c.fillRect(start, t + h * 0.19 * (1 - ev.energy / 100), stop - start, (h * 0.19 * ev.energy) / 100);
      }
      if (ev.peak !== undefined) {
        c.fillStyle = '#f7ce7d';
        c.fillRect(x(ev.peak) - 1, t, 2, h * 0.19);
      }
      if (active || (selected.has(i) && selected.size < s.cues.length)) {
        c.fillStyle = active ? '#eceeff14' : '#c6a6ff0d';
        c.fillRect(start, t, stop - start, h - t);
      }
      const beats = ((end - cue.time) * s.bpm) / 60;
      const draw = (arc: ArcLook) => {
        c.beginPath();
        const n = key !== 'level' || arc.shape === 'steady' ? 1 : Math.ceil((stop - start) / 1.1);
        for (let j = 0; j <= n; j++) {
          const at = start + ((stop - start) * j) / n;
          c.lineTo(
            at,
            y(key === 'level' ? arcLevel(arc, (beats * (at - a)) / (b - a), beats) * 100 : arc[key]),
          );
        }
      };
      if (base[key] !== value[key] || base.shape !== value.shape) {
        c.setLineDash([3, 3]);
        draw(base);
        c.lineWidth = 1;
        c.strokeStyle = '#acb4dc9e';
        c.stroke();
        c.setLineDash([]);
      }
      draw(value);
      c.lineWidth = active ? 2.7 : 1.9;
      c.strokeStyle = multi;
      c.stroke();
      c.lineTo(stop, y(0));
      c.lineTo(start, y(0));
      c.closePath();
      c.fillStyle = multi;
      c.globalAlpha = active ? 0.45 : 0.24;
      c.fill();
      c.globalAlpha = 1;
      const top = h - band;
      c.fillStyle = active ? '#36374e' : '#232535';
      c.fillRect(start, top, stop - start - 1, band);
      c.fillStyle = multi;
      c.fillRect(start, top, stop - start - 1, 3);
      c.fillStyle = active ? '#fff' : '#dddff3';
      const wide = stop - start > 47;
      label(c, pad(i + 1) + (wide ? '  ' + cue.name : ''), start + 5, top + band * 0.55, stop - start - 9);
      if (active) {
        c.strokeStyle = '#e0e5ff';
        c.lineWidth = 1;
        c.strokeRect(start + 0.5, t + 0.5, stop - start - 1, h - t - 1);
      }
      const px = (start + stop) / 2,
        py = y(value[key]);
      c.fillStyle = '#a9b2c32e';
      c.fillRect(Math.round(start), t, 1, h - t);
      if (wide || active || stop - start > 16) {
        if (key === 'level' && value.shape !== 'steady') {
          c.fillStyle = '#edf7ff45';
          c.fillRect(px, py, 1, y(arcLevel(value, (beats * (px - a)) / (b - a), beats) * 100) - py);
        }
        points.push({ i, x: px, y: py, color: color[1], wide });
      }
    });
    for (const p of points.sort((a, b) => Number(a.i === index) - Number(b.i === index))) {
      const active = p.i === index,
        locked = s.cues[p.i].arc?.locked;
      c.beginPath();
      if (locked) c.rect(p.x - 4, p.y - 4, 8, 8);
      else c.arc(p.x, p.y, active ? 5.4 : 3.7, 0, Math.PI * 2);
      c.fillStyle = active ? '#fcfcff' : '#14141c';
      c.fill();
      c.lineWidth = 1.8;
      c.strokeStyle = locked ? '#9295ab' : p.color;
      c.stroke();
      if (active && p.wide) {
        const label = arcOf(s.cues[p.i])[key] + '%';
        const ly = p.y < y(80) ? p.y + 16 : p.y - 15;
        c.fillStyle = '#14141cdf';
        c.fillRect(p.x - 19, ly - 9, 38, 18);
        c.fillStyle = '#fff';
        c.textAlign = 'center';
        c.fillText(label, p.x, ly);
        c.textAlign = 'left';
      }
    }
    const { w: mw, h: mh, ctx: m } = extent(this.mini);
    if (!mw || !mh) return;
    s.cues.forEach((q, i) => {
      const a = (mw * q.time) / s.duration,
        b = (mw * arcEnd(s, i)) / s.duration,
        sw = swatches(q);
      const r = m.createLinearGradient(a, 0, b, 0);
      sw.forEach((ink, k) => r.addColorStop(k / (sw.length - 1), ink));
      m.fillStyle = r;
      m.fillRect(a, 0, Math.max(1, b - a - 0.5), mh);
    });
    const left = (mw * z.left) / s.duration,
      width = (mw * z.size) / s.duration;
    m.fillStyle = '#0e0f19aa';
    m.fillRect(0, 0, left, mh);
    m.fillRect(left + width, 0, mw, mh);
    m.lineWidth = 1.5;
    m.strokeStyle = '#f5f4ff';
    m.strokeRect(left + 0.5, 0.5, Math.max(2, width - 1), mh - 1);
  }
}
