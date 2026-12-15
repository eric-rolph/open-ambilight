import type { Show } from './model';
import { ShowEngine } from './engine';
import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';

// Use the same snapshot as a direct cue recall. A plot symbol samples the
// brightest emitter, so a dark LED at the start of a strip can't hide a chase.
export function plotLevels(canvas: HTMLCanvasElement, show: Show, index: number) {
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const cue = show.cues[index];
  const frame = engine.render({
    show,
    cue,
    time: cue.time,
    mix: 1,
    blackout: false,
    audio: EMPTY_AUDIO_ANALYSIS,
    suppressMarks: true,
  });
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width,
    h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  let lit = 0;
  const points = show.fixtures.map((f) => {
    const pixels = frame.rgb.get(f.id)!;
    let peak = 0,
      at = 0;
    for (let j = 0; j < pixels.length; j += 3) {
      const v = Math.max(pixels[j], pixels[j + 1], pixels[j + 2]);
      if (v > peak) {
        peak = v;
        at = j;
      }
    }
    if (peak) lit++;
    const x = 19 + f.x * (w - 38),
      y = 9 + f.y * (h - 18);
    const rgb = [pixels[at], pixels[at + 1], pixels[at + 2]]
      .map((v) => Math.round(255 * Math.pow(v / 255, 0.65)))
      .join(',');
    return { x, y, rgb, peak, wide: f.ledCount > 1, enabled: f.enabled };
  });
  const radius = Math.min(8, Math.max(2, 100 / Math.sqrt(points.length || 1)));
  ctx.globalCompositeOperation = 'lighter';
  for (const { x, y, peak, rgb } of points) {
    if (!peak) continue;
    const r = radius * 3;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(${rgb},.42)`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  ctx.globalCompositeOperation = 'lighter';
  for (const { x, y, rgb, peak, wide, enabled } of points) {
    ctx.globalCompositeOperation = peak && enabled ? 'lighter' : 'source-over';
    ctx.strokeStyle = '#51576b';
    ctx.fillStyle = peak ? `rgb(${rgb})` : '#343747';
    ctx.beginPath();
    if (wide) ctx.rect(x - 1.65 * radius, y - 0.63 * radius, 3.3 * radius, 1.26 * radius);
    else ctx.arc(x, y, radius * 0.83, 0, Math.PI * 2);
    if (enabled) ctx.fill();
    else ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
  return lit;
}
