import { describe, expect, it } from 'vitest';
import { fixture } from '../presets';
import { beamEnvelope, traceBeam } from '../optics';
import { lampRGB } from '../gpu/emitters';

const room = { width: 18, height: 10, depth: 12 };
const f = fixture('moving_head', 'truss', 0.5, 0.2, 0.5);
const aim = { pan: 0, tilt: 0, zoom: 12, gobo: 'bars' as const };

describe('Iris and frost preview', () => {
  it('keeps the original lens and focus when neither attribute has been programmed', () => {
    const original = traceBeam(f, room, aim);
    expect(original).toEqual(traceBeam(f, room, { ...aim, iris: 1, frost: 0 }));
    expect(original.radius).toBe(0.055 + 8 * Math.tan((12 * Math.PI) / 360));
    expect(original.gain).toBe(1);
    expect(original.defocus).toBe(0);
  });

  it('narrows the footprint without changing focus, gobo, pan, tilt or zoom', () => {
    const source = Object.freeze({ ...aim, iris: 0.5, focusDistance: 0.88 });
    const narrow = traceBeam(f, room, source);
    const wide = traceBeam(f, room, { ...source, iris: 1 });
    expect(narrow.radius).toBeCloseTo(wide.radius / 2);
    expect(narrow.end).toEqual(wide.end);
    expect(narrow.zoom).toBe(wide.zoom);
    expect(narrow.defocus).toBe(wide.defocus);
    expect(narrow.gain).toBeLessThan(wide.gain);
  });

  it('expands and softens narrow cones with increasing diffusion, independently of defocus', () => {
    const steps = [0, 0.3, 0.6, 1];
    const traces = steps.map((frost) => traceBeam(f, room, { ...aim, frost, iris: 0.6 }));
    for (const [index, t] of traces.entries()) {
      expect(t.defocus).toBe(0);
      expect(t.frost).toBe(steps[index]);
      expect(t.zoom).toBe(12);
      if (index) {
        expect(t.radius).toBeGreaterThan(traces[index - 1].radius);
        expect(t.gain).toBeLessThan(traces[index - 1].gain);
      }
    }
    expect(beamEnvelope({ ...aim, frost: 1 }, 3).gain).toBeLessThan(
      beamEnvelope({ ...aim, frost: 1 }, 50).gain,
    );
  });

  it('fully closes the projected image and visible lens without changing source RGB', () => {
    const shut = traceBeam(f, room, { ...aim, frost: 1, iris: 0 });
    expect(shut).toMatchObject({ radius: 0, gain: 0 });
    const rgb = Uint8Array.of(255, 0, 255);
    const upload = new Float32Array(3);
    expect(lampRGB(rgb, upload, 0, 0.5)).toBe(true);
    expect([...upload]).toEqual([0.5, 0, 0.5]);
    expect(lampRGB(rgb, upload, 0, shut.iris)).toBe(false);
    expect([...upload]).toEqual([0, 0, 0]);
    expect([...rgb]).toEqual([255, 0, 255]);
  });
});
