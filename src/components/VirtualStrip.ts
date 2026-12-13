import { ChainSegment, PreviewLayout, RGB } from '../types';
import { clamp01 } from '../engine/math';

export class VirtualStrip {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private container: HTMLElement;
  private hoveredIndex: number | null = null;
  private lastNumLeds = 96;
  private still?: { pixels: RGB[]; brightness: number; hover: number | null };
  private layout: PreviewLayout = 'strips';
  private fourSided = false;
  private stripSegments = 4;
  private chainSegments: ChainSegment[] = [];
  private paintMode = false;
  private isPointerDown = false;
  private lastPaintedIndex: number | null = null;
  private onPaintLed?: (index: number, isClick: boolean) => void;
  private hitBoxes: Array<{ index: number; cx: number; cy: number; x: number; y: number; w: number; h: number }> = [];

  constructor(container: HTMLElement) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'w-full h-full block rounded-xl touch-none';
    this.container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;

    this.setupEvents();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(container);
  }

  public setPaintMode(enabled: boolean): void {
    this.paintMode = enabled;
    this.canvas.style.cursor = enabled ? 'crosshair' : 'default';
    if (!enabled) {
      this.isPointerDown = false;
      this.lastPaintedIndex = null;
    }
  }

  public setPaintHandler(cb?: (index: number, isClick: boolean) => void): void {
    this.onPaintLed = cb;
  }

  public setLayout(layout: PreviewLayout, fourSided = false, stripSegments = 4, chainSegments?: ChainSegment[]) {
    this.still = undefined;
    this.layout = layout;
    this.fourSided = fourSided;
    this.stripSegments = Math.max(1, Math.min(12, stripSegments));
    if (chainSegments) {
      this.chainSegments = chainSegments;
    }
  }

  private resize() {
    this.still = undefined;
    const rect = this.container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(300, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(120, Math.floor(rect.height * dpr));
  }

  private hitTestLed(clientX: number, clientY: number): number | null {
    if (this.hitBoxes.length === 0) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const scaleX = this.canvas.width / rect.width;
    const scaleY = this.canvas.height / rect.height;
    const px = (clientX - rect.left) * scaleX;
    const py = (clientY - rect.top) * scaleY;

    // 1. Direct bounding-box match (expanded slightly for easy painting)
    const pad = 6 * (window.devicePixelRatio || 1);
    for (let i = 0; i < this.hitBoxes.length; i++) {
      const b = this.hitBoxes[i];
      if (px >= b.x - pad && px <= b.x + b.w + pad && py >= b.y - pad && py <= b.y + b.h + pad) {
        return b.index;
      }
    }

    // 2. Fallback nearest LED within generous radius
    let bestIdx: number | null = null;
    let bestDistSq = Math.pow(36 * (window.devicePixelRatio || 1), 2);
    for (let i = 0; i < this.hitBoxes.length; i++) {
      const b = this.hitBoxes[i];
      const dx = px - b.cx;
      const dy = py - b.cy;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = b.index;
      }
    }
    return bestIdx;
  }

  private emitPaintTo(idx: number, isClick: boolean) {
    if (!this.onPaintLed) return;
    if (!isClick && this.lastPaintedIndex !== null && Math.abs(idx - this.lastPaintedIndex) <= 16) {
      const step = idx > this.lastPaintedIndex ? 1 : -1;
      for (let k = this.lastPaintedIndex + step; k !== idx + step; k += step) {
        this.onPaintLed(k, false);
      }
    } else {
      this.onPaintLed(idx, isClick);
    }
    this.lastPaintedIndex = idx;
  }

  private setupEvents() {
    this.canvas.addEventListener('pointerdown', (e) => {
      const idx = this.hitTestLed(e.clientX, e.clientY);
      this.hoveredIndex = idx;
      if (this.paintMode && idx !== null) {
        e.preventDefault();
        this.isPointerDown = true;
        this.lastPaintedIndex = null;
        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        this.emitPaintTo(idx, true);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const idx = this.hitTestLed(e.clientX, e.clientY);
      this.hoveredIndex = idx;
      if (this.paintMode && this.isPointerDown && idx !== null) {
        e.preventDefault();
        this.emitPaintTo(idx, false);
      }
    });

    const stopPaint = () => {
      this.isPointerDown = false;
      this.lastPaintedIndex = null;
    };
    this.canvas.addEventListener('pointerup', stopPaint);
    this.canvas.addEventListener('pointercancel', stopPaint);
    this.canvas.addEventListener('mouseleave', () => {
      this.hoveredIndex = null;
      if (!this.isPointerDown) {
        this.lastPaintedIndex = null;
      }
    });
  }

  private renderMonitorPerimeter(pixels: RGB[], brightness: number) {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    const numLeds = pixels.length;
    ctx.clearRect(0, 0, w, h);

    const mw = Math.min(w * 0.62, h * 2.1);
    const mh = Math.min(h * 0.66, mw * 0.56);
    const mx = (w - mw) / 2;
    const my = (h - mh) / 2 - h * 0.04;

    const coords: Array<[number, number]> = new Array(numLeds);
    for (let i = 0; i < numLeds; i++) {
      const f = (i + 0.5) / numLeds;
      if (!this.fourSided) {
        if (f < 0.25) coords[i] = [mx, my + mh - (f / 0.25) * mh];
        else if (f < 0.75) coords[i] = [mx + ((f - 0.25) / 0.5) * mw, my];
        else coords[i] = [mx + mw, my + ((f - 0.75) / 0.25) * mh];
      } else {
        if (f < 0.2) coords[i] = [mx, my + mh - (f / 0.2) * mh];
        else if (f < 0.5) coords[i] = [mx + ((f - 0.2) / 0.3) * mw, my];
        else if (f < 0.7) coords[i] = [mx + mw, my + ((f - 0.5) / 0.2) * mh];
        else coords[i] = [mx + mw - ((f - 0.7) / 0.3) * mw, my + mh];
      }
    }

    // 1. Diffused ambient wall halo
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const step = Math.max(1, Math.floor(numLeds / 40));
    const rad = Math.max(24, mh * 0.45);
    for (let i = 0; i < numLeds; i += step) {
      const [px, py] = coords[i];
      const [r, g, b] = pixels[i];
      const lum = (r * 0.3 + g * 0.59 + b * 0.11) * brightness * 0.55;
      const grad = ctx.createRadialGradient(px, py, 0, px, py, rad);
      grad.addColorStop(0, `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${lum})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
    }
    ctx.restore();

    // 2. Monitor bezel + stand
    ctx.fillStyle = '#090c14';
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(mx, my, mw, mh, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(mx + mw * 0.45, my + mh, mw * 0.10, mh * 0.16);
    ctx.beginPath();
    ctx.roundRect(mx + mw * 0.34, my + mh + mh * 0.14, mw * 0.32, Math.max(5, mh * 0.07), 4);
    ctx.fill();

    // Center label
    ctx.fillStyle = 'rgba(148,163,184,0.55)';
    ctx.font = `${Math.max(11, Math.floor(h * 0.08))}px monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(
      `${this.fourSided ? '4-SIDED' : '3-SIDED'} MONITOR PERIMETER (${numLeds} LEDs)`,
      w / 2,
      my + mh / 2 + 4
    );

    // 3. Individual perimeter LEDs (LED #0 marked with bright ring)
    this.hitBoxes = [];
    const dotR = Math.max(2, Math.min(5, (mw / numLeds) * 1.4));
    for (let i = 0; i < numLeds; i++) {
      const [px, py] = coords[i];
      const [r, g, b] = pixels[i];
      this.hitBoxes.push({
        index: i,
        cx: px,
        cy: py,
        x: px - dotR * 1.5,
        y: py - dotR * 1.5,
        w: dotR * 3,
        h: dotR * 3,
      });
      ctx.fillStyle = `rgb(${Math.round(clamp01(r * brightness) * 255)}, ${Math.round(clamp01(g * brightness) * 255)}, ${Math.round(clamp01(b * brightness) * 255)})`;
      ctx.beginPath();
      ctx.arc(px, py, dotR, 0, Math.PI * 2);
      ctx.fill();
      if (this.paintMode && this.hoveredIndex === i) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, dotR + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (numLeds > 0) {
      const [sx, sy] = coords[0];
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, dotR + 3, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private renderMultiStrips(pixels: RGB[], brightness: number) {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    const numLeds = pixels.length;
    ctx.clearRect(0, 0, w, h);

    // Build segment descriptors (supports arbitrary mixed-length daisy chains like [12, 16, 24, 60])
    const segDescriptors: Array<{ name: string; start: number; len: number; badge: string; enabled: boolean }> = [];
    if (this.chainSegments.length > 0) {
      let cursor = 0;
      for (let i = 0; i < this.chainSegments.length && cursor < numLeds; i++) {
        const s = this.chainSegments[i];
        const len = Math.min(numLeds - cursor, Math.max(1, Math.round(s.ledCount)));
        const tags: string[] = [];
        if (s.flowMode === 'mirror') tags.push('∞');
        if (s.flowMode === 'mirror-rev') tags.push('∞⇄');
        if (s.reverse) tags.push('⇄');
        segDescriptors.push({
          name: s.name || `Strip ${i + 1}`,
          start: cursor,
          len,
          badge: tags.join(' '),
          enabled: s.enabled,
        });
        cursor += len;
      }
    }
    if (segDescriptors.length === 0) {
      const rows = Math.max(1, Math.min(8, this.stripSegments));
      for (let r = 0; r < rows; r++) {
        const start = Math.floor((r * numLeds) / rows);
        const end = Math.floor(((r + 1) * numLeds) / rows);
        segDescriptors.push({ name: `Strip ${r + 1}`, start, len: Math.max(1, end - start), badge: '', enabled: true });
      }
    }

    const rows = segDescriptors.length;
    const maxSegLen = Math.max(1, ...segDescriptors.map((s) => s.len));
    const padLeft = Math.max(76, w * 0.098);
    const padRight = w * 0.035;
    const padY = h * 0.07;
    const maxStripW = Math.max(80, w - padLeft - padRight);
    const rowBandH = (h - padY * 2) / rows;
    const ledH = Math.max(6, Math.min(22, rowBandH * 0.58));
    this.hitBoxes = [];

    for (let rIdx = 0; rIdx < rows; rIdx++) {
      const seg = segDescriptors[rIdx];
      const segLen = seg.len;
      // Scale bar width proportionally to segment length (minimum 22% so short 8-12 LED fans stay clear)
      const widthRatio = Math.max(0.22, segLen / maxSegLen);
      const stripW = maxStripW * widthRatio;
      const cy = padY + rowBandH * (rIdx + 0.5);
      const step = stripW / segLen;
      const ledW = Math.max(2, Math.min(step * 0.78, 22));

      // Row ambient bloom
      if (seg.enabled) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const glowStep = Math.max(1, Math.floor(segLen / 36));
        const rad = Math.max(18, Math.min(rowBandH * 1.4, step * 1.7));
        for (let j = 0; j < segLen; j += glowStep) {
          const [r, g, b] = pixels[seg.start + j];
          const gx = padLeft + j * step + step * 0.5;
          const intensity = Math.min(0.48, Math.max(r,g,b) * brightness * 0.7);
          if (intensity < 0.01) continue;
          const grad = ctx.createRadialGradient(gx, cy, 0, gx, cy, rad);
          grad.addColorStop(0, `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${intensity})`);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.fillRect(gx - rad, cy - rad, rad * 2, rad * 2);
        }
        ctx.restore();
      }

      // Strip label & LED count on left
      ctx.fillStyle = seg.enabled ? '#cbd5e1' : '#475569';
      ctx.font = `600 ${Math.max(9, Math.min(12, Math.floor(rowBandH * 0.34)))}px monospace`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const titleText = seg.name.length > 12 ? `${seg.name.slice(0, 11)}…` : seg.name;
      ctx.fillText(titleText, padLeft - 12, cy - Math.min(5, rowBandH * 0.18));
      ctx.fillStyle = '#64748b';
      ctx.font = `${Math.max(8, Math.min(10, Math.floor(rowBandH * 0.25)))}px monospace`;
      ctx.fillText(`${segLen} LEDs${seg.badge ? ' ' + seg.badge : ''}`, padLeft - 12, cy + Math.min(7, rowBandH * 0.22));

      // PCB chassis bar
      const chassisH = ledH + 5;
      ctx.fillStyle = seg.enabled ? 'rgba(9,12,19,.55)' : '#090b10';
      ctx.strokeStyle = seg.enabled ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.04)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(padLeft - 3, cy - chassisH / 2, stripW + 6, chassisH, 5);
      ctx.fill();
      ctx.stroke();

      // Individual LEDs in this strip
      for (let j = 0; j < segLen; j++) {
        const globalIdx = seg.start + j;
        const [r, g, b] = pixels[globalIdx];
        const cr = Math.round(clamp01(r * brightness) * 255);
        const cg = Math.round(clamp01(g * brightness) * 255);
        const cb = Math.round(clamp01(b * brightness) * 255);
        const lx = padLeft + j * step + (step - ledW) / 2;
        const ly = cy - ledH / 2;

        this.hitBoxes.push({
          index: globalIdx,
          cx: lx + ledW / 2,
          cy: ly + ledH / 2,
          x: padLeft + j * step,
          y: ly - 3,
          w: step,
          h: ledH + 6,
        });

        ctx.fillStyle = `rgb(${cr}, ${cg}, ${cb})`;
        ctx.beginPath();
        ctx.roundRect(lx,ly,ledW,ledH,Math.min(ledW,ledH)*.22);
        ctx.fill();

        if (this.paintMode && this.hoveredIndex === globalIdx) {
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.strokeRect(lx - 1.5, ly - 1.5, ledW + 3, ledH + 3);
        }
      }
    }
    ctx.textBaseline = 'alphabetic';
  }

  public render(pixels: RGB[], brightness = 1.0, paused = false) {
    // Leave the canvas untouched when the transport is frozen. This avoids
    // temporal dithering in gradients and still permits live color adjustments.
    const old = this.still;
    if (paused && old && brightness === old.brightness && old.hover === this.hoveredIndex &&
        old.pixels.length === pixels.length &&
        pixels.every(([r,g,b],i)=>r===old.pixels[i][0] && g===old.pixels[i][1] && b===old.pixels[i][2])) return;
    this.still = paused ? { pixels, brightness, hover:this.hoveredIndex } : undefined;
    const numLeds = pixels.length;
    this.lastNumLeds = Math.max(1, numLeds);

    if (this.layout === 'strips') {
      this.renderMultiStrips(pixels, brightness);
      return;
    }

    if (this.layout === 'monitor') {
      this.renderMonitorPerimeter(pixels, brightness);
      return;
    }

    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;

    ctx.clearRect(0, 0, w, h);

    const padX = w * 0.03;
    const stripW = w - padX * 2;
    const stripY = h * 0.45;
    const ledHeight = h * 0.22;
    const ledStep = stripW / numLeds;
    const ledWidth = Math.max(2, Math.min(ledStep * 0.8, 14));

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const sampleStep = Math.max(1, Math.floor(numLeds / 32));
    for (let i = 0; i < numLeds; i += sampleStep) {
      const x = padX + i * ledStep + ledWidth / 2;
      const [r, g, b] = pixels[i];
      const rad = h * 0.7;
      const grad = ctx.createRadialGradient(x, stripY, 0, x, stripY, rad);
      const intensity = (r * 0.3 + g * 0.59 + b * 0.11) * brightness * 0.45;
      grad.addColorStop(0, `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${intensity})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(x - rad, stripY - rad, rad * 2, rad * 2);
    }
    ctx.restore();

    ctx.fillStyle = '#0f1118';
    ctx.strokeStyle = '#1e2230';
    ctx.lineWidth = 2;
    const chassisH = ledHeight + 12;
    const chassisY = stripY - chassisH / 2;
    ctx.beginPath();
    ctx.roundRect(padX - 4, chassisY, stripW + 8, chassisH, 6);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#181d2c';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, stripY);
    ctx.lineTo(padX + stripW, stripY);
    ctx.stroke();

    this.hitBoxes = [];
    for (let i = 0; i < numLeds; i++) {
      const x = padX + i * ledStep + (ledStep - ledWidth) / 2;
      const y = stripY - ledHeight / 2;
      const [r, g, b] = pixels[i];

      this.hitBoxes.push({
        index: i,
        cx: x + ledWidth / 2,
        cy: y + ledHeight / 2,
        x: padX + i * ledStep,
        y: y - 4,
        w: ledStep,
        h: ledHeight + 8,
      });

      const cr = Math.round(clamp01(r * brightness) * 255);
      const cg = Math.round(clamp01(g * brightness) * 255);
      const cb = Math.round(clamp01(b * brightness) * 255);

      ctx.fillStyle = '#262d40';
      ctx.fillRect(x - 1, y - 2, ledWidth + 2, ledHeight + 4);
      ctx.fillStyle = '#11131a';
      ctx.fillRect(x, y, ledWidth, ledHeight);
      ctx.fillStyle = `rgb(${cr}, ${cg}, ${cb})`;
      ctx.fillRect(x + 1, y + 1, Math.max(1, ledWidth - 2), Math.max(1, ledHeight - 2));

      if (this.paintMode && this.hoveredIndex === i) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.strokeRect(x - 2, y - 2, ledWidth + 4, ledHeight + 4);
      }

      if (cr > 200 && cg > 200 && cb > 200) {
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.fillRect(x + ledWidth * 0.3, y + ledHeight * 0.3, ledWidth * 0.4, ledHeight * 0.4);
      }

      if (i % 10 === 0 && h > 80) {
        ctx.fillStyle = '#475569';
        ctx.font = `${Math.max(9, Math.floor(h * 0.1))}px monospace`;
        ctx.textAlign = 'center';
        ctx.fillText(`${i}`, x + ledWidth / 2, chassisY + chassisH + 14);
      }
    }

    if (this.hoveredIndex !== null && this.hoveredIndex >= 0 && this.hoveredIndex < numLeds) {
      const idx = this.hoveredIndex;
      const x = padX + idx * ledStep;
      const [r, g, b] = pixels[idx];
      ctx.fillStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1;
      const tipText = `LED #${idx} | RGB(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
      ctx.font = '11px sans-serif';
      const textW = ctx.measureText(tipText).width;
      const tx = Math.max(10, Math.min(w - textW - 20, x - textW / 2));
      const ty = chassisY - 14;
      ctx.beginPath();
      ctx.roundRect(tx - 6, ty - 14, textW + 12, 20, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.fillText(tipText, tx, ty);
    }
  }
}
