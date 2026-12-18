import { describe, expect, it, vi } from 'vitest';
import { exportBundle, validateBundle } from '../bundleData';
import { createHeadlineShow } from '../headlineRigs';
import { directCommercialStage } from '../commercialDirection';
import { evaluateKineticSet } from '../kineticRig';
import { validateShow } from '../model';
import { nightfallShowcase, showcaseMoments } from '../nightfallShowcase';
import { resolveCueProjection } from '../projection';
import { demoMap, builtIn, initialDirection, stageMap } from '../score';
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

  it('remakes Nightfall · Showcase to demonstrate all commercial headline lighting capabilities', () => {
    const show = nightfallShowcase();
    expect(() => validateShow(show)).not.toThrow();

    // Per-cue Red Rocks Golden Hour -> Starry Night twilight arc
    expect(show.cues[0].twilight).toBeGreaterThan(0.7);
    expect(show.cues[6].twilight).toBeLessThan(0.1);
    expect(show.cues.every((c) => typeof c.twilight === 'number')).toBe(true);

    // Physically grounded real-world rigging: 4 CyberHoist pods (cue-driven vertical + tilt only),
    // 2 deck-standing torm towers with baseplates, 2 roof-hung IMAG header trusses + bumper bars, zero unrigged floating pieces
    expect(show.set?.some((p) => p.id === 'showcase-halo' || p.id === 'showcase-portal')).toBe(false);
    expect(show.set?.filter((p) => p.id.startsWith('showcase-pod-') && p.kinetic?.motion === 'static')).toHaveLength(4);
    expect(show.set?.filter((p) => p.kind === 'ladder')).toHaveLength(2);
    expect(show.set?.filter((p) => p.id.startsWith('showcase-ladder-base-'))).toHaveLength(2);
    expect(show.set?.filter((p) => p.id.startsWith('showcase-imag-header-'))).toHaveLength(2);
    expect(show.cues.every((c) => !!c.kinetic?.['showcase-pod-1'])).toBe(true);
    // Real dual-point chain hoists never slide horizontally mid-air without a trolley track
    expect(show.cues.every((c) => Object.values(c.kinetic ?? {}).every((p) => !p.slideX && !p.slideZ))).toBe(true);

    // Every LED surface is physically rigged (4 bolted pod LED bars, 2 header-truss IMAGs, 1 deck-mounted fascia)
    expect(show.wallSurfaces).toHaveLength(7);
    expect(show.wallSurfaces?.filter((w) => w.parentPieceId?.startsWith('showcase-pod-'))).toHaveLength(4);
    expect(show.wallSurfaces?.filter((w) => w.role === 'imag')).toHaveLength(2);
    expect(show.wallSurfaces?.some((w) => w.shape === 'curved' && w.role === 'fascia')).toBe(true);
    expect(wallSurfacesMarkup(show)).toContain('7 surfaces');

    // Upstage truss-mounted 8-projector laser array + 4 cohesive per-cue chapters & 16 bolted kinetic movers
    expect(show.projection?.projectors).toHaveLength(8);
    expect(show.projection?.clipIds?.length).toBeGreaterThanOrEqual(4);
    const pods = (show.set ?? []).filter((p) => p.id.startsWith('showcase-pod-'));
    const hungCount = pods.reduce((n, p) => n + (p.hung?.length ?? 0), 0);
    expect(hungCount).toBe(16);

    // 3D Collision & Real-World Rigging Audit across ALL 32 cues:
    // - Zero pod-to-pod overlaps, below roof bridge, well above deck, well clear of back wall
    // - Every bolted moving head stays physically clamped beneath its pod truss
    // - Ground torms & curved fascia rest on y = 0 deck; IMAG header trusses sit directly above IMAG screens
    for (const ladder of show.set!.filter((p) => p.kind === 'ladder')) {
      expect(ladder.y - ladder.height * 0.5).toBeCloseTo(0.14, 2);
    }
    const fascia = show.wallSurfaces!.find((w) => w.id === 'showcase-wall-fascia')!;
    expect(fascia.y - fascia.height * 0.5).toBeCloseTo(0, 2);
    for (const cue of show.cues) {
      const ev = evaluateKineticSet(show, cue.time + 0.5, cue, undefined, 1);
      const livePods = ev.set.filter((p) => p.id.startsWith('showcase-pod-'));
      const liveById = new Map(ev.fixtures.map((f) => [f.id, f]));
      for (let a = 0; a < livePods.length; a++) {
        const pa = livePods[a];
        expect(pa.y).toBeGreaterThan(8);
        expect(pa.y).toBeLessThan(show.venue.height - 1.2);
        expect(pa.z).toBeLessThan(show.venue.depth - 8);
        for (let b = a + 1; b < livePods.length; b++) {
          const pb = livePods[b];
          const sepX = Math.abs(pa.x - pb.x) - (pa.width + pb.width) * 0.5;
          const sepZ = Math.abs(pa.z - pb.z) - 1.5;
          expect(Math.max(sepX, sepZ)).toBeGreaterThan(1.5);
        }
        for (const fid of pa.hung ?? []) {
          const fx = liveById.get(fid)!;
          const fxX = fx.x * show.venue.width;
          const fxY = (1 - fx.y) * show.venue.height;
          const fxZ = fx.depth * show.venue.depth;
          expect(Math.hypot(fxX - pa.x, fxY - pa.y, fxZ - pa.z)).toBeLessThan(pa.width * 0.6);
        }
      }
    }

    // Restraint & reveal: Act I Golden Hour & Act IV Piano hold secondary walls & lasers off; Acts II/III/V/VI reveal 4 laser chapters
    expect(show.cues[0].wallMix?.accent).toBe(0);
    expect(show.cues[0].wallMix?.imag).toBe(0);
    expect(show.cues[0].projection?.enabled).toBe(false);
    expect(show.cues[6].projection?.formation).toBe('line');
    expect(show.cues[11].projection?.formation).toBe('canopy');
    expect(show.cues[16].wallMix?.accent).toBe(0);
    expect(show.cues[16].projection?.enabled).toBe(false);
    expect(show.cues[22].projection?.formation).toBe('towers');
    expect(show.cues[27].projection?.formation).toBe('arc');
    expect(resolveCueProjection(show.projection, show.cues[16].projection)).toBeUndefined();

    expect(show.cues.some((c) => c.layers.some((l) => !!l.strobe && l.strobe.mode !== 'open'))).toBe(true);
    expect(show.cues.some((c) => c.layers.some((l) => (l.panSpin ?? 0) !== 0))).toBe(true);
    expect(showcaseMoments(show)).toHaveLength(6);
  });

  it('equips the AI Show Director to choreograph sky twilight, kinetic hoists, wall restraint, and multi-formation lasers', () => {
    const template = createHeadlineShow('festival_halo_holo');
    const map = demoMap(120, 128);
    const cues = stageMap(map, builtIn('prism'), {
      ...initialDirection,
      style: 'prism',
      rule: 'auto',
      motion: 0.85,
      contrast: 0.8,
      accents: 'concert',
    }, ['center', 'wings', 'truss', 'ambient', 'rim'], template.fixtures);
    directCommercialStage(cues, map.moments, template, { contrast: 0.8, motion: 0.85 });

    // Intro/breakdown hold walls dark & lasers off; drops reveal walls, rotate laser formations, and choreograph Halo kinetic poses
    const intro = cues[0];
    const drop = cues[map.moments.findIndex((m) => m.scene === 'drop')];
    const breakdown = cues[map.moments.findIndex((m) => m.scene === 'breakdown')];
    const finale = cues[map.moments.findIndex((m) => m.scene === 'finale')];
    expect(intro.wallMix?.accent).toBe(0);
    expect(intro.projection?.enabled).toBe(false);
    expect(drop.wallMix?.accent).toBeGreaterThan(0.8);
    expect(drop.projection?.enabled).toBe(true);
    expect(drop.projection?.formation).toBe('foh');
    expect(breakdown.wallMix?.accent).toBe(0);
    expect(breakdown.projection?.enabled).toBe(false);
    expect(finale.projection?.formation).toBe('ring');
    expect(finale.kinetic && Object.keys(finale.kinetic).length).toBeGreaterThan(0);
    expect(drop.notes).toContain('AI Stage Direction');
  });
});
