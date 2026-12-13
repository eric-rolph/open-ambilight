import { cameraFor, type Viewpoint, type Camera } from './gpu/camera';
import type { Show } from './model';
import { origin } from './scenic';
import type { Track, XY, calibrate } from './followMath';
import type { Pickup, Focus } from './followRoute';

export const trackInk = (id: number) =>
  id === 0 ? '#faf7ea' : ['#78ead4', '#ffba75', '#c0a6ff', '#85b7ff', '#ff92ad', '#e6e87d'][(id - 1) % 6];
export const label = (id: number) => (id ? 'P' + String(id).padStart(2, '0') : 'Hand');
export function onFloor(v: Show['venue'], camera: Camera, w: number, h: number, px: number, py: number) {
  const u = (px - w * 0.5) / camera.focal,
    d = (py - h * 0.484) / camera.focal;
  const axis = (i: number) => camera.forward[i] + u * camera.right[i] + d * camera.down[i];
  const distance = (v.height - camera.eye[1]) / axis(1);
  if (!Number.isFinite(distance) || distance < camera.near || distance > camera.far) return;
  const x = (camera.eye[0] + axis(0) * distance) / v.width,
    y = (camera.eye[2] + axis(2) * distance) / v.depth;
  if (x < 0 || x > 1 || y < 0 || y > 1) return;
  return { x, y };
}
type Plot = {
  pose?: Viewpoint;
  height: number;
  tracks: Track[];
  ids: number[];
  targets: Focus[];
  pickups: Map<string, Pickup>;
  inset: number;
  image?: HTMLVideoElement;
  corners: XY[];
  matrix?: ReturnType<typeof calibrate>;
};
export function makePlot(canvas: HTMLCanvasElement, s: Show) {
  const c = canvas.getContext('2d')!;
  const v = s.venue,
    fixtures = new Map(s.fixtures.map((f) => [f.id, f]));
  let camera: Camera | undefined;
  let rect = { l: 0, t: 0, w: 1, h: 1 };
  const ink = '#a4b3c5';
  const line = (x: number, y: number, X: number, Y: number, color: string, w = 1) => {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(X, Y);
    c.strokeStyle = color;
    c.lineWidth = w;
    c.stroke();
  };
  function text(
    value: string,
    x: number,
    y: number,
    color = ink,
    align: CanvasTextAlign = 'center',
    size = 11,
  ) {
    c.font = '550 ' + size + 'px "Inter Variable",system-ui';
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(value, x, y);
  }
  function ring(x: number, y: number, r: number, color: string, fill?: string, lw = 1.5) {
    c.beginPath();
    c.arc(x, y, r, 0, 2 * Math.PI);
    if (fill) {
      c.fillStyle = fill;
      c.fill();
    }
    c.strokeStyle = color;
    c.lineWidth = lw;
    c.stroke();
  }
  function pos(p: XY) {
    return { x: rect.l + p.x * rect.w, y: rect.t + (1 - p.y) * rect.h };
  }
  function draw(state: Plot) {
    const cw = canvas.clientWidth,
      ch = canvas.clientHeight;
    if (!cw || !ch) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(cw * ratio) || canvas.height !== Math.round(ch * ratio)) {
      canvas.width = Math.round(cw * ratio);
      canvas.height = Math.round(ch * ratio);
    }
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    camera = state.pose ? cameraFor(v, state.pose, cw, ch) : undefined;
    if (camera) {
      c.clearRect(0, 0, cw, ch);
      const { project } = camera;
      for (const target of state.targets) {
        if (!target.gain) continue;
        const color = trackInk(target.ids[0]);
        c.beginPath();
        for (let n = 0; n <= 64; n++) {
          const a = (n * Math.PI) / 32,
            r = target.diameter / 2;
          const p = project(
            target.point.x + (Math.cos(a) * r) / v.width,
            1,
            target.point.depth + (Math.sin(a) * r) / v.depth,
          );
          c.lineTo(p.x, p.y);
        }
        c.fillStyle = color + '22';
        c.fill();
        c.strokeStyle = color + 'b0';
        c.lineWidth = 1.4;
        c.stroke();
      }
      for (const track of state.tracks) {
        if (track.status === 'lost') continue;
        const feet = project(track.x, 1, track.y),
          pt = project(track.x, 1 - state.height / v.height, track.y);
        const color = state.ids.includes(track.id) ? trackInk(track.id) : ink;
        line(feet.x, feet.y, pt.x, pt.y, color);
        ring(pt.x, pt.y, 6, color, '#101725');
        ring(pt.x, pt.y, 1.5, color, color);
        c.fillStyle = '#0b0e16ed';
        c.beginPath();
        c.roundRect(pt.x - 18, pt.y - 32, 36, 19, 5);
        c.fill();
        text(label(track.id), pt.x, pt.y - 22, color);
      }
      return;
    }
    c.fillStyle = '#0a0e14';
    c.fillRect(0, 0, cw, ch);
    const video = state.image,
      cam = !!video;
    const aspect = video ? video.videoWidth / video.videoHeight || 16 / 9 : v.width / v.depth;
    const border = cam ? 0 : cw < 500 ? 20 : 46;
    const w = Math.max(1, Math.min(cw - 2 * border, (ch - (cam ? 0 : cw < 500 ? 52 : 82)) * aspect)),
      h = w / aspect;
    const l = (cw - w) / 2,
      t = (ch - h) / 2;
    rect = { l, t, w, h };
    const show = (p: XY) => {
      if (cam && state.matrix) {
        try {
          const a = state.matrix.toImage(p);
          return { x: l + a.x * w, y: t + a.y * h };
        } catch {
          return { x: -100, y: -100 };
        }
      }
      return pos(p);
    };
    if (video) {
      if (video.readyState >= 2) c.drawImage(video, l, t, w, h);
      const corners = state.corners.map((p) => ({ x: l + p.x * w, y: t + p.y * h }));
      c.beginPath();
      for (const p of corners) c.lineTo(p.x, p.y);
      if (corners.length === 4) {
        c.closePath();
        c.fillStyle = '#62f1cf10';
        c.fill();
      }
      c.strokeStyle = '#80f5d8';
      c.lineWidth = 2;
      c.stroke();
      corners.forEach((p, i) => {
        ring(p.x, p.y, 11, '#7ff0cb', '#131b22');
        text(String(i + 1), p.x, p.y, '#fff');
      });
      if (!state.matrix) return;
    } else {
      const step = [0.5, 1, 2, 5, 10, 20, 50, 100].find((x) => (x * w) / v.width > 30) ?? 200;
      c.fillStyle = '#101925';
      c.fillRect(l, t, w, h);
      for (let m = 0; m < v.width; m += step) {
        const x = l + (m * w) / v.width;
        line(x, t, x, t + h, '#273341');
        if (m && (m / step) % 2 === 0) text(m + '', x, t - 11, '#7e90a7', 'center', 10);
      }
      for (let m = 0; m < v.depth; m += step) {
        const y = t + h - (m * h) / v.depth;
        line(l, y, l + w, y, '#273341');
        if (m && cw >= 500) text(m + '', l - 10, y, '#7e90a7', 'right', 10);
      }
      c.strokeStyle = '#516274';
      c.lineWidth = 1;
      c.strokeRect(l, t, w, h);
      text('Downstage  ·  Audience', cw / 2, t + h + 16, ink);
      if (cw > 500) text('Upstage', cw / 2, t - 29, ink);
      c.save();
      c.beginPath();
      c.rect(l, t, w, h);
      c.clip();
      for (const o of s.set ?? []) {
        const center = origin(o, v, fixtures);
        if (!center) continue;
        c.save();
        c.translate(l + (w * center[0]) / v.width, t + h * (1 - center[2] / v.depth));
        c.rotate((o.yaw * Math.PI) / 180);
        const W = (w * o.width) / v.width,
          D = (h * o.depth) / v.depth;
        c.fillStyle = '#60779840';
        c.fillRect(-W / 2, -D / 2, W, D);
        c.strokeStyle = '#7485a582';
        c.strokeRect(-W / 2, -D / 2, W, D);
        if (W > 72 && D > 18) text(o.name.slice(0, 18), 0, 0, '#b0bbcc');
        c.restore();
      }
      c.restore();
      c.setLineDash([4, 5]);
      c.strokeStyle = '#9eabba80';
      const k = state.inset;
      c.strokeRect(l + w * k, t + h * k, w * (1 - 2 * k), h * (1 - 2 * k));
      c.setLineDash([]);
      for (const f of s.fixtures) {
        const p = pos({ x: f.x, y: f.depth });
        c.fillStyle = f.enabled ? '#75859a87' : '#47516050';
        c.fillRect(p.x - 2, p.y - 2, 4, 4);
      }
      for (const [id, pick] of state.pickups) {
        const f = fixtures.get(id)!,
          a = pos({ x: f.x, y: f.depth }),
          target = pick.focus;
        if (target && pick.gain) {
          const b = pos({ x: target.point.x, y: target.point.depth }),
            color = trackInk(target.ids[0]);
          c.save();
          c.globalAlpha = pick.gain;
          const dir = Math.atan2(b.y - a.y, b.x - a.x),
            r = Math.min(w * 0.25, (target.diameter * w) / v.width / 2);
          c.beginPath();
          c.moveTo(a.x, a.y);
          c.lineTo(b.x + Math.sin(dir) * r, b.y - Math.cos(dir) * r);
          c.lineTo(b.x - Math.sin(dir) * r, b.y + Math.cos(dir) * r);
          c.closePath();
          const beam = c.createLinearGradient(a.x, a.y, b.x, b.y);
          beam.addColorStop(0, color + '5a');
          beam.addColorStop(1, color + '08');
          c.fillStyle = beam;
          c.fill();
          line(a.x, a.y, b.x, b.y, color + '9e', 1);
          ring(a.x, a.y, 4, color, '#09111a');
          c.restore();
        } else ring(a.x, a.y, 4, '#8593ab', '#14191c');
      }
      for (const q of state.targets) {
        if (!q.gain) continue;
        const p = pos({ x: q.point.x, y: q.point.depth });
        const color = trackInk(q.ids[0]),
          r = Math.max(4, (w * q.diameter) / 2 / v.width);
        c.save();
        c.globalAlpha = q.gain;
        const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        g.addColorStop(0, color + '79');
        g.addColorStop(0.85, color + '33');
        g.addColorStop(1, color + '11');
        c.fillStyle = g;
        c.fillRect(p.x - r, p.y - r, 2 * r, 2 * r);
        ring(p.x, p.y, r, color + 'ca', undefined, 1.2);
        c.restore();
      }
    }
    for (const q of state.tracks) {
      if (q.status === 'lost') continue;
      const p = show(q),
        locked = state.ids.includes(q.id),
        color = locked ? trackInk(q.id) : '#b5c0ce';
      const { x, y } = p;
      c.save();
      c.globalAlpha = Math.max(0.32, q.gain);
      ring(x, y, 10, color, '#0e1521', locked ? 2 : 1);
      ring(x, y, 3, color, color);
      for (let i = 0; i < 4; i++) {
        const a = (Math.PI * i) / 2;
        line(x + Math.cos(a) * 7, y + Math.sin(a) * 7, x + Math.cos(a) * 15, y + Math.sin(a) * 15, color);
      }
      const Y = y > 48 ? y - 29 : y + 29;
      const tag = label(q.id) + (q.status === 'held' ? ' · hold' : '');
      const W = tag.length * 7.5 + 12;
      c.fillStyle = '#0c111bf5';
      c.beginPath();
      c.roundRect(x - W / 2, Y - 10, W, 20, 5);
      c.fill();
      text(tag, x, Y, color);
      c.restore();
    }
  }
  return {
    draw,
    read(e: PointerEvent, image: boolean) {
      const box = canvas.getBoundingClientRect();
      if (camera) return onFloor(v, camera, box.width, box.height, e.clientX - box.left, e.clientY - box.top);
      const x = (e.clientX - box.left - rect.l) / rect.w,
        y = (e.clientY - box.top - rect.t) / rect.h;
      if (x < 0 || x > 1 || y < 0 || y > 1) return;
      return { x, y: image ? y : 1 - y };
    },
  };
}
