import { describe, expect, it } from 'vitest';
import {
  applyChainTopology,
  buildPerPixelColorOrders,
  computeMinFrameIntervalMs,
  computePowerLimitScale,
  encodeAdalightFrame,
  encodeAsusAuraDirectPackets,
  encodeMsi761ConfigReport,
  encodeMsi761FrameReport,
  encodeRawRgbBytes,
  encodeTpm2Frame,
  estimateFrameCurrentMa,
  getTotalChainLeds,
  parseChainShorthand,
  remapStripPixels,
  renderChainZonesFrame,
  renderGradientFrame,
  renderHardwareTestFrame,
  renderZonesFrame,
  samplePerimeterFromImageData,
} from '../protocol';
import { ChainSegment, RGB } from '../../types';

describe('Adalight protocol encoding & calibration', () => {
  it('encodes exact Ada header, LED count, and XOR checksum', () => {
    const pixels: RGB[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const buf = encodeAdalightFrame(pixels, {
      brightness: 1.0,
      colorOrder: 'RGB',
      applyGamma: false,
    });
    expect(buf.length).toBe(6 + 3 * 3);
    expect(buf[0]).toBe(0x41); // 'A'
    expect(buf[1]).toBe(0x64); // 'd'
    expect(buf[2]).toBe(0x61); // 'a'
    // count = 3 - 1 = 2 -> hi=0, lo=2, chk=0^2^0x55 = 0x57
    expect(buf[3]).toBe(0x00);
    expect(buf[4]).toBe(0x02);
    expect(buf[5]).toBe(0x57);
    expect(Array.from(buf.slice(6))).toEqual([255, 0, 0, 0, 255, 0, 0, 0, 255]);
  });

  it('respects GRB and BGR color orders plus white-balance gains', () => {
    const pixels: RGB[] = [[1, 0.5, 0.25]];
    const grb = encodeAdalightFrame(pixels, {
      brightness: 1.0,
      colorOrder: 'GRB',
      applyGamma: false,
      whiteBalance: [0.5, 1.0, 1.0],
    });
    expect(grb[6]).toBe(Math.floor(0.5 * 255));   // G
    expect(grb[7]).toBe(Math.floor(0.5 * 255));   // R * 0.5
    expect(grb[8]).toBe(Math.floor(0.25 * 255));  // B

    const bgr = encodeAdalightFrame(pixels, {
      brightness: 1.0,
      colorOrder: 'BGR',
      applyGamma: false,
    });
    expect(bgr[6]).toBe(Math.floor(0.25 * 255));
    expect(bgr[7]).toBe(Math.floor(0.5 * 255));
    expect(bgr[8]).toBe(255);
  });

  it('remaps reverse orientation and circular startOffset accurately', () => {
    const px: RGB[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0]];
    expect(remapStripPixels(px, false, 1)).toEqual([[0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 0]]);
    expect(remapStripPixels(px, true, 0)).toEqual([[1, 1, 0], [0, 0, 1], [0, 1, 0], [1, 0, 0]]);
  });

  it('dynamically scales serial frame pacing interval with LED count & baud rate', () => {
    const fast = computeMinFrameIntervalMs(60, 500000);
    const slow = computeMinFrameIntervalMs(300, 115200);
    expect(fast).toBe(16); // clamped to 60 FPS floor
    expect(slow).toBeGreaterThan(75); // 906 bytes @ 115200 baud ~= 79ms + 2ms
  });
});

describe('Screen perimeter border-zone sampling & EMA smoothing', () => {
  it('samples distinct edge colors across 3-sided and 4-sided layouts and smooths transitions', () => {
    const w = 40;
    const h = 20;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        // Left edge red, top edge green, right edge blue, bottom edge yellow
        if (x < 6) { data[i] = 255; }
        else if (x >= w - 6) { data[i + 2] = 255; }
        else if (y < 6) { data[i + 1] = 255; }
        else if (y >= h - 6) { data[i] = 255; data[i + 1] = 255; }
        data[i + 3] = 255;
      }
    }

    const first = samplePerimeterFromImageData(data, w, h, 12, false, [], 0.5);
    expect(first.length).toBe(12);
    expect(first[1][0]).toBeGreaterThan(0.5);  // Left edge -> red
    expect(first[6][1]).toBeGreaterThan(0.5);  // Top edge -> green
    expect(first[10][2]).toBeGreaterThan(0.5); // Right edge -> blue

    // Black frame smoothed with alpha=0.5 halves previous luminance instead of flickering
    const black = new Uint8ClampedArray(w * h * 4);
    const smoothed = samplePerimeterFromImageData(black, w, h, 12, false, first, 0.5);
    expect(smoothed[6][1]).toBeCloseTo(first[6][1] * 0.5, 4);

    // 4-sided layout samples yellow along the bottom segment
    const four = samplePerimeterFromImageData(data, w, h, 20, true, [], 1.0);
    expect(four[17][0]).toBeGreaterThan(0.5);
    expect(four[17][1]).toBeGreaterThan(0.5);
  });
});

describe('MSI 761-byte WebHID reports, Gradients & Multi-Zone strips', () => {
  it('encodes exact 289-byte 0x50 config and 760-byte 0x51 frame payloads', () => {
    const cfg = encodeMsi761ConfigReport(96);
    expect(cfg.length).toBe(289);
    expect(cfg[0]).toBe(0x09);
    expect(cfg[14]).toBe(0x15);
    expect(cfg[15]).toBe(96); // JARGB 1 LED count
    expect(cfg[31]).toBe(96); // JARGB 2 LED count

    const pixels: RGB[] = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    const frame = encodeMsi761FrameReport(pixels, 'jargb1', {
      brightness: 1.0,
      applyGamma: false,
      colorOrder: 'RGB',
    });
    expect(frame.length).toBe(760);
    expect(frame[0]).toBe(0x09);
    expect(frame[1]).toBe(0x04); // JARGB
    expect(frame[2]).toBe(0x00); // JARGB 1
    expect(frame[5]).toBe(3);    // 3 LEDs
    expect(Array.from(frame.slice(6, 15))).toEqual([255, 0, 0, 0, 255, 0, 0, 0, 255]);
  });

  it('renders 4 independent 24-LED zones across a 96-LED strip', () => {
    const zones = [
      { id: 1, name: 'Strip 1', color: '#ff0000', brightness: 1.0, enabled: true },
      { id: 2, name: 'Strip 2', color: '#00ff00', brightness: 1.0, enabled: true },
      { id: 3, name: 'Strip 3', color: '#0000ff', brightness: 0.5, enabled: true },
      { id: 4, name: 'Strip 4', color: '#ffffff', brightness: 1.0, enabled: false },
    ];
    const px = renderZonesFrame(96, zones);
    expect(px.length).toBe(96);
    expect(px[0]).toEqual([1, 0, 0]);
    expect(px[24]).toEqual([0, 1, 0]);
    expect(px[48][2]).toBeCloseTo(0.5, 4);
    expect(px[72]).toEqual([0, 0, 0]); // Strip 4 disabled
  });

  it('renders smooth multi-stop gradients and hardware diagnostic test frames', () => {
    const grad = renderGradientFrame(96, 1.5, {
      enabled: true,
      stops: ['#ff0000', '#0000ff'],
      motion: 'static',
      speed: 1.0,
    });
    expect(grad.length).toBe(96);
    expect(grad[0][0]).toBeCloseTo(1, 3);
    expect(grad[95][2]).toBeCloseTo(1, 3);

    const testRed = renderHardwareTestFrame(96, 0.5);
    expect(testRed.pixels[0]).toEqual([1, 0, 0]);
    expect(testRed.label).toContain('Red');
  });

  it('supports BRG/RGBW/GRBW white extraction, TPM2 framing, ASUS Aura chunking & power limiter', () => {
    // 1. RGBW white extraction: pure white [1,1,1] -> R=0, G=0, B=0, W=255
    const grbw = encodeRawRgbBytes([[1, 1, 1], [1, 0.5, 0.25]], {
      brightness: 1.0,
      colorOrder: 'GRBW',
      applyGamma: false,
    });
    expect(Array.from(grbw.slice(0, 4))).toEqual([0, 0, 0, 255]);
    // [255, 127, 63] -> W=63, G=64, R=192, B=0
    expect(grbw[7]).toBe(63);
    expect(grbw[4]).toBe(64);
    expect(grbw[5]).toBe(192);
    expect(grbw[6]).toBe(0);

    // 2. BRG byte order (12V WS2811)
    const brg = encodeRawRgbBytes([[1, 0.5, 0.25]], {
      brightness: 1.0,
      colorOrder: 'BRG',
      applyGamma: false,
    });
    expect(Array.from(brg)).toEqual([63, 255, 127]);

    // 3. TPM2 serial frame: 0xC9 0xDA <lenHi> <lenLo> <payload> 0x36
    const tpm2 = encodeTpm2Frame([[1, 0, 0], [0, 0, 1]], {
      brightness: 1.0,
      colorOrder: 'RGB',
      applyGamma: false,
    });
    expect(tpm2[0]).toBe(0xc9);
    expect(tpm2[1]).toBe(0xda);
    expect(tpm2[2]).toBe(0x00);
    expect(tpm2[3]).toBe(6);
    expect(Array.from(tpm2.slice(4, 10))).toEqual([255, 0, 0, 0, 0, 255]);
    expect(tpm2[10]).toBe(0x36);

    // 4. ASUS Aura USB chunked 64-byte direct packets (45 LEDs -> 3 packets: 20 + 20 + 5 with 0x80 apply on last)
    const auraPx = new Array<RGB>(45).fill([1, 0, 0]);
    const pkts = encodeAsusAuraDirectPackets(auraPx, 1, { brightness: 1.0, applyGamma: false });
    expect(pkts.length).toBe(3);
    expect(pkts[0][0]).toBe(0x40);
    expect(pkts[0][1]).toBe(0x01); // channel 1, no apply yet
    expect(pkts[0][3]).toBe(20);
    expect(pkts[2][1]).toBe(0x81); // channel 1 | 0x80 apply
    expect(pkts[2][2]).toBe(40);   // offset 40
    expect(pkts[2][3]).toBe(5);    // remaining 5 LEDs

    // 5. Smart Current Limiter scales down brightness when exceeding mA cap
    const brightWhite = new Array<RGB>(100).fill([1, 1, 1]);
    const estMa = estimateFrameCurrentMa(brightWhite, 1.0);
    expect(estMa).toBeGreaterThan(5000);
    const scale = computePowerLimitScale(brightWhite, 1.0, 3000);
    expect(scale).toBeLessThan(0.6);
    expect(scale).toBeGreaterThan(0.4);
  });

  it('handles heterogeneous daisy-chain strip lengths, mirror/reverse/mute & mixed wire color orders', () => {
    // 1. Shorthand parser
    expect(parseChainShorthand('12, 16, 24, 60')).toEqual([12, 16, 24, 60]);
    expect(parseChainShorthand('4x24, 70')).toEqual([24, 24, 24, 24, 70]);
    expect(parseChainShorthand('12+24+30')).toEqual([12, 24, 30]);

    // 2. Heterogeneous daisy chain: [4 chain RGB] + [3 mirror-rev GRB] + [2 muted] + [2 chain BRG @ 50% brightness]
    const segs: ChainSegment[] = [
      { id: '1', name: 'Fan', ledCount: 4, flowMode: 'chain', reverse: false, brightness: 1.0, colorOrder: 'RGB', enabled: true, zoneColor: '#ff0000' },
      { id: '2', name: 'MirrorStrip', ledCount: 3, flowMode: 'mirror-rev', reverse: false, brightness: 1.0, colorOrder: 'GRB', enabled: true, zoneColor: '#00ff00' },
      { id: '3', name: 'Gap', ledCount: 2, flowMode: 'chain', reverse: false, brightness: 1.0, colorOrder: 'inherit', enabled: false, zoneColor: '#ffffff' },
      { id: '4', name: 'WS2811', ledCount: 2, flowMode: 'chain', reverse: true, brightness: 0.5, colorOrder: 'BRG', enabled: true, zoneColor: '#0000ff' },
    ];
    expect(getTotalChainLeds(segs)).toBe(11);

    // Source gradient from Red -> Blue
    const src: RGB[] = [
      [1, 0, 0],
      [0.8, 0, 0.2],
      [0.6, 0, 0.4],
      [0.4, 0, 0.6],
      [0.2, 0, 0.8],
      [0, 0, 1],
    ];
    const mapped = applyChainTopology(src, segs);
    expect(mapped.length).toBe(11);
    // Seg 1 (LEDs 0..3): starts near Red
    expect(mapped[0][0]).toBeCloseTo(1.0, 2);
    // Seg 2 (LEDs 4..6): mirror-rev so LED 4 gets end of source (Blue), LED 6 gets start (Red)
    expect(mapped[4][2]).toBeCloseTo(1.0, 2);
    expect(mapped[6][0]).toBeCloseTo(1.0, 2);
    // Seg 3 (LEDs 7..8): muted -> pure black
    expect(mapped[7]).toEqual([0, 0, 0]);
    expect(mapped[8]).toEqual([0, 0, 0]);
    // Seg 4 (LEDs 9..10): reversed + 50% brightness, ends at Blue -> LED 9 is Blue*0.5
    expect(mapped[9][2]).toBeCloseTo(0.5, 2);

    // 3. Mixed-chipset per-pixel wire color order encoding in ONE single frame!
    const orders = buildPerPixelColorOrders(segs, 'RGB');
    expect(orders?.length).toBe(11);
    const zoneFrame = renderChainZonesFrame(segs);
    const raw = encodeRawRgbBytes(zoneFrame, {
      brightness: 1.0,
      colorOrder: 'RGB',
      perPixelColorOrders: orders,
      applyGamma: false,
    });
    // Seg 1 (LED 0, #ff0000, RGB) -> [255, 0, 0]
    expect(Array.from(raw.slice(0, 3))).toEqual([255, 0, 0]);
    // Seg 2 (LED 4, #00ff00, GRB) -> G first: [255, 0, 0]
    expect(Array.from(raw.slice(4 * 3, 4 * 3 + 3))).toEqual([255, 0, 0]);
    // Seg 4 (LED 9, #0000ff @ 50%, BRG) -> B first: [127, 0, 0]
    expect(Array.from(raw.slice(9 * 3, 9 * 3 + 3))).toEqual([127, 0, 0]);
  });

  it('handles all ColorOrder permutations cleanly when bpp === 4', () => {
    // [R=255, G=127, B=63] -> W=63, Rrem=192, Grem=64, Brem=0
    const orders = ['RGBW', 'GRBW', 'RGB', 'GRB', 'BGR', 'BRG', 'RBG', 'GBR'] as const;
    const pixels = orders.map(() => [1, 0.5, 0.25] as RGB);
    const raw = encodeRawRgbBytes(pixels, {
      brightness: 1.0,
      colorOrder: 'RGBW',
      perPixelColorOrders: [...orders],
      applyGamma: false,
    });
    expect(Array.from(raw.slice(0, 4))).toEqual([192, 64, 0, 63]);   // RGBW
    expect(Array.from(raw.slice(4, 8))).toEqual([64, 192, 0, 63]);   // GRBW
    expect(Array.from(raw.slice(8, 12))).toEqual([192, 64, 0, 63]);  // RGB
    expect(Array.from(raw.slice(12, 16))).toEqual([64, 192, 0, 63]); // GRB
    expect(Array.from(raw.slice(16, 20))).toEqual([0, 64, 192, 63]); // BGR
    expect(Array.from(raw.slice(20, 24))).toEqual([0, 192, 64, 63]); // BRG
    expect(Array.from(raw.slice(24, 28))).toEqual([192, 0, 64, 63]); // RBG
    expect(Array.from(raw.slice(28, 32))).toEqual([64, 0, 192, 63]); // GBR
  });

  it('keeps renderGradientFrame paused when speed === 0 and falls back on non-finite speed', () => {
    for (const motion of ['flow', 'mirror', 'breathe', 'chase'] as const) {
      const t0 = renderGradientFrame(12, 0, {
        enabled: true,
        stops: ['#ff0000', '#00ff00', '#0000ff'],
        motion,
        speed: 0,
      });
      const tLater = renderGradientFrame(12, 17.5, {
        enabled: true,
        stops: ['#ff0000', '#00ff00', '#0000ff'],
        motion,
        speed: 0,
      });
      expect(tLater).toEqual(t0);
    }

    const nanSpeed = renderGradientFrame(12, 2.0, {
      enabled: true,
      stops: ['#ff0000', '#0000ff'],
      motion: 'flow',
      speed: Number.NaN,
    });
    const oneSpeed = renderGradientFrame(12, 2.0, {
      enabled: true,
      stops: ['#ff0000', '#0000ff'],
      motion: 'flow',
      speed: 1.0,
    });
    expect(nanSpeed).toEqual(oneSpeed);
  });
});
