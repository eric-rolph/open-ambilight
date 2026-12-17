import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { fxSourcePosition, laserPatterns, validateEffects, type EffectClip } from '../fx';
import { createHeadlineShow, headlineTemplates, type HeadlineRigId } from '../headlineRigs';
import {
  auditKineticSpeeds,
  evaluateKineticSet,
  hasKineticRig,
  kineticToPsnTrackers,
  validateKineticConfig,
} from '../kineticRig';
import { validateShow, type Venue } from '../model';
import { buildPatch, encodeDmx } from '../patch';
import { createShow } from '../presets';
import { makeFormation, makeMotif, validateProjection } from '../projection';
import { createPiece, triangles, validateSet } from '../scenic';
import { defaultSpread, distribute, type GridPoint } from '../selectionGrid';
import { tessellateWallSurface, validateWallSurfaces, wallShapes, type WallSurface } from '../wallSurfaces';

const venue: Venue = { width: 34, height: 14, depth: 20, backdrop: 'rock', sky: 'golden', twilight: 0.7 };

describe('curved/ring/ladder/portal rigging primitives', () => {
  it('tessellates and validates arcTruss, ringTruss, ladder, and polyFrame pieces', () => {
    const kinds = ['arcTruss', 'ringTruss', 'ladder', 'polyFrame'] as const;
    const pieces = kinds.map((kind, i) => ({
      ...createPiece(kind, venue),
      id: `rig-${i}`,
    }));
    expect(() => validateSet(pieces, venue)).not.toThrow();
    for (const p of pieces) {
      let triCount = 0;
      triangles(p, [p.x, p.y, p.z], () => {
        triCount++;
      });
      expect(triCount, `${p.kind} produced no triangles`).toBeGreaterThan(20);
    }
  });
});

describe('cueable kinetic hoist automation & PSN export', () => {
  it('evaluates kinetic poses, moves hung fixtures in lockstep, audits hoist speed, and exports PSN trackers', () => {
    const show = createHeadlineShow('arena_kinetic');
    expect(hasKineticRig(show)).toBe(true);

    // Cue 0 (flat) vs Cue 3 (Drop · Split Cathedral with -3.4m liftY on center pods)
    const flat = evaluateKineticSet(show, 0, show.cues[0], undefined, 1);
    const drop = evaluateKineticSet(show, 45, show.cues[3], show.cues[2], 1);

    const flatPod3 = flat.set.find((p) => p.id === 'arena_kinetic-pod-3')!;
    const dropPod3 = drop.set.find((p) => p.id === 'arena_kinetic-pod-3')!;
    expect(dropPod3.y).toBeLessThan(flatPod3.y - 1.5);

    // Verify a fixture hung on pod-3 moved downward (higher normalized Y) with the pod
    const hungId = dropPod3.hung![0];
    const fFlat = flat.fixtures.find((f) => f.id === hungId)!;
    const fDrop = drop.fixtures.find((f) => f.id === hungId)!;
    expect(fDrop.y).toBeGreaterThan(fFlat.y + 0.08);

    // PSN tracker export produces one tracker per motorized piece
    const trackers = kineticToPsnTrackers(drop, show.venue);
    expect(trackers).toHaveLength(6);
    expect(trackers[0].name).toContain('Motorized Pod');

    // Hoist speed audit detects impossible 0.1s 8m drop (> 1.5 m/s CyberHoist limit)
    const unsafe = structuredClone(show);
    unsafe.cues[1].fade = 0.1;
    unsafe.cues[1].kinetic!['arena_kinetic-pod-1'] = { liftY: -8 };
    const warnings = auditKineticSpeeds(unsafe);
    expect(warnings.some((w) => w.pieceId === 'arena_kinetic-pod-1')).toBe(true);

    // Rehearsal-only safety check
    expect(() => validateKineticConfig({ motion: 'wave', simulatedOnly: true })).not.toThrow();
  });
});

describe('multi-surface & transparent blow-through LED walls', () => {
  it('validates and tessellates all 8 wall shapes with kinetic delta propagation', () => {
    const shapes = Object.keys(wallShapes) as Array<keyof typeof wallShapes>;
    const surfaces: WallSurface[] = shapes.map((shape, i) => ({
      id: `surf-${i}`,
      name: `Surface ${shape}`,
      shape,
      role: i === 0 ? 'program' : 'accent',
      x: 17,
      y: 6,
      z: 14,
      width: 6,
      height: 4,
      depth: 2,
      curveDegrees: shape === 'curved' ? 75 : undefined,
      transparency: shape === 'flat' ? 0.5 : shape === 'portal' ? 0.8 : 0,
      pattern: 'grid',
    }));
    expect(() => validateWallSurfaces(surfaces, venue)).not.toThrow();

    for (const s of surfaces) {
      const base = tessellateWallSurface(s, venue);
      expect(base.vertices.length).toBeGreaterThanOrEqual(32);
      expect(base.indices.length).toBeGreaterThanOrEqual(6);
      // Verify kinetic lift shifts Y in WebGL downward-Y coordinates
      const lifted = tessellateWallSurface(s, venue, { liftY: 2.5, slideX: 1, slideZ: 0, pitch: 0, roll: 0, yaw: 0 });
      expect(lifted.vertices[0]).toBeCloseTo(base.vertices[0] + 1, 4);
      expect(lifted.vertices[1]).toBeCloseTo(base.vertices[1] - 2.5, 4);
    }
  });
});

describe('3D laser formations, BeamBrush/chopper, multi-mount FX & MAtricks', () => {
  it('supports ring, FOH rear-throw, tower, floor, and canopy laser formations + motifs', () => {
    const formations = ['ring', 'foh', 'towers', 'floor', 'canopy'] as const;
    const motifs = ['hexagon', 'tunnelRing', 'curtain', 'grid'] as const;
    for (const form of formations) {
      const projectors = makeFormation(form, 8);
      expect(projectors).toHaveLength(8);
      if (form === 'foh') expect(projectors[0].z).toBeLessThan(0);
      const motif = makeMotif(motifs[formations.indexOf(form) % motifs.length]);
      expect(() =>
        validateProjection({
          projectors,
          zones: [],
          clipIds: [],
          art: motif.art,
          closed: motif.closed,
          path: [{ x: 0.5, y: 0.4 }],
          depth: 0.1,
          radius: 0.25,
          beats: 16,
        }),
      ).not.toThrow();
    }
  });

  it('validates new laser patterns, BeamBrush divergence, chopper Hz, and 3D FX mounts', () => {
    expect(laserPatterns).toContain('curtain');
    expect(laserPatterns).toContain('matrix');
    expect(laserPatterns).toContain('vortex');
    expect(laserPatterns).toContain('prismFan');

    const clips: EffectClip[] = [
      {
        id: 'fx-laser-1',
        name: 'BeamBrush curtain',
        kind: 'laser',
        start: 0,
        duration: 20,
        fadeIn: 0.2,
        fadeOut: 0.4,
        intensity: 0.95,
        volume: 0.8,
        spread: 0.85,
        speed: 1.2,
        color: '#00ffd5',
        x: 0.5,
        y: 0.25,
        depth: 0.75,
        count: 8,
        enabled: true,
        pattern: 'curtain',
        divergence: 0.45,
        chopRate: 12,
        seed: 7,
      },
      {
        id: 'fx-jet-1',
        name: 'Left tower diagonal CO2',
        kind: 'jet',
        start: 5,
        duration: 5,
        fadeIn: 0.1,
        fadeOut: 0.3,
        intensity: 0.9,
        volume: 0.8,
        spread: 0.8,
        speed: 1,
        color: '#eef8ff',
        x: 0.1,
        y: 0.5,
        depth: 0.35,
        count: 4,
        enabled: true,
        pattern: 'cone',
        mount: 'towerLeft',
        pitch: 30,
        yaw: 45,
        seed: 13,
      },
    ];
    expect(() => validateEffects(clips, 60)).not.toThrow();

    const p0 = fxSourcePosition(clips[1], 0, 4);
    const p3 = fxSourcePosition(clips[1], 3, 4);
    expect(p0.x).toBeLessThanOrEqual(0.14);
    expect(p3.y).toBeGreaterThan(p0.y);
  });

  it('distributes MAtricks radial axis and mirror / bounce / deterministic shuffle styles', () => {
    const pts: GridPoint[] = Array.from({ length: 8 }, (_, i) => ({
      id: `f-${i}`,
      x: (i + 0.5) / 8,
      y: 0.2,
      z: 0.5,
    }));

    const radial = distribute(pts, { ...defaultSpread, axis: 'radial', phase: [0, 180] });
    // Inner pair (indices 3, 4) closest to centroid have rank 0; outer pair (0, 7) have rank 1
    expect(radial[3].rank).toBe(0);
    expect(radial[4].rank).toBe(0);
    expect(radial[0].rank).toBe(1);
    expect(radial[7].rank).toBe(1);

    const mirror = distribute(pts, { ...defaultSpread, axis: 'x', style: 'mirror', phase: [0, 360] });
    expect(mirror[0].phase).toBeCloseTo(mirror[7].phase, 5);
    expect(mirror[3].phase).toBeCloseTo(mirror[4].phase, 5);

    const shufA = distribute(pts, { ...defaultSpread, axis: 'x', style: 'shuffle', seed: 1337, phase: [0, 360] });
    const shufB = distribute(pts, { ...defaultSpread, axis: 'x', style: 'shuffle', seed: 1337, phase: [0, 360] });
    expect(shufA.map((p) => p.phase)).toEqual(shufB.map((p) => p.phase));
  });
});

describe('5 turnkey commercial headline production rigs', () => {
  const rigIds = Object.keys(headlineTemplates) as HeadlineRigId[];

  it.each(rigIds)('builds, validates, DMX-patches, and renders %s across its show arc', (id) => {
    const show = createShow(id);
    expect(() => validateShow(show)).not.toThrow();
    expect(show.fixtures.length).toBeGreaterThanOrEqual(40);
    expect(show.cues).toHaveLength(7);

    // Verify DMX patch and wire encoding succeed with zero conflicts
    const patch = buildPatch(show.fixtures);
    expect(patch.valid, `${id} patch errors: ${patch.errors.join('; ')}`).toBe(true);

    // Render Intro (0s) and Drop (45s) cues through ShowEngine and encode DMX
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    for (const [cueIdx, time] of [[0, 0], [3, 45], [6, 105]] as const) {
      const frame = engine.render({
        show,
        cue: show.cues[cueIdx],
        previous: cueIdx > 0 ? show.cues[cueIdx - 1] : undefined,
        mix: 1,
        time,
        fxTime: time,
        audio: EMPTY_AUDIO_ANALYSIS,
        blackout: false,
      });
      expect(frame.rgb.size).toBe(show.fixtures.length);
      const wire = encodeDmx(patch, frame.rgb, false, frame.aim);
      expect(wire.byteLength).toBeGreaterThan(512);
    }
  });

  it('gives Red Rocks Sandstone Jam golden twilight with zero LED walls, and V8T/HOLO authentic transparency', () => {
    const jam = createHeadlineShow('rr_sandstone_jam');
    expect(jam.venue.sky).toBe('golden');
    expect(jam.venue.twilight).toBeGreaterThan(0.5);
    expect(jam.wallSurfaces).toEqual([]);

    const v8t = createHeadlineShow('rr_transparent');
    expect(v8t.wallSurfaces?.some((w) => w.transparency === 0.5)).toBe(true);

    const holo = createHeadlineShow('festival_halo_holo');
    expect(holo.wallSurfaces?.some((w) => w.transparency === 0.8)).toBe(true);
    expect(holo.set?.some((p) => p.kind === 'ringTruss' && p.kinetic?.motion === 'orbit')).toBe(true);
  });
});
