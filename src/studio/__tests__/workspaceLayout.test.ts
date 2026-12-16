import { describe, expect, it } from 'vitest';
import { fitLayout, maxLayouts, presets, readWorkspace, resizePanel } from '../workspaceLayout';

describe('operator view preferences', () => {
  it('uses the original responsive geometry and never moves the desk below desktop size', () => {
    expect(fitLayout({}, 'design', 1440, 900)).toMatchObject({ left: 253, right: 302, time: 158, swap: false });
    expect(fitLayout({}, 'design', 1024, 768)).toMatchObject({ left: 195, right: 239, time: 131 });
    for (const [w, h] of [
      [860, 900],
      [1280, 610],
      [390, 844],
    ]) {
      expect(fitLayout(presets.detail, 'design', w, h)).toMatchObject({
        desktop: false,
        docks: false,
        swap: false,
      });
    }
  });
  it('keeps Show Director review available while still allowing focus and swapped sides', () => {
    const focus = { ...presets.stage, swap: true };
    expect(fitLayout(focus, 'design', 1440, 900)).toMatchObject({ left: 0, right: 0, swap: true });
    expect(fitLayout(focus, 'conduct', 1440, 900)).toMatchObject({ left: 253, right: 0, swap: true });
    for (const mode of ['patch', 'cues'] as const)
      expect(fitLayout(focus, mode, 1440, 900)).toMatchObject({ docks: false, swap: false, time: 112 });
  });
  it('retains wide preferences on a small laptop and limits each drag without moving its neighbor', () => {
    const preferred = Object.freeze({ left: 410, right: 500, time: 536, swap: true });
    for (const mode of ['design', 'conduct'] as const)
      for (const width of [861, 920, 1024, 1061, 1120, 1251, 1420, 1920])
        for (const height of [611, 700, 800, 881, 920, 1440]) {
          const fit = fitLayout(preferred, mode, width, height);
          expect(width - fit.left - fit.right).toBeGreaterThanOrEqual(
            Math.min(480, width - fit.min.left - fit.min.right),
          );
          expect(height - fit.time - (height > 880 ? 148 : 133)).toBeGreaterThanOrEqual(300);
          for (const edge of ['left', 'right', 'time'] as const) {
            const other = edge === 'left' ? 'right' : 'left';
            expect(fit[edge]).toBeGreaterThanOrEqual(fit.min[edge]);
            const resized = resizePanel(preferred, fit, edge, 9999);
            expect(resized[edge]).toBe(fit.max[edge]);
            expect(fitLayout(resized, mode, width, height)[other]).toBe(fit[other]);
          }
        }
    expect(fitLayout(preferred, 'design', 1920, 1440)).toMatchObject(preferred);
  });
  it('isolates invalid storage and never restores operational fields', () => {
    for (const input of [null, '{bad', 'null', '[]'])
      expect(readWorkspace(input)).toEqual({ current: {}, saved: [] });
    const settings = readWorkspace(
      JSON.stringify({
        current: { left: 500.2, right: -20, hideRight: 'yes', time: 'tall', swap: true, armed: true, cues: [] },
        saved: [
          null,
          { name: ' ', layout: {} },
          { name: '  Tour A ', layout: { left: 260, output: true } },
          { name: 'TOUR A', layout: {} },
          ...Array.from({ length: 40 }, (_, i) => ({ name: String(i), layout: {} })),
        ],
      }),
    );
    expect(settings.current).toEqual({ left: 500, swap: true });
    expect(settings.saved).toHaveLength(maxLayouts);
    expect(settings.saved[0]).toEqual({ name: 'Tour A', layout: { left: 260 } });
    expect(settings.saved[1].name).toBe('0');
  });
});
