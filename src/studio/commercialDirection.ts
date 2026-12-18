/**
 * AI Commercial Stage Direction Engine.
 *
 * Elevates AI-directed shows across every modern headline production system:
 * - Emotional outdoor sky twilight curves (Golden Hour -> Sunset -> Dusk -> Starry Night)
 * - Kinetic hoist & motorized truss choreography (intro poise -> V-chevron build -> cathedral/wave drops -> piano sanctuary)
 * - Restraint & reveal multi-surface LED wall mixing (powered-down dark cabinets in quiet acts, full reveal on drops)
 * - Per-cue 3D laser formation & motif progression (FOH crowd canopy -> overhead tunnelRing -> flanking towers -> 360° ring)
 * - Commercial strobe/hybrid-tube accents, 360° continuous spin, and razor 0.6° needle beams (strictly matched to installed rig)
 */
import type { KineticPose } from './kineticRig';
import type { Cue, Show } from './model';
import type { CueProjection, Formation, Motif } from './projection';
import type { Direction } from './score';
import type { Moment, Scene } from './songScan';
import type { WallSurfaceMix } from './wallSurfaces';
import { equipment } from './equipment';

const DROP_LASER_CYCLE: ReadonlyArray<{ formation: Formation; motif: Motif; count: number; depth: number; radius: number }> = [
  { formation: 'foh', motif: 'wave', count: 8, depth: 0.45, radius: 0.30 },
  { formation: 'canopy', motif: 'tunnelRing', count: 10, depth: 0.16, radius: 0.24 },
  { formation: 'towers', motif: 'curtain', count: 8, depth: 0.24, radius: 0.28 },
  { formation: 'ring', motif: 'star', count: 12, depth: 0.12, radius: 0.26 },
];

function sceneSkyTwilight(scene: Scene, progress: number): number {
  if (scene === 'intro') return +(Math.max(0.55, 0.86 - progress * 0.6)).toFixed(2);
  if (scene === 'outro') return 0.16;
  if (scene === 'build' && progress < 0.35) return +(Math.max(0.12, 0.54 - progress * 1.1)).toFixed(2);
  if (scene === 'groove' && progress < 0.25) return 0.42;
  if (scene === 'suspense' && progress < 0.38) return 0.08;
  return 0;
}

function sceneWallMix(scene: Scene, energy: number): WallSurfaceMix {
  switch (scene) {
    case 'intro':
      return { program: 0, accent: 0, imag: 0, fascia: 0.28, ambient: 0.12 };
    case 'suspense':
      return { program: 0, accent: 0, imag: 0, fascia: 0, ambient: 0 };
    case 'breakdown':
      return { program: 0, accent: 0, imag: 0, fascia: 0.16, ambient: 0.08 };
    case 'outro':
      return { program: 0.12, accent: 0.10, imag: 0, fascia: 0.22, ambient: 0.15 };
    case 'build': {
      const ramp = Math.min(0.62, Math.max(0.24, energy * 0.72));
      return {
        program: +(ramp * 0.45).toFixed(2),
        accent: +ramp.toFixed(2),
        imag: +(ramp * 0.55).toFixed(2),
        fascia: 0.72,
        ambient: 0.45,
      };
    }
    case 'groove':
      return { program: 0.65, accent: 0.74, imag: 0.62, fascia: 0.85, ambient: 0.65 };
    case 'drop':
      return { program: 0.92, accent: 0.96, imag: 0.86, fascia: 1, ambient: 0.9 };
    case 'finale':
      return { program: 1, accent: 1, imag: 1, fascia: 1, ambient: 1 };
  }
}

function sceneKineticPose(
  scene: Scene,
  kind: string,
  index: number,
  total: number,
  dropIndex: number,
): KineticPose {
  const side = index < total / 2 ? -1 : 1;
  const inner = total >= 4 && (index === 1 || index === total - 2);
  const flip = dropIndex % 2 === 1 ? -1 : 1;

  if (kind === 'ringTruss') {
    switch (scene) {
      case 'intro':
      case 'outro':
        return { liftY: 0.5, pitch: 4, roll: 0 };
      case 'build':
        return { liftY: -1.4, pitch: 15, roll: 0 };
      case 'suspense':
        return { liftY: -1.9, pitch: 18, roll: 0 };
      case 'breakdown':
        return { liftY: -3.2, pitch: 6, roll: 0 };
      case 'drop':
        return dropIndex % 2 === 0
          ? { liftY: -2.3, pitch: 24, roll: 12 * flip }
          : { liftY: -1.5, pitch: -18 * flip, roll: 20 * flip };
      case 'finale':
        return { liftY: -1.7, pitch: 24, roll: 16 };
      default:
        return { liftY: -0.9, pitch: 10, roll: 6 * flip };
    }
  }

  switch (scene) {
    case 'intro':
    case 'outro':
      return { liftY: 0.35, pitch: 0, roll: 0 };
    case 'build':
      return { liftY: inner ? -1.4 : -0.6, pitch: 12, roll: -side * 14 };
    case 'suspense':
      return { liftY: inner ? -1.8 : -0.9, pitch: 16, roll: -side * 18 };
    case 'breakdown':
      return { liftY: -3.0, pitch: 5, roll: 0 };
    case 'drop':
      return dropIndex % 2 === 0
        ? { liftY: inner ? -2.3 : 0.6, slideX: side * 1.3, pitch: 24, roll: side * 22 }
        : { liftY: (index % 2 === 0 ? 0.85 : -2.4) * flip, pitch: (index % 2 === 0 ? -20 : 22) * flip, roll: -side * 16 * flip };
    case 'finale':
      return { liftY: inner ? -1.5 : -0.35, pitch: 20, roll: -side * 22 };
    default:
      return { liftY: index % 2 === 0 ? -0.5 : -1.2, pitch: 8, roll: side * 8 };
  }
}

/**
 * Enrich AI-generated cues with commercial stage direction tailored strictly
 * to the capabilities present on `show` (outdoor sky, kinetic trusses, 3D LED
 * wall surfaces, 3D laser projection, strobe-capable fixtures, and razor optics).
 */
export function directCommercialStage(
  cues: Cue[],
  moments: readonly Moment[],
  show: Pick<Show, 'venue' | 'set' | 'wallSurfaces' | 'projection' | 'effects' | 'fixtures'>,
  direction?: Partial<Direction>,
): void {
  if (!cues.length) return;
  const outdoor = show.venue.backdrop === 'rock' || show.venue.sky !== undefined || show.venue.twilight !== undefined;
  const kineticPieces = (show.set ?? []).filter((p) => !!p.kinetic);
  const hasWalls = !!show.wallSurfaces?.length;
  const hasLasers = !!show.projection || !!show.effects?.some((e) => e.kind === 'laser' && e.enabled);
  const contrast = direction?.contrast ?? 0.65;
  const motion = direction?.motion ?? 0.7;

  // Detect installed commercial capabilities without inventing unsupported fixture attributes
  const strobeFixtureIds = new Set(
    show.fixtures
      .filter((f) => f.enabled && f.personality?.channels.some((ch) => ch.role === 'strobe'))
      .map((f) => f.id),
  );
  const hasRazorOptics = show.fixtures.some((f) => {
    if (!f.enabled) return false;
    const range = equipment(f).range;
    return !!range && range[0] <= 1.2;
  });

  let dropCount = 0;

  cues.forEach((cue, i) => {
    const m = moments[i];
    const scene: Scene = m?.scene ?? (i === 0 ? 'intro' : i === cues.length - 1 ? 'outro' : 'groove');
    const progress = cues.length > 1 ? i / (cues.length - 1) : 0;
    const energy = m?.energy ?? 0.5;
    const isDrop = scene === 'drop' || scene === 'finale';
    const currentDrop = isDrop ? dropCount++ : dropCount;
    const cuesHighlights: string[] = [];

    // 1. Outdoor Sky Twilight Progression
    if (outdoor && cue.twilight === undefined) {
      cue.twilight = sceneSkyTwilight(scene, progress);
      if (cue.twilight >= 0.55) cuesHighlights.push('Golden hour sky');
      else if (cue.twilight >= 0.15) cuesHighlights.push('Canyon twilight');
      else if (isDrop) cuesHighlights.push('Starry night contrast');
    }

    // 2. Kinetic Hoist Choreography
    if (kineticPieces.length && !cue.kinetic && motion > 0.1) {
      const map: Record<string, KineticPose> = {};
      kineticPieces.forEach((piece, idx) => {
        map[piece.id] = sceneKineticPose(scene, piece.kind, idx, kineticPieces.length, currentDrop);
      });
      cue.kinetic = map;
      if (scene === 'breakdown') cuesHighlights.push('Low hovering canopy');
      else if (scene === 'build') cuesHighlights.push('Kinetic V-chevron');
      else if (scene === 'drop') cuesHighlights.push(currentDrop % 2 === 0 ? 'Split kinetic cathedral' : 'Asymmetric truss wave');
      else if (scene === 'finale') cuesHighlights.push('Full kinetic diamond');
    }

    // 3. Multi-Surface LED Wall Restraint & Reveal
    if (hasWalls && !cue.wallMix) {
      cue.wallMix = sceneWallMix(scene, energy);
      if (scene === 'intro' || scene === 'breakdown' || scene === 'suspense') {
        cuesHighlights.push('LED walls held dark for negative space');
      } else if (isDrop) {
        cuesHighlights.push('Full multi-surface LED reveal');
      }
    }

    // 4. Per-Cue 3D Laser Formation & Motif Progression
    if (hasLasers && !cue.projection) {
      if (scene === 'intro' || scene === 'breakdown' || scene === 'suspense' || scene === 'outro') {
        cue.projection = { enabled: false };
      } else if (isDrop) {
        const spec = DROP_LASER_CYCLE[(scene === 'finale' ? 3 : currentDrop) % DROP_LASER_CYCLE.length];
        const proj: CueProjection = {
          formation: spec.formation,
          motif: spec.motif,
          count: spec.count,
          depth: spec.depth,
          radius: spec.radius,
          beats: scene === 'finale' ? 16 : 8,
          enabled: true,
        };
        cue.projection = proj;
        cuesHighlights.push(`${spec.formation.toUpperCase()} ${spec.motif} lasers`);
      }
    }

    // 5. Commercial Strobe / Hybrid Tube, 360° Spin & Razor 0.6° Beams
    if (contrast >= 0.35 && cue.layers.length) {
      for (const layer of cue.layers) {
        if (!layer.enabled || layer.level <= 0 || layer.name === 'Shadow') continue;
        // Narrow 0.6° razor beams during tension builds & intimate breakdowns when rig supports them
        if (hasRazorOptics && (scene === 'build' || scene === 'breakdown') && layer.zoom !== undefined && layer.zoom <= 8) {
          layer.zoom = scene === 'build' ? 0.6 : 1.5;
        }
        // Continuous 360° pan/tilt spin on lead mover layers during high-energy finale/drops
        if (
          motion >= 0.5 &&
          (scene === 'finale' || (scene === 'drop' && currentDrop % 2 === 1)) &&
          layer.movement &&
          layer.movement !== 'hold' &&
          layer.panSpin === undefined &&
          /^(Lead|Sky|Accent)/i.test(layer.name)
        ) {
          layer.panSpin = scene === 'finale' ? 0.32 : 0.22;
          if (scene === 'finale') layer.tiltSpin = 0.12;
        }
        // Deterministic hybrid strobe/thunder hits on strobe-capable layers during builds & drops
        if (
          strobeFixtureIds.size &&
          (scene === 'build' || isDrop) &&
          !layer.strobe &&
          (layer.effect === 'strobe' || layer.effect === 'impact' || layer.effect === 'thunder' || layer.signal === 'kickOnset' || layer.signal === 'snareOnset')
        ) {
          layer.strobe =
            scene === 'build'
              ? { mode: 'pulse', rate: 10, duty: 0.34, tube: 0.85 }
              : scene === 'finale'
                ? { mode: 'thunder', rate: 14, duty: 0.3, tube: 1.0 }
                : { mode: 'pulse', rate: 12, duty: 0.36, tube: 0.92 };
        }
      }
    }

    if (cuesHighlights.length) {
      const line = 'AI Stage Direction · ' + cuesHighlights.join(' · ');
      cue.notes = cue.notes ? `${cue.notes}\n${line}` : line;
    }
  });
}
