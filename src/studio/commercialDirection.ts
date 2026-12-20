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
import { generatedZoomRange, inventory, layerUnits } from './equipment';
import { fieldKept } from './programFields';
import { isHousePath } from './aerial';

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

  const rig = inventory(show.fixtures);

  let dropCount = 0;

  cues.forEach((cue, i) => {
    const m = moments[i];
    const scene: Scene = m?.scene ?? (i === 0 ? 'intro' : i === cues.length - 1 ? 'outro' : 'groove');
    const progress = cues.length > 1 ? i / (cues.length - 1) : 0;
    const energy = m?.energy ?? 0.5;
    const isDrop = scene === 'drop' || scene === 'finale';
    const currentDrop = isDrop ? dropCount++ : dropCount;
    if (cue.arc?.locked) return;
    const cuesHighlights: string[] = [];

    // 1. Outdoor Sky Twilight Progression
    if (outdoor && cue.twilight === undefined && !fieldKept(cue, 'twilight')) {
      cue.twilight = sceneSkyTwilight(scene, progress);
      if (cue.twilight >= 0.55) cuesHighlights.push('Golden hour sky');
      else if (cue.twilight >= 0.15) cuesHighlights.push('Canyon twilight');
      else if (isDrop) cuesHighlights.push('Starry night contrast');
    }

    // 2. Kinetic Hoist Choreography
    if (kineticPieces.length && !cue.kinetic && motion > 0.1 && !fieldKept(cue, 'kinetic')) {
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
    if (hasWalls && !cue.wallMix && !fieldKept(cue, 'wallMix')) {
      cue.wallMix = sceneWallMix(scene, energy);
      if (scene === 'intro' || scene === 'breakdown' || scene === 'suspense') {
        cuesHighlights.push('LED walls held dark for negative space');
      } else if (isDrop) {
        cuesHighlights.push('Full multi-surface LED reveal');
      }
    }

    // 4. Per-Cue 3D Laser Formation & Motif Progression
    if (hasLasers && !cue.projection && !fieldKept(cue, 'projection')) {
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
    if (contrast >= 0.35 && !fieldKept(cue, 'layers') && (scene === 'build' || scene === 'breakdown' || isDrop)) {
      for (const layer of cue.layers) {
        if (!layer.enabled || layer.liveOverlay || layer.level <= 0 || layer.name === 'Shadow') continue;
        // A shared layer broadcasts to every receiver. Keep the mask intact and
        // require the relevant mapping on all receivers, independently per axis.
        const units = layerUnits(rig, layer);
        if (!units.length) continue;
        if (
          (scene === 'build' || scene === 'breakdown') && layer.zoom !== undefined && layer.zoom <= 8 &&
          !layer.links?.beam && !fieldKept(layer, 'zoom') && !fieldKept(layer, 'choreography')
        ) {
          const range = generatedZoomRange(units);
          if (range && range[0] <= 1.2) {
            const angle = Math.min(range[1], Math.max(range[0], scene === 'build' ? 0.6 : 1.5));
            // A fully keyed figure would mask the new base angle. Only link
            // its tightest keys to the base, preserving the wider sweeps.
            const keys = layer.choreography?.keys;
            if (keys?.length && keys.every((k) => k.zoom !== undefined)) {
              const tightest = Math.min(...keys.map((k) => k.zoom!));
              for (const k of keys) if (k.zoom === tightest) delete k.zoom;
            }
            layer.zoom = angle;
          }
        }
        // Continuous 360° pan/tilt spin on lead mover layers during high-energy finale/drops
        if (
          motion >= 0.5 &&
          (scene === 'finale' || (scene === 'drop' && currentDrop % 2 === 1)) &&
          layer.movement &&
          layer.movement !== 'auto' && layer.movement !== 'hold' && !isHousePath(layer.movement) &&
          !layer.links?.move && !layer.links?.point && !layer.focusPath?.active && !layer.point &&
          !fieldKept(layer, 'movement') && !units.some(({ f }) => Object.hasOwn(cue.focus, f.id)) &&
          /^(Lead|Sky|Accent)/i.test(layer.name)
        ) {
          if (layer.panSpin === undefined && !fieldKept(layer, 'panSpin') &&
              units.every(({ f, controls }) => controls.pan && f.personality?.channels.some((ch) => ch.role === 'panSpin')))
            layer.panSpin = scene === 'finale' ? 0.32 : 0.22;
          if (scene === 'finale' && layer.tiltSpin === undefined && !fieldKept(layer, 'tiltSpin') &&
              units.every(({ f, controls }) => controls.tilt && f.personality?.channels.some((ch) => ch.role === 'tiltSpin')))
            layer.tiltSpin = 0.12;
        }
        // Deterministic hybrid strobe/thunder hits on strobe-capable layers during builds & drops
        if (
          (direction?.accents ?? 'concert') === 'concert' &&
          (scene === 'build' || isDrop) &&
          !layer.strobe && !fieldKept(layer, 'strobe') &&
          (layer.effect === 'strobe' || layer.effect === 'impact' || layer.effect === 'thunder' || layer.signal === 'kickOnset' || layer.signal === 'snareOnset')
        ) {
          const rate = scene === 'build' ? 10 : scene === 'finale' ? 14 : 12;
          if (!units.every(({ f }) => !f.strobe && f.personality?.channels.some(({ role, range }) =>
            role === 'strobe' && range && range[2] <= rate && rate <= range[3]))) continue;
          layer.strobe = { mode: scene === 'finale' ? 'thunder' : 'pulse', rate };
          if (units.every(({ f }) => f.personality?.channels.some((ch) => ch.role === 'strobeDuration')))
            layer.strobe.duty = scene === 'build' ? 0.34 : scene === 'finale' ? 0.3 : 0.36;
          if (units.every(({ f }) => f.personality?.channels.some((ch) => ch.role === 'beamDimmer')))
            layer.strobe.tube = scene === 'build' ? 0.85 : scene === 'finale' ? 1 : 0.92;
        }
      }
    }

    if (cuesHighlights.length && !fieldKept(cue, 'notes')) {
      const line = 'AI Stage Direction · ' + cuesHighlights.join(' · ');
      const notes = cue.notes ? `${cue.notes}\n${line}` : line;
      if (notes.length <= 4000 && !cue.notes?.split('\n').includes(line)) cue.notes = notes;
    }
  });
}
