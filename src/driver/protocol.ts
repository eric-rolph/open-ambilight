import { ChainSegment, ColorOrder, DimmingCurve, GradientConfig, LedChipsetId, MsiHeaderId, RGB, StripZone } from '../types';
import { clamp01, gamma, hexToRgb, hsvToRgb } from '../engine/math';

export interface FrameEncodeOptions {
  brightness: number;
  colorOrder?: ColorOrder;
  perPixelColorOrders?: ColorOrder[];
  applyGamma?: boolean;
  dimmingCurve?: DimmingCurve;
  gammaValue?: number;
  dimToWarm?: boolean;
  spatialDither?: boolean;
  maxCurrentMa?: number;
  whiteBalance?: [number, number, number];
  reverse?: boolean;
  startOffset?: number;
}

export interface TheatricalGelSwatch {
  code: string;
  name: string;
  hex: string;
  family: 'warm' | 'cool' | 'dramatic';
}

/**
 * Curated Rosco & LEE Filters theatrical gel presets used in Broadway, cinema & themed environments.
 */
export const THEATRICAL_GEL_SWATCHES: readonly TheatricalGelSwatch[] = [
  { code: 'R02', name: 'Bastard Amber', hex: '#FFB870', family: 'warm' },
  { code: 'L204', name: 'Full CTO Tungsten', hex: '#FF9B42', family: 'warm' },
  { code: 'L152', name: 'Pale Gold', hex: '#FFD88A', family: 'warm' },
  { code: 'R36', name: 'Medium Pink', hex: '#FF7EB6', family: 'warm' },
  { code: 'L194', name: 'Surprise Pink', hex: '#E680FF', family: 'dramatic' },
  { code: 'R54', name: 'Special Lavender', hex: '#B4A7FF', family: 'cool' },
  { code: 'L201', name: 'Full CTB Daylight', hex: '#A8D0FF', family: 'cool' },
  { code: 'R65', name: 'Daylight Blue', hex: '#5EB6FF', family: 'cool' },
  { code: 'L115', name: 'Peacock Blue', hex: '#00D4C8', family: 'cool' },
  { code: 'L181', name: 'Congo Blue', hex: '#3B28FF', family: 'dramatic' },
  { code: 'R26', name: 'Light Red', hex: '#FF2A3C', family: 'dramatic' },
  { code: 'L139', name: 'Primary Green', hex: '#00C853', family: 'dramatic' },
];

/**
 * CIE 1931 Lightness (L*) perceptual dimming curve.
 * Maps perceptual input [0..1] to linear LED optical power [0..1] for butter-smooth low-end fades.
 */
export function cie1931Luminance(v: number): number {
  const x = clamp01(v);
  if (x <= 0.08) {
    return x / 9.033;
  }
  return Math.pow((x + 0.16) / 1.16, 3);
}

/**
 * Emulate incandescent tungsten "Dim-to-Warm" red-shift (Disney Imagineering / theatrical dimmers).
 * As brightness drops below 1.0, progressively warms the spectrum toward candlelit amber (1800K).
 */
export function applyDimToWarm(r: number, g: number, b: number, brightness: number): RGB {
  const dimFactor = clamp01(1.0 - brightness); // 0 at full bright, ~0.95 at 5% dim
  const warmth = dimFactor * dimFactor;
  const rGain = 1.0 + 0.08 * warmth;
  const gGain = 1.0 - 0.34 * warmth;
  const bGain = 1.0 - 0.68 * warmth;
  return [clamp01(r * rGain), clamp01(g * gGain), clamp01(b * bGain)];
}

/**
 * Convert Planckian blackbody color temperature in Kelvin (1800K - 9000K) to normalized RGB [0..1].
 * Based on Tanner Helland's blackbody approximation widely used in architectural LED controllers.
 */
export function kelvinToRgb(kelvin: number): RGB {
  const k = Math.max(1000, Math.min(12000, kelvin)) / 100;
  let r: number;
  let g: number;
  let b: number;

  if (k <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(k) - 161.1195681661;
    b = k <= 19 ? 0 : 138.5177312231 * Math.log(k - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(k - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(k - 60, -0.0755148492);
    b = 255;
  }

  return [clamp01(r / 255), clamp01(g / 255), clamp01(b / 255)];
}

export function kelvinToHex(kelvin: number): string {
  const [r, g, b] = kelvinToRgb(kelvin);
  const toHex = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export interface ChipsetPreset {
  id: LedChipsetId;
  label: string;
  colorOrder: ColorOrder;
  voltage: number;
  maPerLedFullWhite: number;
  notes: string;
}

export const LED_CHIPSET_PRESETS: readonly ChipsetPreset[] = [
  {
    id: 'standard_rgb',
    label: 'Motherboard / OpenRGB / WLED (RGB)',
    colorOrder: 'RGB',
    voltage: 5,
    maPerLedFullWhite: 50,
    notes: 'MSI JARGB_V2, ASUS Aura, Gigabyte, ASRock, OpenRGB & WLED handle wire order internally.',
  },
  {
    id: 'ws2812b',
    label: 'WS2812B / NeoPixel / SK6812 RGB (GRB)',
    colorOrder: 'GRB',
    voltage: 5,
    maPerLedFullWhite: 60,
    notes: 'Most common 5V 3-pin addressable LED strip worldwide.',
  },
  {
    id: 'sk6812_rgbw',
    label: 'SK6812 RGBW / WS2814 (GRBW 4-Ch)',
    colorOrder: 'GRBW',
    voltage: 5,
    maPerLedFullWhite: 80,
    notes: 'Dedicated white diode with automatic RGB-to-RGBW white extraction.',
  },
  {
    id: 'ws2811_12v',
    label: 'WS2811 / UCS1903 12V Strip (BRG)',
    colorOrder: 'BRG',
    voltage: 12,
    maPerLedFullWhite: 60,
    notes: '12V addressable strips (often 3 LEDs per IC, BRG byte order).',
  },
  {
    id: 'ws2815',
    label: 'WS2813 / WS2815 Dual-Data Backup (GRB)',
    colorOrder: 'GRB',
    voltage: 12,
    maPerLedFullWhite: 45,
    notes: 'Breakpoint-continuous dual-signal strips (5V WS2813 / 12V WS2815).',
  },
  {
    id: 'apa102',
    label: 'APA102 / SK9822 / HD107S DotStar (BGR)',
    colorOrder: 'BGR',
    voltage: 5,
    maPerLedFullWhite: 60,
    notes: 'High-PWM-rate SPI clock+data strips (zero flicker on camera).',
  },
];

export function isRgbwColorOrder(order: ColorOrder | undefined): boolean {
  return order === 'GRBW' || order === 'RGBW';
}

export function bytesPerPixel(order: ColorOrder | undefined): 3 | 4 {
  return isRgbwColorOrder(order) ? 4 : 3;
}

/**
 * Estimate total strip current draw in milliamps (mA) for a frame at the given brightness.
 * Assumes ~20mA per full channel (60mA full white for RGB, ~55mA with white extraction for RGBW) + ~1mA IC idle/LED.
 */
export function estimateFrameCurrentMa(
  pixels: RGB[],
  brightness: number,
  whiteBalance: [number, number, number] = [1, 1, 1],
  maPerChannel = 20
): number {
  const n = pixels.length;
  if (n === 0) return 0;
  let total = n * 1.0; // ~1mA quiescent IC current per LED
  const [wbR, wbG, wbB] = whiteBalance;
  for (let i = 0; i < n; i++) {
    const r = clamp01(pixels[i][0] * brightness * wbR);
    const g = clamp01(pixels[i][1] * brightness * wbG);
    const b = clamp01(pixels[i][2] * brightness * wbB);
    total += (r + g + b) * maPerChannel;
  }
  return Math.round(total);
}

/**
 * Compute brightness scale factor [0..1] to stay safely under maxCurrentMa (0 = unlimited).
 */
export function computePowerLimitScale(
  pixels: RGB[],
  brightness: number,
  maxCurrentMa: number,
  whiteBalance: [number, number, number] = [1, 1, 1]
): number {
  if (!maxCurrentMa || maxCurrentMa <= 0) return 1.0;
  const est = estimateFrameCurrentMa(pixels, brightness, whiteBalance);
  if (est <= maxCurrentMa || est <= 0) return 1.0;
  // The estimated idle load stays constant even at zero brightness. A minimum
  // brightness floor would defeat a low budget on a long strip.
  const idle = pixels.length;
  return maxCurrentMa <= idle ? 0 : (maxCurrentMa - idle) / (est - idle);
}

/**
 * Compute minimum inter-frame interval (ms) so serial writes never overrun the UART buffer
 * (8N1 = 10 bits per byte, plus 2 ms turnaround margin, capped at >= 16 ms / ~60 FPS).
 */
export function computeMinFrameIntervalMs(numLeds: number, baudRate: number, bpp: 3 | 4 = 3): number {
  const totalBytes = 6 + Math.max(1, numLeds) * bpp;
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
 * Encode RGB pixel floats [0..1] into packed 3-byte (RGB/GRB/BGR/BRG/RBG/GBR)
 * or 4-byte (GRBW/RGBW with white extraction) Uint8Array.
 */
export function encodeRawRgbBytes(
  pixels: RGB[],
  options: FrameEncodeOptions,
  reuseBuffer?: Uint8Array | null,
  destOffset = 0
): Uint8Array {
  const numLeds = pixels.length;
  const colorOrder: ColorOrder = options.colorOrder ?? 'RGB';
  const bpp = bytesPerPixel(colorOrder);
  const needed = destOffset + numLeds * bpp;
  const buffer = reuseBuffer && reuseBuffer.length >= needed ? reuseBuffer : new Uint8Array(needed);

  const ordered = remapStripPixels(pixels, options.reverse ?? false, options.startOffset ?? 0);
  const applyGamma = options.applyGamma ?? true;
  const curve: DimmingCurve = options.dimmingCurve ?? (applyGamma ? 'gamma' : 'linear');
  const gammaExp = options.gammaValue ?? 2.2;
  const useDimToWarm = Boolean(options.dimToWarm);
  const useDither = Boolean(options.spatialDither);
  const wb: [number, number, number] = options.whiteBalance ?? [1, 1, 1];
  const powerScale = computePowerLimitScale(ordered, options.brightness, options.maxCurrentMa ?? 0, wb);
  const br = options.brightness * powerScale;
  const [wbR, wbG, wbB] = wb;

  const perPixelOrders = options.perPixelColorOrders;
  let errR = 0;
  let errG = 0;
  let errB = 0;
  let offset = destOffset;
  for (let i = 0; i < numLeds; i++) {
    let r = ordered[i][0] * br * wbR;
    let g = ordered[i][1] * br * wbG;
    let b = ordered[i][2] * br * wbB;

    if (useDimToWarm) {
      [r, g, b] = applyDimToWarm(r, g, b, br);
    }

    if (curve === 'cie1931') {
      r = cie1931Luminance(r);
      g = cie1931Luminance(g);
      b = cie1931Luminance(b);
    } else if (curve === 'gamma') {
      r = gamma(r, gammaExp);
      g = gamma(g, gammaExp);
      b = gamma(b, gammaExp);
    }

    let rb: number;
    let gb: number;
    let bb: number;
    if (useDither) {
      const rf = clamp01(r) * 255 + errR;
      const gf = clamp01(g) * 255 + errG;
      const bf = clamp01(b) * 255 + errB;
      rb = Math.max(0, Math.min(255, Math.round(rf)));
      gb = Math.max(0, Math.min(255, Math.round(gf)));
      bb = Math.max(0, Math.min(255, Math.round(bf)));
      // Carry 75% of sub-bit quantization error forward so dim gradients stay silky without oscillation
      errR = (rf - rb) * 0.75;
      errG = (gf - gb) * 0.75;
      errB = (bf - bb) * 0.75;
    } else {
      rb = Math.floor(clamp01(r) * 255);
      gb = Math.floor(clamp01(g) * 255);
      bb = Math.floor(clamp01(b) * 255);
    }
    const pxOrder: ColorOrder = perPixelOrders && i < perPixelOrders.length ? perPixelOrders[i] : colorOrder;

    if (bpp === 4) {
      // Extract pure white component into dedicated W diode for SK6812 RGBW / WS2814
      const wbByte = Math.min(rb, gb, bb);
      const rRem = rb - wbByte;
      const gRem = gb - wbByte;
      const bRem = bb - wbByte;
      if (pxOrder === 'GRBW' || pxOrder === 'GRB') {
        buffer[offset++] = gRem;
        buffer[offset++] = rRem;
        buffer[offset++] = bRem;
        buffer[offset++] = wbByte;
      } else {
        buffer[offset++] = rRem;
        buffer[offset++] = gRem;
        buffer[offset++] = bRem;
        buffer[offset++] = wbByte;
      }
    } else if (pxOrder === 'GRB' || pxOrder === 'GRBW') {
      buffer[offset++] = gb;
      buffer[offset++] = rb;
      buffer[offset++] = bb;
    } else if (pxOrder === 'BGR') {
      buffer[offset++] = bb;
      buffer[offset++] = gb;
      buffer[offset++] = rb;
    } else if (pxOrder === 'BRG') {
      buffer[offset++] = bb;
      buffer[offset++] = rb;
      buffer[offset++] = gb;
    } else if (pxOrder === 'RBG') {
      buffer[offset++] = rb;
      buffer[offset++] = bb;
      buffer[offset++] = gb;
    } else if (pxOrder === 'GBR') {
      buffer[offset++] = gb;
      buffer[offset++] = bb;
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
 * Encode an RGB/RGBW pixel frame into an Adalight serial packet:
 *   Bytes 0..2: 'A' (0x41), 'd' (0x64), 'a' (0x61)
 *   Bytes 3..4: (LED count - 1) big-endian uint16
 *   Byte  5:    hi ^ lo ^ 0x55 XOR checksum
 *   Bytes 6..:  bpp * numLeds color bytes in requested colorOrder
 */
export function encodeAdalightFrame(
  pixels: RGB[],
  options: FrameEncodeOptions,
  reuseBuffer?: Uint8Array | null
): Uint8Array {
  const numLeds = pixels.length;
  const bpp = bytesPerPixel(options.colorOrder);
  const totalBytes = 6 + numLeds * bpp;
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
 * Encode a TPM2 serial protocol frame (widely supported by WLED USB, Glediator, Jinx!, FastLED):
 *   Byte 0: 0xC9 (start byte)
 *   Byte 1: 0xDA (data frame)
 *   Bytes 2..3: payload length (big-endian uint16)
 *   Bytes 4..4+len-1: color bytes
 *   Last byte: 0x36 (end byte)
 */
export function encodeTpm2Frame(
  pixels: RGB[],
  options: FrameEncodeOptions,
  reuseBuffer?: Uint8Array | null
): Uint8Array {
  const numLeds = pixels.length;
  const bpp = bytesPerPixel(options.colorOrder);
  const payloadLen = numLeds * bpp;
  const totalBytes = 5 + payloadLen;
  const buffer = reuseBuffer && reuseBuffer.length === totalBytes ? reuseBuffer : new Uint8Array(totalBytes);

  buffer[0] = 0xc9;
  buffer[1] = 0xda;
  buffer[2] = (payloadLen >> 8) & 0xff;
  buffer[3] = payloadLen & 0xff;
  encodeRawRgbBytes(pixels, options, buffer, 4);
  buffer[4 + payloadLen] = 0x36;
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
  for (let row = 0; row < 4; row++) {
    payload.set(activeRow, row * 16);
  }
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

  payload[0] = 0x09;
  payload[1] = hdr0;
  payload[2] = hdr1;
  payload[3] = 0x00;
  payload[4] = 0x00;
  payload[5] = count & 0xff;

  const slice = pixels.length > count ? pixels.slice(0, count) : pixels;
  // MSI motherboard hardware expects 3-byte RGB per LED
  const safeOrder: ColorOrder = isRgbwColorOrder(options.colorOrder) ? 'RGB' : (options.colorOrder ?? 'RGB');
  encodeRawRgbBytes(slice, { ...options, colorOrder: safeOrder }, payload, 6);
  return payload;
}

/**
 * Build chunked 64-byte Output Report payloads for ASUS Aura USB Motherboards (Report ID 0xEC).
 * Matches OpenRGB AuraUSBController::SendDirect (20 LEDs/packet, 0x40 direct mode, 0x80 apply on final chunk).
 */
export function encodeAsusAuraDirectPackets(
  pixels: RGB[],
  channel: number,
  options: FrameEncodeOptions
): Uint8Array[] {
  const safeOrder: ColorOrder = isRgbwColorOrder(options.colorOrder) ? 'RGB' : (options.colorOrder ?? 'RGB');
  const rgbBytes = encodeRawRgbBytes(pixels, { ...options, colorOrder: safeOrder });
  const totalLeds = pixels.length;
  const LEDS_PER_PACKET = 20;
  const packets: Uint8Array[] = [];

  let configured = 0;
  let command = channel & 0x0f;
  let ledsOffset = 0;

  while (configured < totalLeds) {
    let chunkCount = LEDS_PER_PACKET;
    if (configured + chunkCount >= totalLeds) {
      command |= 0x80; // AURA_DIRECT_CMD_APPLY
      chunkCount = totalLeds - configured;
    }

    const pkt = new Uint8Array(64); // Report ID 0xEC is passed separately to WebHID sendReport(0xEC, pkt)
    pkt[0] = 0x40; // AURA_CONTROL_MODE_DIRECT
    pkt[1] = command;
    pkt[2] = ledsOffset & 0xff;
    pkt[3] = chunkCount & 0xff;

    for (let i = 0; i < chunkCount; i++) {
      const src = (configured + i) * 3;
      pkt[4 + i * 3 + 0] = rgbBytes[src];
      pkt[4 + i * 3 + 1] = rgbBytes[src + 1];
      pkt[4 + i * 3 + 2] = rgbBytes[src + 2];
    }

    packets.push(pkt);
    configured += chunkCount;
    ledsOffset += chunkCount;
    if (configured > 255) {
      command |= 0x10; // AURA_DIRECT_CMD_8BIT_OVERFLOW
      ledsOffset = configured - 256;
    }
  }

  return packets;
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
 * Render independent strip segments (legacy equal-split helper).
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
 * Sum total physical LEDs across a heterogeneous daisy-chain of strips/fans/segments.
 */
export function getTotalChainLeds(segments: readonly ChainSegment[]): number {
  let total = 0;
  for (const seg of segments) {
    total += Math.max(1, Math.min(600, Math.round(seg.ledCount || 1)));
  }
  return Math.max(1, total);
}

/**
 * Parse shorthand daisy-chain syntax like "24, 24, 30, 60", "12+16+24+24", or "4x24, 60"
 * into an array of segment LED counts.
 */
export function parseChainShorthand(input: string): number[] {
  const tokens = (input || '')
    .split(/[,+\s;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const counts: number[] = [];
  for (const tok of tokens) {
    const mult = /^(\d+)\s*[xX*]\s*(\d+)$/.exec(tok);
    if (mult) {
      const reps = Math.max(1, Math.min(16, parseInt(mult[1], 10)));
      const leds = Math.max(1, Math.min(600, parseInt(mult[2], 10)));
      for (let r = 0; r < reps && counts.length < 16; r++) {
        counts.push(leds);
      }
      continue;
    }
    const n = parseInt(tok, 10);
    if (Number.isFinite(n) && n >= 1 && counts.length < 16) {
      counts.push(Math.max(1, Math.min(600, n)));
    }
  }
  return counts;
}

function sampleResampledRgb(source: readonly RGB[], u: number): RGB {
  const n = source.length;
  if (n === 0) return [0, 0, 0];
  if (n === 1) return source[0];
  const pos = clamp01(u) * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, lo + 1);
  const f = pos - lo;
  const a = source[lo];
  const b = source[hi];
  return [
    a[0] + (b[0] - a[0]) * f,
    a[1] + (b[1] - a[1]) * f,
    a[2] + (b[2] - a[2]) * f,
  ];
}

/**
 * Map a source frame through a heterogeneous daisy chain of arbitrary strip lengths.
 * Supports:
 *  - 'chain': continuous sequential flow across unequal strips (e.g. 12 -> 16 -> 24 -> 60)
 *  - 'mirror': mirrors the entire animation onto this strip's exact length
 *  - 'mirror-rev': mirrors + flips direction (symmetrical twin-strip effects)
 *  - per-segment reverse, brightness trim, and enabled/mute (for hidden spacer LEDs)
 */
export function applyChainTopology(sourcePixels: readonly RGB[], segments: readonly ChainSegment[]): RGB[] {
  if (!segments || segments.length === 0) {
    return [...sourcePixels];
  }

  const totalLeds = getTotalChainLeds(segments);
  const out: RGB[] = new Array(totalLeds);

  // Sum LEDs belonging to continuous 'chain' segments so sequential animations flow seamlessly across them
  let totalChainFlowLeds = 0;
  for (const seg of segments) {
    if (seg.flowMode === 'chain') {
      totalChainFlowLeds += Math.max(1, Math.round(seg.ledCount));
    }
  }

  let writeIdx = 0;
  let chainCursor = 0;

  for (const seg of segments) {
    const segLen = Math.max(1, Math.min(600, Math.round(seg.ledCount)));
    const br = seg.enabled ? clamp01(seg.brightness) : 0;
    const isFlipped = seg.reverse !== (seg.flowMode === 'mirror-rev');

    for (let j = 0; j < segLen; j++) {
      if (!seg.enabled) {
        out[writeIdx++] = [0, 0, 0];
        continue;
      }

      const logicalJ = isFlipped ? segLen - 1 - j : j;
      let px: RGB;

      if (seg.flowMode === 'mirror' || seg.flowMode === 'mirror-rev') {
        const u = segLen > 1 ? logicalJ / (segLen - 1) : 0.5;
        px = sampleResampledRgb(sourcePixels, u);
      } else {
        // Continuous 'chain' mode across all sequential segments
        const globalPos = chainCursor + logicalJ;
        if (sourcePixels.length === totalChainFlowLeds && globalPos < sourcePixels.length) {
          px = sourcePixels[globalPos];
        } else {
          const u = totalChainFlowLeds > 1 ? globalPos / (totalChainFlowLeds - 1) : 0;
          px = sampleResampledRgb(sourcePixels, u);
        }
      }

      out[writeIdx++] = [px[0] * br, px[1] * br, px[2] * br];
    }

    if (seg.flowMode === 'chain') {
      chainCursor += segLen;
    }
  }

  return out;
}

/**
 * Paint each heterogeneous segment in the daisy chain with its own static zoneColor, brightness & enabled state.
 */
export function renderChainZonesFrame(segments: readonly ChainSegment[]): RGB[] {
  const totalLeds = getTotalChainLeds(segments);
  const out: RGB[] = new Array(totalLeds);
  let idx = 0;
  for (const seg of segments) {
    const segLen = Math.max(1, Math.min(600, Math.round(seg.ledCount)));
    const [r, g, b] = seg.enabled ? hexToRgb(seg.zoneColor) : [0, 0, 0];
    const br = seg.enabled ? clamp01(seg.brightness) : 0;
    const color: RGB = [r * br, g * br, b * br];
    for (let j = 0; j < segLen; j++) {
      out[idx++] = color;
    }
  }
  return out;
}

/**
 * Build a per-pixel ColorOrder map when mixed-chipset strips share a single daisy chain.
 * Returns undefined if all segments inherit the global color order (zero overhead fast-path).
 */
export function buildPerPixelColorOrders(
  segments: readonly ChainSegment[],
  defaultOrder: ColorOrder
): ColorOrder[] | undefined {
  const hasOverride = segments.some((s) => s.colorOrder !== 'inherit' && s.colorOrder !== defaultOrder);
  if (!hasOverride) return undefined;

  const out: ColorOrder[] = new Array(getTotalChainLeds(segments));
  let idx = 0;
  for (const seg of segments) {
    const segLen = Math.max(1, Math.min(600, Math.round(seg.ledCount)));
    const order: ColorOrder = seg.colorOrder === 'inherit' ? defaultOrder : seg.colorOrder;
    for (let j = 0; j < segLen; j++) {
      out[idx++] = order;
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
