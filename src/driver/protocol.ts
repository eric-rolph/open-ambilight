import { GradientConfig, MsiHeaderId, RGB, StripZone } from '../types';
import { clamp01, gamma, hexToRgb, hsvToRgb } from '../engine/math';

export interface FrameEncodeOptions {
  brightness: number;
  colorOrder?: 'RGB' | 'GRB' | 'BGR';
  applyGamma?: boolean;
  whiteBalance?: [number, number, number];
  reverse?: boolean;
  startOffset?: number;
}

/**
 * Compute minimum inter-frame interval (ms) so serial writes never overrun the UART buffer
 * (8N1 = 10 bits per byte, plus 2 ms turnaround margin, capped at >= 16 ms / ~60 FPS).
 */
export function computeMinFrameIntervalMs(numLeds: number, baudRate: number): number {
  const totalBytes = 6 + Math.max(1, numLeds) * 3;
  const safeBaud = Math.max(9600, baudRate);
  return Math.max(16, Math.ceil(((totalBytes * 10) / safeBaud) * 1000) + 2);
}

/**
 * Transform pixel array according to physical strip start-offset and reverse orientation.
 */
export function remapStripPixels(pixels: RGB[], reverse = false, startOffset = 0): RGB[] {
  const n = pixels.length;
  if (n === 0) return [];
  const shift = ((startOffset % n) + n) % n;
  if (!reverse && shift === 0) return pixels;

  const out: RGB[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const srcIdx = reverse ? (n - 1 - i) : i;
    const mapped = (srcIdx + shift) % n;
    out[i] = pixels[mapped];
  }
  return out;
}

/**
 * Encode RGB pixel floats [0..1] into packed 3-byte-per-LED Uint8Array.
 */
export function encodeRawRgbBytes(
  pixels: RGB[],
  options: FrameEncodeOptions,
  reuseBuffer?: Uint8Array | null,
  destOffset = 0
): Uint8Array {
  const numLeds = pixels.length;
  const needed = destOffset + numLeds * 3;
  const buffer = reuseBuffer && reuseBuffer.length >= needed ? reuseBuffer : new Uint8Array(needed);

  const ordered = remapStripPixels(pixels, options.reverse ?? false, options.startOffset ?? 0);
  const colorOrder = options.colorOrder ?? 'RGB';
  const applyGamma = options.applyGamma ?? true;
  const [wbR, wbG, wbB] = options.whiteBalance ?? [1, 1, 1];
  const br = options.brightness;

  let offset = destOffset;
  for (let i = 0; i < numLeds; i++) {
    let r = ordered[i][0] * br * wbR;
    let g = ordered[i][1] * br * wbG;
    let b = ordered[i][2] * br * wbB;

    if (applyGamma) {
      r = gamma(r, 2.2);
      g = gamma(g, 2.2);
      b = gamma(b, 2.2);
    }

    const rb = Math.floor(clamp01(r) * 255);
    const gb = Math.floor(clamp01(g) * 255);
    const bb = Math.floor(clamp01(b) * 255);

    if (colorOrder === 'GRB') {
      buffer[offset++] = gb;
      buffer[offset++] = rb;
      buffer[offset++] = bb;
    } else if (colorOrder === 'BGR') {
      buffer[offset++] = bb;
      buffer[offset++] = gb;
      buffer[offset++] = rb;
    } else {
      buffer[offset++] = rb;
      buffer[offset++] = gb;
      buffer[offset++] = bb;
    }
  }

  return buffer;
}

/**
 * Encode an RGB pixel frame into an Adalight serial packet:
 *   Bytes 0..2: 'A' (0x41), 'd' (0x64), 'a' (0x61)
 *   Bytes 3..4: (LED count - 1) big-endian uint16
 *   Byte  5:    hi ^ lo ^ 0x55 XOR checksum
 *   Bytes 6..:  3 * numLeds color bytes in requested colorOrder
 */
export function encodeAdalightFrame(
  pixels: RGB[],
  options: FrameEncodeOptions,
  reuseBuffer?: Uint8Array | null
): Uint8Array {
  const numLeds = pixels.length;
  const totalBytes = 6 + numLeds * 3;
  const buffer = reuseBuffer && reuseBuffer.length === totalBytes ? reuseBuffer : new Uint8Array(totalBytes);

  const count = Math.max(0, numLeds - 1);
  const hi = (count >> 8) & 0xff;
  const lo = count & 0xff;
  const chk = hi ^ lo ^ 0x55;

  buffer[0] = 0x41; // 'A'
  buffer[1] = 0x64; // 'd'
  buffer[2] = 0x61; // 'a'
  buffer[3] = hi;
  buffer[4] = lo;
  buffer[5] = chk;

  encodeRawRgbBytes(pixels, options, buffer, 6);
  return buffer;
}

/**
 * Build the 289-byte payload for MSI Mystic Light 761-byte Report ID 0x50
 * (WebHID sendFeatureReport prepends Report ID 0x50 automatically -> 290 bytes total).
 */
export function encodeMsi761ConfigReport(hwLeds: number): Uint8Array {
  const count = Math.max(1, Math.min(240, Math.round(hwLeds)));
  const payload = new Uint8Array(289);
  const activeRow = [
    0x09, 0xff, 0x00, 0x00, 0x00, 0xff, 0x00, 0x00,
    0x00, 0xff, 0xff, 0xff, 0xff, 0x03, 0x15, count & 0xff,
  ];
  // Rows 0..3: JARGB 1, JARGB 2, JARGB 3, JAF
  for (let row = 0; row < 4; row++) {
    payload.set(activeRow, row * 16);
  }
  // Row 17: Select-all tail row
  const tailRow = [
    0x09, 0xff, 0x00, 0x00, 0x00, 0xff, 0x00, 0x00,
    0x00, 0xff, 0xff, 0xff, 0xff, 0x03, 0x95, 0x1e,
  ];
  payload.set(tailRow, 17 * 16);
  payload[288] = 0x00;
  return payload;
}

export function getMsiHeaderBytes(headerId: MsiHeaderId): [number, number] {
  switch (headerId) {
    case 'jargb2':
      return [0x04, 0x01];
    case 'jargb3':
      return [0x04, 0x02];
    case 'jaf':
      return [0x08, 0x00];
    case 'jargb1':
    default:
      return [0x04, 0x00];
  }
}

/**
 * Build the 760-byte payload for MSI Mystic Light 761-byte Report ID 0x51
 * (WebHID sendFeatureReport prepends Report ID 0x51 automatically -> 761 bytes total).
 */
export function encodeMsi761FrameReport(
  pixels: RGB[],
  headerId: MsiHeaderId,
  options: FrameEncodeOptions,
  reuseBuffer?: Uint8Array | null
): Uint8Array {
  const payload = reuseBuffer && reuseBuffer.length === 760 ? reuseBuffer : new Uint8Array(760);
  payload.fill(0);

  const count = Math.max(1, Math.min(240, pixels.length));
  const [hdr0, hdr1] = getMsiHeaderBytes(headerId);

  payload[0] = 0x09; // fixed1
  payload[1] = hdr0; // 0x04 ARGB, 0x08 JAF
  payload[2] = hdr1; // 0=JARGB1/JAF, 1=JARGB2, 2=JARGB3
  payload[3] = 0x00; // fixed2
  payload[4] = 0x00; // fixed3
  payload[5] = count & 0xff; // LED count

  const slice = pixels.length > count ? pixels.slice(0, count) : pixels;
  encodeRawRgbBytes(slice, options, payload, 6);
  return payload;
}

/**
 * Render multi-stop animated gradient across numLeds.
 */
export function renderGradientFrame(numLeds: number, t: number, cfg: GradientConfig): RGB[] {
  const n = Math.max(1, numLeds);
  const stopColors: RGB[] = (cfg.stops.length >= 2 ? cfg.stops : ['#00e5ff', '#ff007f']).map(hexToRgb);
  const k = stopColors.length;
  const out: RGB[] = new Array(n);

  const sampleMultiStop = (u: number): RGB => {
    const clamped = clamp01(u);
    const scaled = clamped * (k - 1);
    const idx = Math.min(k - 2, Math.floor(scaled));
    const f = scaled - idx;
    const a = stopColors[idx];
    const b = stopColors[idx + 1];
    return [
      a[0] + (b[0] - a[0]) * f,
      a[1] + (b[1] - a[1]) * f,
      a[2] + (b[2] - a[2]) * f,
    ];
  };

  const sampleLoop = (u: number): RGB => {
    const wrapped = ((u % 1) + 1) % 1;
    const scaled = wrapped * k;
    const idx = Math.floor(scaled) % k;
    const nextIdx = (idx + 1) % k;
    const f = scaled - Math.floor(scaled);
    const a = stopColors[idx];
    const b = stopColors[nextIdx];
    return [
      a[0] + (b[0] - a[0]) * f,
      a[1] + (b[1] - a[1]) * f,
      a[2] + (b[2] - a[2]) * f,
    ];
  };

  const speed = cfg.speed || 1.0;

  for (let i = 0; i < n; i++) {
    const u = n > 1 ? i / (n - 1) : 0;
    if (cfg.motion === 'flow') {
      out[i] = sampleLoop(u - t * 0.22 * speed);
    } else if (cfg.motion === 'mirror') {
      const distFromCenter = Math.abs(u - 0.5) * 2.0;
      out[i] = sampleLoop(distFromCenter - t * 0.28 * speed);
    } else if (cfg.motion === 'breathe') {
      const base = sampleMultiStop(u);
      const pulse = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 2.2 * speed));
      out[i] = [base[0] * pulse, base[1] * pulse, base[2] * pulse];
    } else if (cfg.motion === 'chase') {
      const base = sampleLoop(u - t * 0.15 * speed);
      const wave = Math.pow(0.5 + 0.5 * Math.sin((u * 18.0) - t * 6.0 * speed), 2.5);
      const gain = 0.18 + 0.82 * wave;
      out[i] = [base[0] * gain, base[1] * gain, base[2] * gain];
    } else {
      out[i] = sampleMultiStop(u);
    }
  }
  return out;
}

/**
 * Render independent strip segments (e.g. 4 strips x 24 LEDs = 96 LEDs).
 */
export function renderZonesFrame(numLeds: number, zones: StripZone[]): RGB[] {
  const n = Math.max(1, numLeds);
  const out: RGB[] = new Array(n);
  const zCount = Math.max(1, zones.length);

  for (let i = 0; i < n; i++) {
    const zIdx = Math.min(zCount - 1, Math.floor((i * zCount) / n));
    const z = zones[zIdx];
    if (!z || !z.enabled) {
      out[i] = [0, 0, 0];
    } else {
      const [r, g, b] = hexToRgb(z.color);
      const br = clamp01(z.brightness);
      out[i] = [r * br, g * br, b * br];
    }
  }
  return out;
}

/**
 * Render 10-second Hardware Diagnostic Strip Test (R -> G -> B -> W -> Sweeping Rainbow).
 */
export function renderHardwareTestFrame(numLeds: number, elapsedSec: number): { pixels: RGB[]; label: string } {
  const n = Math.max(1, numLeds);
  const t = elapsedSec % 10.0;
  if (t < 1.5) return { pixels: new Array(n).fill([1, 0, 0] as RGB), label: 'Hardware Test: Solid Red' };
  if (t < 3.0) return { pixels: new Array(n).fill([0, 1, 0] as RGB), label: 'Hardware Test: Solid Green' };
  if (t < 4.5) return { pixels: new Array(n).fill([0, 0, 1] as RGB), label: 'Hardware Test: Solid Blue' };
  if (t < 6.0) return { pixels: new Array(n).fill([1, 1, 1] as RGB), label: 'Hardware Test: Bright White' };
  const pixels: RGB[] = new Array(n);
  for (let i = 0; i < n; i++) {
    pixels[i] = hsvToRgb(((i / Math.max(12, n / 2.5)) - t * 0.9) % 1, 1.0, 1.0);
  }
  return { pixels, label: 'Hardware Test: Full-Strip Rainbow Sweep' };
}

/**
 * Pure border-zone box averaging + EMA temporal smoothing over RGBA imageData.
 */
export function samplePerimeterFromImageData(
  imgData: Uint8ClampedArray | Uint8Array,
  cw: number,
  ch: number,
  numLeds: number,
  fourSides: boolean,
  prevSmoothed: RGB[],
  smoothingAlpha = 0.35
): RGB[] {
  const out: RGB[] = new Array(numLeds);
  const resetEma = prevSmoothed.length !== numLeds;
  const zoneDepth = Math.max(2, Math.min(10, Math.floor(Math.min(cw, ch) * 0.12)));
  const halfSpan = Math.max(1, Math.min(4, Math.floor(Math.min(cw, ch) * 0.05)));

  for (let i = 0; i < numLeds; i++) {
    const fraction = (i + 0.5) / numLeds;
    let x0 = 0, x1 = 0, y0 = 0, y1 = 0;

    if (!fourSides) {
      // 3-sided: Left (up, 25%) -> Top (left-to-right, 50%) -> Right (down, 25%)
      if (fraction < 0.25) {
        const cy = Math.floor(ch - (fraction / 0.25) * ch);
        x0 = 0; x1 = zoneDepth;
        y0 = cy - halfSpan; y1 = cy + halfSpan;
      } else if (fraction < 0.75) {
        const cx = Math.floor(((fraction - 0.25) / 0.5) * cw);
        x0 = cx - halfSpan; x1 = cx + halfSpan;
        y0 = 0; y1 = zoneDepth;
      } else {
        const cy = Math.floor(((fraction - 0.75) / 0.25) * ch);
        x0 = cw - zoneDepth; x1 = cw;
        y0 = cy - halfSpan; y1 = cy + halfSpan;
      }
    } else {
      // 4-sided: Left (20%) -> Top (30%) -> Right (20%) -> Bottom (30%)
      if (fraction < 0.2) {
        const cy = Math.floor(ch - (fraction / 0.2) * ch);
        x0 = 0; x1 = zoneDepth;
        y0 = cy - halfSpan; y1 = cy + halfSpan;
      } else if (fraction < 0.5) {
        const cx = Math.floor(((fraction - 0.2) / 0.3) * cw);
        x0 = cx - halfSpan; x1 = cx + halfSpan;
        y0 = 0; y1 = zoneDepth;
      } else if (fraction < 0.7) {
        const cy = Math.floor(((fraction - 0.5) / 0.2) * ch);
        x0 = cw - zoneDepth; x1 = cw;
        y0 = cy - halfSpan; y1 = cy + halfSpan;
      } else {
        const cx = Math.floor(cw - ((fraction - 0.7) / 0.3) * cw);
        x0 = cx - halfSpan; x1 = cx + halfSpan;
        y0 = ch - zoneDepth; y1 = ch;
      }
    }

    x0 = Math.max(0, Math.min(cw - 1, x0));
    x1 = Math.max(x0 + 1, Math.min(cw, x1));
    y0 = Math.max(0, Math.min(ch - 1, y0));
    y1 = Math.max(y0 + 1, Math.min(ch, y1));

    let rSum = 0, gSum = 0, bSum = 0, count = 0;
    for (let py = y0; py < y1; py++) {
      const rowOffset = py * cw;
      for (let px = x0; px < x1; px++) {
        const idx = (rowOffset + px) * 4;
        rSum += imgData[idx];
        gSum += imgData[idx + 1];
        bSum += imgData[idx + 2];
        count++;
      }
    }

    const inv = count > 0 ? 1 / (count * 255) : 0;
    const r = rSum * inv;
    const g = gSum * inv;
    const b = bSum * inv;

    if (resetEma) {
      out[i] = [r, g, b];
    } else {
      const prev = prevSmoothed[i];
      out[i] = [
        prev[0] + (r - prev[0]) * smoothingAlpha,
        prev[1] + (g - prev[1]) * smoothingAlpha,
        prev[2] + (b - prev[2]) * smoothingAlpha,
      ];
    }
  }
  return out;
}
