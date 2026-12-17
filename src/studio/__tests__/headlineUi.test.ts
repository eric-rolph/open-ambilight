import { describe, expect, it, vi } from 'vitest';
import { exportBundle, validateBundle } from '../bundleData';
import { createHeadlineShow } from '../headlineRigs';
import { validateShow } from '../model';
import { makeLayer } from '../presets';
import { createPiece } from '../scenic';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';

// Minimal DOM stub for pure-Node unit tests of HTML template helpers that import ui.ts
vi.hoisted(() => {
  const fakeEl = () => ({
    outerHTML: '<svg></svg>',
    innerHTML: '',
    setAttribute() {},
    appendChild() {},
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  (globalThis as Record<string, unknown>).document ??= {
    getElementById: () => fakeEl(),
    createElement: () => fakeEl(),
    createElementNS: () => fakeEl(),
  };
});

import { layerPanel } from '../panels';
import { applyKineticField, kineticHoistMarkup, wallSurfacesMarkup } from '../wallSurfacePanel';

describe('per-cue outdoor sky twilight progression & exchange', () => {
  it('progresses Red Rocks Sandstone Jam smoothly from golden hour to starry night and round-trips bundles & setlists', () => {
    const show = createHeadlineShow('rr_sandstone_jam');
    const twilights = show.cues.map((c) => c.twilight);
    expect(twilights[0]).toBeGreaterThan(0.8);
    expect(twilights.at(-1)).toBeLessThan(0.1);
    for (let i = 1; i < twilights.length; i++) {
      expect(twilights[i]!).toBeLessThanOrEqual(twilights[i - 1]!);
    }

    // Reject invalid per-cue twilight outside [0, 1]
    const bad = structuredClone(show);
    bad.cues[0].twilight = 1.4;
    expect(() => validateShow(bad)).toThrow();

    // Round-trip through production bundle & portable setlist
    const bundle = JSON.parse(exportBundle(show, 'show'));
    expect(() => validateBundle(bundle)).not.toThrow();
    expect(bundle.cues[0].twilight).toBe(show.cues[0].twilight);

    const list = { ...emptySet(), items: [createSetItem(show)] };
    const restored = parseSet(serializeSet(list));
    expect(restored.items[0].show.cues[0].twilight).toBe(show.cues[0].twilight);
  });
});

describe('commercial Layer Inspector controls (strobe, spin, 0.5° laser beam)', () => {
  it('renders 0.5°/0.6° zoom presets, strobe shutter controls, and 360° spin sliders', () => {
    const show = createHeadlineShow('rr_transparent');
    const baseLayer = makeLayer({ name: 'Test Cobra', zoom: 0.6, panSpin: 0.4 });
    const htmlOff = layerPanel(baseLayer, 0, show.cues[0], [], show.fixtures);
    expect(htmlOff).toContain('0.5° · Laser');
    expect(htmlOff).toContain('0.6° · Cobra');
    expect(htmlOff).toContain('data-key="strobe.mode"');
    expect(htmlOff).toContain('data-key="layer.panSpin"');
    expect(htmlOff).toContain('data-key="layer.tiltSpin"');
    expect(htmlOff).not.toContain('data-key="strobe.rate"');

    const strobeLayer = makeLayer({
      name: 'Test JDC1',
      strobe: { mode: 'thunder', rate: 16, duty: 0.25, tube: 0.95 },
    });
    const htmlOn = layerPanel(strobeLayer, 0, show.cues[3], [], show.fixtures);
    expect(htmlOn).toContain('data-key="strobe.rate"');
    expect(htmlOn).toContain('data-key="strobe.duty"');
    expect(htmlOn).toContain('data-key="strobe.tube"');
  });
});

describe('Set Designer Kinetic Hoist & 3D LED Wall Studio helpers', () => {
  it('toggles kinetic hoist automation on trusses, updates parameters, surfaces speed warnings, and clears cleanly', () => {
    const show = createHeadlineShow('arena_kinetic');
    const truss = createPiece('truss', show.venue);

    const animated = applyKineticField(truss, 'motion', 'wave');
    expect(animated.kinetic?.motion).toBe('wave');
    expect(animated.kinetic?.simulatedOnly).toBe(true);

    const tuned = applyKineticField(applyKineticField(animated, 'liftRange', '3.5'), 'speed', '1.2');
    expect(tuned.kinetic?.liftRange).toBe(3.5);
    expect(tuned.kinetic?.speed).toBe(1.2);

    const fast = structuredClone(show);
    fast.cues[1].fade = 0.1;
    fast.cues[1].kinetic!['arena_kinetic-pod-1'] = { liftY: -9 };
    const pod1 = fast.set!.find((p) => p.id === 'arena_kinetic-pod-1')!;
    const html = kineticHoistMarkup(pod1, fast);
    expect(html).toContain('PSN JSON');
    expect(html).toContain('exceed');

    const stopped = applyKineticField(tuned, 'motion', 'off');
    expect(stopped.kinetic).toBeUndefined();
  });

  it('renders 3D LED walls & transparent mesh summary markup', () => {
    const v8t = createHeadlineShow('rr_transparent');
    expect(wallSurfacesMarkup(v8t)).toContain('4 surfaces');
    const jam = createHeadlineShow('rr_sandstone_jam');
    expect(wallSurfacesMarkup(jam)).toContain('None');
  });
});
