import { describe, expect, it } from 'vitest';
import { applyAlertOverlay, applyPostProcessing, rgbToHsv } from '../postProcess';
import { DEFAULT_SCHEDULE_RULES, findTriggeredRule, formatTimeHHMM, renderSunriseFrame } from '../../app/scheduler';
import { renderPainterFrame, renderPomodoroFrame, renderTelemetryFrame } from '../../engine/focusMode';
import { generateQrSvg } from '../../components/qrCode';
import { RGB } from '../../types';

describe('v3.0 Global Color Grading & Alert Overlay', () => {
  it('rotates hue +120 degrees from pure red to pure green', () => {
    const out = applyPostProcessing([[1, 0, 0]], null, { hueShift: 120, saturation: 1, temporalSmoothing: 0 }, 0);
    expect(out[0][0]).toBeLessThan(0.05);
    expect(out[0][1]).toBeGreaterThan(0.95);
    expect(out[0][2]).toBeLessThan(0.05);
  });

  it('desaturates color to neutral grayscale when saturation is 0', () => {
    const out = applyPostProcessing([[0.9, 0.2, 0.1]], null, { hueShift: 0, saturation: 0, temporalSmoothing: 0 }, 0);
    expect(Math.abs(out[0][0] - out[0][1])).toBeLessThan(0.01);
    expect(Math.abs(out[0][1] - out[0][2])).toBeLessThan(0.01);
  });

  it('blends previous frame smoothly when temporalSmoothing > 0', () => {
    const prev: RGB[] = [[0, 0, 0]];
    const curr: RGB[] = [[1, 1, 1]];
    const out = applyPostProcessing(curr, prev, { hueShift: 0, saturation: 1, temporalSmoothing: 0.5 }, 0);
    expect(out[0][0]).toBeCloseTo(0.5, 2);
  });

  it('modulates brightness on live beat pulse', () => {
    const lowBeat = applyPostProcessing([[0.5, 0.5, 0.5]], null, { hueShift: 0, saturation: 1, temporalSmoothing: 0 }, 0.1);
    const highBeat = applyPostProcessing([[0.5, 0.5, 0.5]], null, { hueShift: 0, saturation: 1, temporalSmoothing: 0 }, 0.9);
    expect(highBeat[0][0]).toBeGreaterThan(lowBeat[0][0] + 0.2);
  });

  it('overlays webhook alert pulse and expires cleanly', () => {
    const base: RGB[] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const alert = { color: '#ff0000', durationMs: 2000, style: 'pulse' as const, startedAtMs: 0 };
    const mid = applyAlertOverlay(base, alert, 1000);
    expect(mid[0][0]).toBeGreaterThan(0.5);
    const done = applyAlertOverlay(base, alert, 2100);
    expect(done[0][0]).toBe(0);
  });

  it('converts RGB to HSV accurately', () => {
    const [h, s, v] = rgbToHsv(0, 0, 1);
    expect(h).toBeCloseTo(2 / 3, 2);
    expect(s).toBeCloseTo(1, 2);
    expect(v).toBeCloseTo(1, 2);
  });
});

describe('v3.0 Daily Scheduler & Circadian Sunrise Ramp', () => {
  it('formats HH:MM and triggers matching enabled rule once per minute', () => {
    const dt = new Date(2026, 5, 10, 7, 0, 5);
    expect(formatTimeHHMM(dt)).toBe('07:00');
    const hit = findTriggeredRule(DEFAULT_SCHEDULE_RULES, dt, null);
    expect(hit).not.toBeNull();
    expect(hit?.rule.action).toBe('sunrise');

    const dup = findTriggeredRule(DEFAULT_SCHEDULE_RULES, dt, hit!.key);
    expect(dup).toBeNull();
  });

  it('progresses sunrise ramp from dim dawn to bright warm daylight', () => {
    const start = renderSunriseFrame(24, 0.05, 0);
    const end = renderSunriseFrame(24, 1.0, 10);
    const avgLum = (px: RGB[]) => px.reduce((s, c) => s + c[0] + c[1] + c[2], 0) / px.length;
    expect(avgLum(end)).toBeGreaterThan(avgLum(start) * 4);
  });
});

describe('v3.0 Pixel Painter, Telemetry & Pomodoro Engines', () => {
  it('renders static, scrolled, and mirrored pixel painter canvases', () => {
    const canvas = ['#ff0000', '#00ff00', '#0000ff', '#000000'];
    const stat = renderPainterFrame(canvas, 4, 'static', 1, 0);
    expect(stat[0][0]).toBeCloseTo(1, 2);
    expect(stat[1][1]).toBeCloseTo(1, 2);

    const mir = renderPainterFrame(canvas, 4, 'mirror', 1, 0);
    expect(mir[0]).toEqual(mir[3]);
    expect(mir[1]).toEqual(mir[2]);

    const scrolled = renderPainterFrame(canvas, 4, 'scroll', 1, 0.5);
    expect(scrolled).toHaveLength(4);
  });

  it('splits 5x24 telemetry strips between CPU and GPU thermal ramp', () => {
    const cool = renderTelemetryFrame(
      120,
      { cpuLoad: 20, gpuLoad: 15, gpuTemp: 38, ramLoad: 30, gpuName: 'RTX 5090', live: true },
      0,
      5,
      2
    );
    const hot = renderTelemetryFrame(
      120,
      { cpuLoad: 95, gpuLoad: 98, gpuTemp: 84, ramLoad: 70, gpuName: 'RTX 5090', live: true },
      0,
      5,
      2
    );
    expect(cool).toHaveLength(120);
    expect(hot).toHaveLength(120);
    // Hot GPU strip (#48..119) should be strongly red-shifted vs cool cyan/green
    expect(hot[60][0]).toBeGreaterThan(cool[60][0] + 0.3);
  });

  it('renders Pomodoro progress bar matching elapsed fraction', () => {
    const pixels = renderPomodoroFrame(
      100,
      'work',
      0.5,
      { workMinutes: 25, breakMinutes: 5, workColor: '#00e5ff', breakColor: '#10b981' },
      1.0
    );
    expect(pixels).toHaveLength(100);
    // Remaining half (LED #0) is clearly lit cyan; completed half (LED #99) is dim resting backdrop
    expect(pixels[0][2]).toBeGreaterThan(0.45);
    expect(pixels[99][2]).toBeLessThan(0.12);
  });
});

describe('v3.0 Offline QR SVG Generator', () => {
  it('generates valid scannable inline SVG for LAN URLs', () => {
    const svg = generateQrSvg('http://192.168.1.42:8080', 120);
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('viewBox="0 0 ');
    expect(svg).toContain('<rect x=');
    expect(svg.endsWith('</svg>')).toBe(true);
  });
});
