import { StageFixture } from '../types';
import { clamp01 } from '../engine/math';
import { RenderedStageFixture, STAGE_GROUP_COLORS } from '../engine/stageDesigner';

/**
 * Interactive 2D Stage & Object Pre-Visualizer Canvas (inspired by Capture / xLights).
 * Supports room/stage photo backdrop upload, live drag-and-drop fixture placement,
 * volumetric moving-head beam cones, and real-time diffused LED bloom.
 */
export class StageCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private container: HTMLElement;
  private backdropImg: HTMLImageElement | null = null;
  private selectedId: string | null = null;
  private draggingId: string | null = null;
  private lastRendered: RenderedStageFixture[] = [];
  private onSelect?: (fixtureId: string | null) => void;
  private onMove?: (fixtureId: string, x: number, y: number) => void;

  constructor(
    container: HTMLElement,
    onSelect?: (fixtureId: string | null) => void,
    onMove?: (fixtureId: string, x: number, y: number) => void
  ) {
    this.container = container;
    this.onSelect = onSelect;
    this.onMove = onMove;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'w-full h-full block rounded-xl touch-none cursor-grab';
    this.container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;

    this.setupEvents();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  public setSelectedId(id: string | null): void {
    this.selectedId = id;
  }

  public setBackdropDataUrl(url: string | null): void {
    if (!url) {
      this.backdropImg = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      this.backdropImg = img;
    };
    img.src = url;
  }

  public resize(): void {
    const rect = this.container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(320, Math.floor((rect.width || 640) * dpr));
    this.canvas.height = Math.max(220, Math.floor((rect.height || 320) * dpr));
  }

  private pointerToNorm(clientX: number, clientY: number): { nx: number; ny: number } {
    const rect = this.canvas.getBoundingClientRect();
    const nx = clamp01((clientX - rect.left) / Math.max(1, rect.width));
    const ny = clamp01((clientY - rect.top) / Math.max(1, rect.height));
    return { nx, ny };
  }

  private findHitFixture(nx: number, ny: number): StageFixture | null {
    let best: StageFixture | null = null;
    let bestDist = 0.085;
    for (let i = this.lastRendered.length - 1; i >= 0; i--) {
      const rf = this.lastRendered[i];
      const dCenter = Math.hypot(nx - rf.fixture.x, ny - rf.fixture.y);
      if (dCenter < bestDist) {
        bestDist = dCenter;
        best = rf.fixture;
      }
      for (let k = 0; k < rf.coords.length; k += Math.max(1, Math.floor(rf.coords.length / 8))) {
        const d = Math.hypot(nx - rf.coords[k].x, ny - rf.coords[k].y);
        if (d < bestDist * 0.8) {
          bestDist = d;
          best = rf.fixture;
        }
      }
    }
    return best;
  }

  private setupEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      const { nx, ny } = this.pointerToNorm(e.clientX, e.clientY);
      const hit = this.findHitFixture(nx, ny);
      this.selectedId = hit ? hit.id : null;
      this.onSelect?.(this.selectedId);
      if (hit) {
        this.draggingId = hit.id;
        this.canvas.style.cursor = 'grabbing';
        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.draggingId) return;
      const { nx, ny } = this.pointerToNorm(e.clientX, e.clientY);
      this.onMove?.(this.draggingId, Math.round(nx * 100) / 100, Math.round(ny * 100) / 100);
    });

    const stopDrag = () => {
      this.draggingId = null;
      this.canvas.style.cursor = 'grab';
    };
    this.canvas.addEventListener('pointerup', stopDrag);
    this.canvas.addEventListener('pointercancel', stopDrag);
  }

  private drawArchitecturalHouseBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, presetName: string): void {
    // Twilight sky gradient + subtle starfield + front lawn horizon
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.8);
    sky.addColorStop(0, '#040714');
    sky.addColorStop(0.55, '#0b132b');
    sky.addColorStop(1, '#151e34');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Subtle twilight stars
    ctx.fillStyle = 'rgba(226, 232, 240, 0.35)';
    for (let i = 0; i < 28; i++) {
      const sx = ((Math.sin(i * 78.233) * 43758.5453) % 1 + 1) % 1;
      const sy = (((Math.sin(i * 19.19 + 4) * 12345.6789) % 1 + 1) % 1) * 0.42;
      ctx.fillRect(sx * w, sy * h, 1.5, 1.5);
    }

    // Dark front yard lawn
    const lawn = ctx.createLinearGradient(0, h * 0.76, 0, h);
    lawn.addColorStop(0, '#081412');
    lawn.addColorStop(1, '#050b0c');
    ctx.fillStyle = lawn;
    ctx.fillRect(0, h * 0.76, w, h * 0.24);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1.5;

    if (presetName === 'modern_home') {
      // Modern cantilevered two-story architecture
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(w * 0.19, h * 0.22, w * 0.52, h * 0.26);
      ctx.strokeRect(w * 0.19, h * 0.22, w * 0.52, h * 0.26);
      ctx.fillStyle = '#111827';
      ctx.fillRect(w * 0.18, h * 0.48, w * 0.68, h * 0.3);
      ctx.strokeRect(w * 0.18, h * 0.48, w * 0.68, h * 0.3);
      // Warm interior glass hint
      ctx.fillStyle = 'rgba(255, 196, 120, 0.08)';
      ctx.fillRect(w * 0.29, h * 0.27, w * 0.34, h * 0.17);
      ctx.fillRect(w * 0.34, h * 0.54, w * 0.32, h * 0.2);
      // Courtyard evergreen tree silhouette
      ctx.fillStyle = '#071a16';
      ctx.beginPath();
      ctx.moveTo(w * 0.11, h * 0.47);
      ctx.lineTo(w * 0.04, h * 0.79);
      ctx.lineTo(w * 0.18, h * 0.79);
      ctx.closePath();
      ctx.fill();
      return;
    }

    if (presetName === 'holiday_yard') {
      // Grand suburban house centered-right + huge yard mega-tree on left
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(w * 0.28, h * 0.47, w * 0.54, h * 0.31);
      ctx.strokeRect(w * 0.28, h * 0.47, w * 0.54, h * 0.31);
      // Pitched roof gable
      ctx.fillStyle = '#0b1120';
      ctx.beginPath();
      ctx.moveTo(w * 0.27, h * 0.47);
      ctx.lineTo(w * 0.55, h * 0.16);
      ctx.lineTo(w * 0.83, h * 0.47);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Warm glowing door/windows
      ctx.fillStyle = 'rgba(255, 190, 100, 0.09)';
      ctx.fillRect(w * 0.34, h * 0.55, w * 0.1, h * 0.12);
      ctx.fillRect(w * 0.66, h * 0.55, w * 0.1, h * 0.12);
      ctx.fillRect(w * 0.51, h * 0.58, w * 0.08, h * 0.2);
      // Giant mega-tree cone silhouette left + accent tree right
      ctx.fillStyle = '#071c15';
      ctx.beginPath();
      ctx.moveTo(w * 0.19, h * 0.35);
      ctx.lineTo(w * 0.07, h * 0.82);
      ctx.lineTo(w * 0.31, h * 0.82);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(w * 0.88, h * 0.5);
      ctx.lineTo(w * 0.81, h * 0.81);
      ctx.lineTo(w * 0.95, h * 0.81);
      ctx.closePath();
      ctx.fill();
      return;
    }

    // Classic Suburban House (2-story main gable + attached garage + porch + front tree)
    // Main house body
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(w * 0.22, h * 0.46, w * 0.44, h * 0.32);
    ctx.strokeRect(w * 0.22, h * 0.46, w * 0.44, h * 0.32);
    // Main roof gable
    ctx.fillStyle = '#0b1120';
    ctx.beginPath();
    ctx.moveTo(w * 0.21, h * 0.46);
    ctx.lineTo(w * 0.44, h * 0.18);
    ctx.lineTo(w * 0.67, h * 0.46);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Chimney
    ctx.fillStyle = '#141d31';
    ctx.fillRect(w * 0.53, h * 0.18, w * 0.045, h * 0.12);
    // Attached garage
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(w * 0.62, h * 0.52, w * 0.24, h * 0.26);
    ctx.strokeRect(w * 0.62, h * 0.52, w * 0.24, h * 0.26);
    ctx.fillStyle = '#0b1120';
    ctx.beginPath();
    ctx.moveTo(w * 0.61, h * 0.52);
    ctx.lineTo(w * 0.74, h * 0.37);
    ctx.lineTo(w * 0.87, h * 0.52);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Subtle dark windows & door
    ctx.fillStyle = 'rgba(255, 188, 102, 0.09)';
    ctx.fillRect(w * 0.39, h * 0.29, w * 0.1, h * 0.11);
    ctx.fillRect(w * 0.39, h * 0.58, w * 0.09, h * 0.2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fillRect(w * 0.64, h * 0.56, w * 0.2, h * 0.22);
    ctx.strokeRect(w * 0.64, h * 0.56, w * 0.2, h * 0.22);
    // Front yard tree silhouette
    ctx.fillStyle = '#071b16';
    ctx.beginPath();
    ctx.moveTo(w * 0.13, h * 0.45);
    ctx.lineTo(w * 0.05, h * 0.8);
    ctx.lineTo(w * 0.21, h * 0.8);
    ctx.closePath();
    ctx.fill();
  }

  public render(rendered: RenderedStageFixture[], brightness = 1.0, presetName = ''): void {
    this.lastRendered = rendered;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    if (w <= 0 || h <= 0) return;

    const isHousePreset =
      presetName === 'classic_house' || presetName === 'modern_home' || presetName === 'holiday_yard';

    // 1. Stage Background, Architectural House Silhouette, or User Uploaded Photo
    ctx.fillStyle = '#07090f';
    ctx.fillRect(0, 0, w, h);

    if (this.backdropImg) {
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.drawImage(this.backdropImg, 0, 0, w, h);
      ctx.restore();
    } else if (isHousePreset) {
      this.drawArchitecturalHouseBackdrop(ctx, w, h, presetName);
    }

    // Subtle architectural stage truss grid (dimmer over house silhouette)
    ctx.strokeStyle = isHousePreset ? 'rgba(148, 163, 184, 0.03)' : 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    const cols = 10;
    const rows = 6;
    for (let c = 1; c < cols; c++) {
      const x = (c / cols) * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let r = 1; r < rows; r++) {
      const y = (r / rows) * h;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // 2. Volumetric Moving-Head Cones & Architectural Eave Downlight Wall-Wash
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let fIdx = 0; fIdx < rendered.length; fIdx++) {
      const rf = rendered[fIdx];
      if (!rf.fixture.enabled) continue;
      if (
        isHousePreset &&
        (rf.fixture.kind === 'gable' || (rf.fixture.kind === 'strip' && rf.fixture.group === 'center'))
      ) {
        const coneStep = Math.max(2, Math.floor(rf.coords.length / 7));
        const coneH = h * 0.14;
        const coneW = w * 0.038;
        for (let i = 0; i < rf.coords.length; i += coneStep) {
          const [r, g, b] = rf.pixels[i];
          const lum = (r * 0.3 + g * 0.59 + b * 0.11) * brightness;
          if (lum < 0.05) continue;
          const cx = rf.coords[i].x * w;
          const cy = rf.coords[i].y * h;
          const grad = ctx.createLinearGradient(cx, cy, cx, cy + coneH);
          grad.addColorStop(
            0,
            `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${clamp01(lum * 0.38)})`
          );
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(cx - coneW * 0.25, cy);
          ctx.lineTo(cx + coneW * 0.25, cy);
          ctx.lineTo(cx + coneW, cy + coneH);
          ctx.lineTo(cx - coneW, cy + coneH);
          ctx.closePath();
          ctx.fill();
        }
      }
      if (rf.fixture.kind === 'moving_head' && rf.pixels.length > 0) {
        const [r, g, b] = rf.pixels[0];
        const cx = rf.fixture.x * w;
        const cy = rf.fixture.y * h;
        const len = Math.max(w, h) * 0.55;
        const spread = 0.16;
        const x1 = cx + Math.cos(rf.beamAngleRad - spread) * len;
        const y1 = cy + Math.sin(rf.beamAngleRad - spread) * len;
        const x2 = cx + Math.cos(rf.beamAngleRad + spread) * len;
        const y2 = cy + Math.sin(rf.beamAngleRad + spread) * len;

        const grad = ctx.createLinearGradient(cx, cy, (x1 + x2) / 2, (y1 + y2) / 2);
        const alpha = clamp01((r * 0.3 + g * 0.59 + b * 0.11) * brightness * 0.65);
        grad.addColorStop(0, `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 3. Diffused LED Ambient Bloom
    const bloomRad = Math.max(18, Math.min(w, h) * 0.11);
    for (let fIdx = 0; fIdx < rendered.length; fIdx++) {
      const rf = rendered[fIdx];
      if (!rf.fixture.enabled) continue;
      const step = Math.max(1, Math.floor(rf.coords.length / 8));
      for (let i = 0; i < rf.coords.length; i += step) {
        const px = rf.coords[i].x * w;
        const py = rf.coords[i].y * h;
        const [r, g, b] = rf.pixels[i];
        const intensity = (r * 0.3 + g * 0.59 + b * 0.11) * brightness * 0.38;
        if (intensity < 0.015) continue;
        const grad = ctx.createRadialGradient(px, py, 0, px, py, bloomRad);
        grad.addColorStop(0, `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${intensity})`);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(px - bloomRad, py - bloomRad, bloomRad * 2, bloomRad * 2);
      }
    }
    ctx.restore();

    // 4. Individual LED Nodes + Fixture Labels + Selection Ring
    const dpr = window.devicePixelRatio || 1;
    for (let fIdx = 0; fIdx < rendered.length; fIdx++) {
      const rf = rendered[fIdx];
      const isSelected = rf.fixture.id === this.selectedId;
      const dotR = rf.fixture.kind === 'moving_head' ? 6 * dpr : 3.2 * dpr;

      for (let i = 0; i < rf.coords.length; i++) {
        const px = rf.coords[i].x * w;
        const py = rf.coords[i].y * h;
        const [r, g, b] = rf.pixels[i];
        const cr = Math.round(clamp01(r * brightness) * 255);
        const cg = Math.round(clamp01(g * brightness) * 255);
        const cb = Math.round(clamp01(b * brightness) * 255);

        ctx.fillStyle = rf.fixture.enabled ? `rgb(${cr}, ${cg}, ${cb})` : '#1e293b';
        ctx.beginPath();
        ctx.arc(px, py, dotR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Fixture Center Handle + Group Tag
      const hx = rf.fixture.x * w;
      const hy = rf.fixture.y * h;
      const grpCol = STAGE_GROUP_COLORS[rf.fixture.group] || '#38bdf8';
      ctx.strokeStyle = isSelected ? '#ffffff' : grpCol;
      ctx.lineWidth = (isSelected ? 2.5 : 1.2) * dpr;
      ctx.beginPath();
      ctx.arc(hx, hy, (isSelected ? 10 : 6) * dpr, 0, Math.PI * 2);
      ctx.stroke();

      ctx.font = `600 ${Math.round(10 * dpr)}px monospace`;
      ctx.textAlign = 'center';
      ctx.fillStyle = isSelected ? '#ffffff' : 'rgba(226,232,240,0.85)';
      ctx.fillText(
        `${rf.fixture.name} [${rf.fixture.group}]`,
        hx,
        hy - 12 * dpr
      );
    }
  }
}
