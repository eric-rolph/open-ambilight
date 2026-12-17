/**
 * Commercial headline production rigs & turnkey concert templates modeled on
 * our 32-show Red Rocks Amphitheatre & peer-venue parity audit.
 *
 * Every fixture uses verified commercial touring personalities (`touringModes()`),
 * authentic DMX footprints, physical truss/ladder/ring/portal rigging, multi-surface
 * & transparent blow-through LED walls (ROE Vanish V8T / HOLO gauze), cueable
 * kinetic hoist automation, Red Rocks sky twilight, 3D laser formations, and
 * directional pyro/cryo FX.
 */
import type { StageGroupRole } from '../types';
import { retimeFx, type EffectClip, type EffectKind, type FxMount } from './fx';
import type { KineticConfig, KineticPose } from './kineticRig';
import {
  validateShow,
  type Colors,
  type Cue,
  type Fixture,
  type Layer,
  type Show,
  type Venue,
} from './model';
import { autoPatch } from './patch';
import { applyPersonality, type Personality } from './personalities';
import { makeFormation, makeMotif, type Formation, type Motif, type ProjectionDesign } from './projection';
import { createPiece, type SetPiece } from './scenic';
import type { StrobeSpec } from './strobe';
import { touringModes } from './touring';
import type { WallSurface } from './wallSurfaces';

export const headlineTemplates = {
  rr_transparent: 'Red Rocks · Transparent V8T + Beams',
  rr_bass_arch: 'Red Rocks · Curved Bass Arch + Pyro',
  rr_sandstone_jam: 'Red Rocks · Sandstone Jam & Blinders',
  arena_kinetic: 'Arena · Kinetic Robotic Pods',
  festival_halo_holo: 'Festival · Halo Ring + HOLO Mesh',
} as const;

export type HeadlineRigId = keyof typeof headlineTemplates;

export const isHeadlineRig = (key?: string | null): key is HeadlineRigId =>
  !!key && Object.hasOwn(headlineTemplates, key);

export const headlineNotes: Record<HeadlineRigId, string> = {
  rr_transparent:
    'Martin Garrix / Of The Trees archetype: 50% transparent ROE Vanish V8T wall with 0.6° Ayrton Cobra blow-through beams, GLP JDC1 SPix, flanking IMAG towers, and FOH rear-throw lasers.',
  rr_bass_arch:
    'Subtronics / Excision / Zeds Dead archetype: sweeping curved arc trusses, concave LED wall + hexagon & diamond pods, Color STRIKE M + MegaPointe, curved-arc flamers, diagonal tower cryo jets, and chopped laser matrix.',
  rr_sandstone_jam:
    'Goose / Billy Strings / GRiZ Golden Hour archetype: zero rear LED wall, exposed Red Rocks sandstone under golden-hour twilight, Ayrton Rivale + Robe Spiider, Portman P1 tungsten arc, and Molefay 8-Lite audience blinders.',
  arena_kinetic:
    'Justice Hyperdrama / Phish Kuroda archetype: 6 motorized kinetic truss pods carrying hung MegaPointes, Atomic 3000 LEDs, and attached LED pod faces morphing across chevron, wave, and split-open cues.',
  festival_halo_holo:
    'Tame Impala / Eric Prydz HOLO / Anyma archetype: motorized orbiting Halo ring truss with continuous-spin Ayrton Cobras, 80% transparent HOLO gauze + arched portal, Astera Titan Tube geometry, and 360° laser ring.',
};

const catalogMap = new Map<string, Personality>(
  touringModes()
    .filter((m): m is Personality & { catalog: string } => typeof m.catalog === 'string')
    .map((m) => [m.catalog, m]),
);

function modeById(catalogId: string): Personality {
  const mode = catalogMap.get(catalogId);
  if (!mode) throw Error(`Missing commercial fixture mode "${catalogId}".`);
  return mode;
}

class RigBuilder {
  readonly fixtures: Fixture[] = [];
  readonly set: SetPiece[] = [];
  readonly wallSurfaces: WallSurface[] = [];
  readonly effects: EffectClip[] = [];
  private fixSeq = 0;
  private pieceSeq = 0;
  private fxSeq = 0;
  private wallSeq = 0;

  constructor(
    readonly id: HeadlineRigId,
    readonly venue: Venue,
    readonly bpm: number,
    readonly duration = 120,
  ) {}

  addFixture(
    catalogId: string,
    group: StageGroupRole,
    name: string,
    x: number,
    y: number,
    depth: number,
    opts: Partial<Fixture> = {},
  ): Fixture {
    this.fixSeq++;
    const base: Fixture = {
      id: `${this.id}-fix-${this.fixSeq}`,
      name,
      kind: 'moving_head',
      group,
      x: Math.max(0.01, Math.min(0.99, x)),
      y: Math.max(0.01, Math.min(0.99, y)),
      depth: Math.max(0.01, Math.min(0.99, depth)),
      width: 0.04,
      height: 0.04,
      rotation: 0,
      enabled: true,
      ledCount: 1,
      dmxUniverse: 1,
      dmxChannel: 1,
      outputTarget: 'primary',
      profile: 'head',
      watts: 420,
      cable: 8,
      circuit: `${group.toUpperCase()} / ${Math.ceil(this.fixSeq / 4)}`,
      focus: '',
      pan: 0,
      tilt: 18,
    };
    const mode = modeById(catalogId);
    const applied = applyPersonality(base, mode, true);
    const merged: Fixture = {
      ...applied,
      ...opts,
      // Keep personality-required invariants intact
      id: base.id,
      kind: applied.kind,
      profile: applied.profile,
      ledCount: applied.ledCount,
      personality: applied.personality,
      ...(applied.optic ? { optic: applied.optic } : {}),
    };
    this.fixtures.push(merged);
    return merged;
  }

  addPiece(
    kind: SetPiece['kind'],
    name: string,
    props: Partial<SetPiece>,
    hungFixtures: Fixture[] = [],
    customId?: string,
  ): SetPiece {
    this.pieceSeq++;
    const base = createPiece(kind, this.venue);
    const piece: SetPiece = {
      ...base,
      id: customId ?? `${this.id}-piece-${this.pieceSeq}`,
      name,
      ...props,
      ...(hungFixtures.length ? { hung: hungFixtures.map((f) => f.id) } : {}),
    };
    this.set.push(piece);
    return piece;
  }

  addWall(props: Omit<WallSurface, 'id'> & { id?: string }): WallSurface {
    this.wallSeq++;
    const surface: WallSurface = {
      ...props,
      id: props.id ?? `${this.id}-wall-${this.wallSeq}`,
    };
    this.wallSurfaces.push(surface);
    return surface;
  }

  addFx(
    kind: EffectKind,
    name: string,
    start: number,
    duration: number,
    props: Partial<EffectClip> = {},
  ): EffectClip {
    this.fxSeq++;
    const clip: EffectClip = retimeFx(
      {
        id: `${this.id}-fx-${this.fxSeq}`,
        name,
        kind,
        start,
        duration,
        fadeIn: Math.min(0.4, duration * 0.15),
        fadeOut: Math.min(0.6, duration * 0.2),
        intensity: kind === 'haze' || kind === 'fog' ? 0.45 : 0.9,
        volume: 0.72,
        spread: 0.84,
        speed: 1,
        color: '#34e3ff',
        x: 0.5,
        y: kind === 'laser' ? 0.28 : 0.96,
        depth: kind === 'laser' ? 0.8 : 0.18,
        count: 6,
        enabled: true,
        pattern: kind === 'laser' ? 'fan' : 'burst',
        seed: (this.fxSeq * 1337) % 65535,
        ...props,
      },
      start,
      duration,
    );
    this.effects.push(clip);
    return clip;
  }

  projection(formation: Formation, count: number, motif: Motif, clipIds: string[] = []): ProjectionDesign {
    const art = makeMotif(motif);
    return {
      projectors: makeFormation(formation, count),
      zones: [
        {
          name: 'Audience bowl',
          kind: 'audience',
          x: 0.08,
          y: 0.62,
          z: -0.5,
          w: 0.84,
          h: 0.36,
          d: 0.48,
        },
      ],
      clipIds,
      art: art.art,
      closed: art.closed,
      path: [
        { x: 0.5, y: 0.34 },
        { x: 0.64, y: 0.42 },
        { x: 0.36, y: 0.42 },
      ],
      depth: 0.12,
      radius: 0.24,
      beats: 16,
    };
  }
}

function makeLayer(
  id: string,
  name: string,
  target: Layer['target'],
  colors: Colors,
  props: Partial<Layer> = {},
): Layer {
  return {
    id,
    name,
    target,
    effect: 'wash',
    colors: [...colors] as Colors,
    level: 0.88,
    speed: 1,
    spread: 0.72,
    enabled: true,
    signal: 'bass',
    amount: 0.48,
    blend: 'normal',
    phaser: 'vocal_ribbons',
    ...props,
  };
}

function makeCue(
  rigId: HeadlineRigId,
  index: number,
  name: string,
  time: number,
  fade: number,
  notes: string,
  layers: Layer[],
  kinetic?: Record<string, KineticPose>,
): Cue {
  return {
    id: `${rigId}-cue-${index + 1}`,
    name,
    time,
    fade,
    notes,
    focus: {},
    layers,
    ...(kinetic ? { kinetic } : {}),
  };
}

function strobeSpec(
  mode: StrobeSpec['mode'],
  rate: number,
  duty = 0.28,
  tube = 0.85,
): StrobeSpec {
  return { mode, rate, duty, tube };
}

// =============================================================================
// 1. Red Rocks · Transparent V8T + Beams (Martin Garrix / Of The Trees)
// =============================================================================
function buildRrTransparent(): Show {
  const venue: Venue = { width: 34, height: 14, depth: 20, backdrop: 'rock', sky: 'night' };
  const b = new RigBuilder('rr_transparent', venue, 128);
  const { width: w, height: h, depth: d } = venue;

  // Rear blow-through Ayrton Cobra 0.6° beams positioned BEHIND the transparent V8T wall
  const rearCobras = Array.from({ length: 16 }, (_, i) => {
    const u = i / 15;
    const x = 0.16 + 0.68 * u;
    return b.addFixture('ayrton-cobra-39', 'center', `Rear Cobra ${i + 1}`, x, 0.24 + (i % 2) * 0.22, 0.86, {
      pan: (0.5 - x) * 90,
      tilt: 12,
      zoom: 0.8,
      focus: 'Blow-through V8T aerial',
      watts: 420,
    });
  });

  // Upper overhead JDC1 SPix Pro 68ch hybrid wash + white strobe tubes
  const jdcRow = Array.from({ length: 12 }, (_, i) => {
    const x = 0.14 + 0.72 * (i / 11);
    return b.addFixture('jdc1-spix-68', 'truss', `JDC1 SPix ${i + 1}`, x, 0.14, 0.34, {
      width: 0.022,
      height: 0.015,
      tilt: 42,
      zoom: 26,
      focus: 'Hybrid wash / strobe',
      watts: 1200,
    });
  });

  // Flanking vertical ladder Robe MegaPointes (6 Left, 6 Right)
  const leftLadderHeads: Fixture[] = [];
  const rightLadderHeads: Fixture[] = [];
  for (let i = 0; i < 6; i++) {
    const y = 0.18 + 0.11 * i;
    leftLadderHeads.push(
      b.addFixture('robe-megapointe-39', 'wings', `Ladder L${i + 1}`, 0.09, y, 0.44, {
        pan: 46,
        tilt: 18,
        zoom: 4.5,
        focus: 'Cross aerials',
        watts: 470,
      }),
    );
    rightLadderHeads.push(
      b.addFixture('robe-megapointe-39', 'wings', `Ladder R${i + 1}`, 0.91, y, 0.44, {
        pan: -46,
        tilt: 18,
        zoom: 4.5,
        focus: 'Cross aerials',
        watts: 470,
      }),
    );
  }

  // Horizontal GLP impression X5 Bar 1000 motorized tilt battens along deck & rear header
  const x5Bars = Array.from({ length: 12 }, (_, i) => {
    const x = 0.12 + 0.76 * (i / 11);
    return b.addFixture('x5-bar-1000-88', 'rim', `X5 Bar ${i + 1}`, x, i < 6 ? 0.18 : 0.94, i < 6 ? 0.62 : 0.24, {
      width: 0.055,
      height: 0.012,
      tilt: i < 6 ? 30 : -45,
      zoom: 7,
      focus: 'Tilt bar curtain',
      watts: 750,
    });
  });

  // Robe Spiider 49ch canyon sandstone uplights
  const rockWashes = Array.from({ length: 10 }, (_, i) => {
    const side = i < 5 ? -1 : 1;
    const idx = i % 5;
    const x = side < 0 ? 0.05 + idx * 0.035 : 0.95 - idx * 0.035;
    return b.addFixture('robe-spiider-49', 'floor', `Sandstone Spiider ${i + 1}`, x, 0.92, 0.35 + idx * 0.13, {
      pan: side * -42,
      tilt: -58,
      zoom: 32,
      focus: 'Ship & Creation Rock',
      watts: 660,
    });
  });

  // Downstage Molefay 8-Lite warm tungsten blinders
  const blinders = Array.from({ length: 4 }, (_, i) =>
    b.addFixture('molefay-8lite-8', 'ambient', `Molefay 8-Lite ${i + 1}`, 0.24 + i * 0.173, 0.12, 0.14, {
      width: 0.036,
      height: 0.022,
      tilt: 52,
      zoom: 52,
      focus: 'Audience blinder',
      watts: 5200,
    }),
  );

  // Set pieces
  b.addPiece('truss', 'Front FOH blinder truss', { x: w / 2, y: h * 0.89, z: d * 0.14, width: 22, height: 0.4, depth: 0.4 }, blinders);
  b.addPiece('truss', 'Mid JDC1 hybrid truss', { x: w / 2, y: h * 0.87, z: d * 0.34, width: 26, height: 0.42, depth: 0.42 }, jdcRow);
  b.addPiece('truss', 'Upstage blow-through matrix truss', { x: w / 2, y: h * 0.78, z: d * 0.86, width: 24, height: 0.42, depth: 0.42 }, rearCobras);
  b.addPiece('ladder', 'Stage-left vertical torm ladder', { x: w * 0.09, y: h * 0.54, z: d * 0.44, width: 0.75, height: 8.6, depth: 0.36 }, leftLadderHeads);
  b.addPiece('ladder', 'Stage-right vertical torm ladder', { x: w * 0.91, y: h * 0.54, z: d * 0.44, width: 0.75, height: 8.6, depth: 0.36 }, rightLadderHeads);
  b.addPiece('box', 'DJ booth riser', { x: w / 2, y: 0.65, z: d * 0.42, width: 5.2, height: 1.3, depth: 2.6, color: '#242838' });

  // Multi-surface LED architecture: 50% Transparent ROE Vanish V8T + IMAG + DJ Fascia
  b.addWall({
    name: 'ROE Vanish V8T Main Wall (50% Transparent)',
    shape: 'flat',
    role: 'program',
    x: w / 2,
    y: 5.8,
    z: d * 0.72,
    width: 19.5,
    height: 7.8,
    depth: 0.15,
    transparency: 0.5,
    brightness: 1.35,
    pattern: 'grid',
  });
  b.addWall({
    name: 'IMAG Tower Left',
    shape: 'flat',
    role: 'imag',
    x: 4.1,
    y: 5.6,
    z: d * 0.64,
    width: 4.2,
    height: 6.8,
    depth: 0.18,
    yaw: 18,
    transparency: 0,
    brightness: 1.05,
    pattern: 'imag',
  });
  b.addWall({
    name: 'IMAG Tower Right',
    shape: 'flat',
    role: 'imag',
    x: w - 4.1,
    y: 5.6,
    z: d * 0.64,
    width: 4.2,
    height: 6.8,
    depth: 0.18,
    yaw: -18,
    transparency: 0,
    brightness: 1.05,
    pattern: 'imag',
  });
  b.addWall({
    name: 'DJ Booth Fascia',
    shape: 'flat',
    role: 'fascia',
    x: w / 2,
    y: 0.72,
    z: d * 0.35,
    width: 4.8,
    height: 1.25,
    depth: 0.12,
    transparency: 0,
    brightness: 1.2,
    pattern: 'prism',
  });

  // FX & FOH + Stage Lasers
  b.addFx('haze', 'Canyon atmosphere haze', 0, 120, { intensity: 0.48, volume: 0.75, color: '#8ab8ff', pattern: 'wave', count: 4 });
  const l1 = b.addFx('laser', 'FOH rear-throw canyon fans', 30, 35, {
    color: '#22f2ff',
    pattern: 'prismFan',
    count: 8,
    rays: 15,
    opening: 0.84,
    divergence: 0.18,
    chopRate: 0,
    intensity: 0.92,
  });
  const l2 = b.addFx('laser', 'V8T drop laser curtain', 45, 30, {
    color: '#ff2ef5',
    pattern: 'curtain',
    count: 10,
    rays: 18,
    opening: 0.88,
    divergence: 0.24,
    chopRate: 6,
    intensity: 0.96,
  });
  b.addFx('jet', 'Drop apron CO2 cryo hits', 45, 4, {
    color: '#e8f7ff',
    pattern: 'cone',
    count: 8,
    y: 0.96,
    depth: 0.18,
    intensity: 0.95,
    volume: 0.85,
  });
  b.addFx('laser', 'Finale FOH spectrum canopy', 105, 15, {
    color: '#52ffcb',
    pattern: 'vortex',
    count: 10,
    rays: 16,
    spectrum: 0.85,
    divergence: 0.22,
    intensity: 0.98,
  });

  const times = [0, 15, 30, 45, 75, 90, 105];
  const names = ['Intro · V8T Horizon', 'Verse · Cobalt Beams', 'Build · Strobe Tension', 'Drop · Blow-Through Razor', 'Breakdown · Canyon Mist', 'Rise · Tilt Wave', 'Finale · Full Stadium'];
  const pals: Colors[] = [
    ['#1b4dff', '#2ce8ff', '#a8d8ff'],
    ['#2b3bff', '#9d4dff', '#00f2ff'],
    ['#ff3b6b', '#ff8e3c', '#ffffff'],
    ['#00e5ff', '#ff2bd6', '#ffffff'],
    ['#2446a8', '#5c2ee0', '#ffd094'],
    ['#ff5e1a', '#ff2e88', '#ffe36e'],
    ['#26b4ff', '#d64dff', '#ffffff'],
  ];

  const cues: Cue[] = names.map((name, i) => {
    const pal = pals[i];
    const peak = i === 3 || i === 6;
    const build = i === 2 || i === 5;
    const layers: Layer[] = [
      makeLayer(`${b.id}-c${i}-l1`, 'Blow-through Cobra 0.6° beams', 'center', pal, {
        effect: peak ? 'flyout' : build ? 'matrixScan' : 'fan',
        movement: peak ? 'canopy' : build ? 'wavefront' : 'diamond',
        zoom: peak ? 0.65 : 1.4,
        level: i === 4 ? 0.45 : 0.98,
        speed: peak ? 1.8 : 0.9,
        travel: 0.92,
        panSpin: i === 6 ? 0.32 : 0,
        ...(peak ? { strobe: strobeSpec('pulse', 10, 0.45, 0.9) } : {}),
      }),
      makeLayer(`${b.id}-c${i}-l2`, 'JDC1 SPix hybrid plates & strobe tube', 'truss', [pal[1], pal[2], pal[0]], {
        effect: build ? 'strobe' : peak ? 'thunder' : 'blocks',
        movement: 'wavefront',
        level: peak ? 0.96 : build ? 0.88 : 0.58,
        speed: build ? 1.9 : 1.2,
        signal: peak ? 'kickOnset' : 'bass',
        ...(build ? { strobe: strobeSpec('strobe', 14, 0.22, 1) } : peak ? { strobe: strobeSpec('thunder', 18, 0.3, 1) } : {}),
      }),
      makeLayer(`${b.id}-c${i}-l3`, 'Ladder MegaPointe cross-aerials', 'wings', [pal[0], pal[2], pal[1]], {
        effect: peak ? 'mirror' : 'sweep',
        movement: peak ? 'flyout' : 'rake',
        zoom: peak ? 2.5 : 8,
        level: peak ? 0.94 : 0.68,
        signal: 'snareOnset',
      }),
      makeLayer(`${b.id}-c${i}-l4`, 'X5 Bar motorized tilt curtain', 'rim', [pal[2], pal[0], pal[1]], {
        effect: 'tiltChase',
        movement: 'wavefront',
        zoom: 6,
        level: peak ? 0.92 : 0.65,
        speed: 1.4,
      }),
      makeLayer(`${b.id}-c${i}-l5`, 'Sandstone rock washes', 'floor', [pal[0], pal[1], '#ff7a3d'], {
        effect: 'aurora',
        movement: 'hold',
        zoom: 34,
        level: i === 4 ? 0.85 : 0.74,
        signal: 'overall',
      }),
      makeLayer(`${b.id}-c${i}-l6`, 'Molefay 8-Lite audience blinders', 'ambient', ['#ffba70', '#ffe6c2', '#fff9ed'], {
        effect: 'tungsten',
        movement: 'hold',
        level: peak ? 0.82 : build ? 0.42 : 0.08,
        signal: peak ? 'kickOnset' : 'off',
      }),
    ];
    return makeCue(b.id, i, name, times[i], [0, 2, 1, 0.15, 3, 1, 0.2][i], headlineNotes.rr_transparent, layers);
  });

  return validateShow({
    format: 'open-ambilight/6',
    name: headlineTemplates.rr_transparent,
    fixtures: autoPatch(b.fixtures),
    set: b.set,
    wallSurfaces: b.wallSurfaces,
    effects: b.effects,
    projection: b.projection('foh', 8, 'hexagon', [l1.id, l2.id]),
    venue,
    scenic: true,
    master: 0.9,
    bpm: b.bpm,
    duration: b.duration,
    cues,
    levels: { truss: 1, wings: 1, center: 1, floor: 1, rim: 1, ambient: 1 },
  });
}

// =============================================================================
// 2. Red Rocks · Curved Bass Arch + Pyro (Subtronics / Excision / Zeds Dead)
// =============================================================================
function buildRrBassArch(): Show {
  const venue: Venue = { width: 34, height: 14, depth: 20, backdrop: 'rock', sky: 'night' };
  const b = new RigBuilder('rr_bass_arch', venue, 145);
  const { width: w, height: h, depth: d } = venue;

  // 16 Robe MegaPointes curving along the sweeping overhead semicircular Arc Truss
  const arcHeads = Array.from({ length: 16 }, (_, i) => {
    const u = i / 15;
    const theta = (u - 0.5) * Math.PI * 0.72;
    const x = 0.5 + 0.37 * Math.sin(theta);
    const depth = 0.54 - 0.22 * Math.cos(theta);
    return b.addFixture('robe-megapointe-39', 'truss', `Arch MegaPointe ${i + 1}`, x, 0.13, depth, {
      pan: -theta * 65,
      tilt: 22,
      zoom: 2.2,
      focus: 'Curved bass canopy',
      watts: 470,
    });
  });

  // 12 CHAUVET Color STRIKE M 74ch on mid arc & side vertical ladders
  const strikeMid = Array.from({ length: 6 }, (_, i) => {
    const x = 0.2 + 0.6 * (i / 5);
    return b.addFixture('color-strike-m-74', 'wings', `Color STRIKE M Mid ${i + 1}`, x, 0.2, 0.56, {
      width: 0.025,
      height: 0.018,
      tilt: 38,
      zoom: 28,
      focus: 'Dual-tube strobe blast',
      watts: 1180,
    });
  });
  const strikeLeft = Array.from({ length: 3 }, (_, i) =>
    b.addFixture('color-strike-m-74', 'wings', `Color STRIKE M L${i + 1}`, 0.1, 0.26 + i * 0.2, 0.38, {
      width: 0.025,
      height: 0.018,
      pan: 45,
      tilt: 24,
      watts: 1180,
    }),
  );
  const strikeRight = Array.from({ length: 3 }, (_, i) =>
    b.addFixture('color-strike-m-74', 'wings', `Color STRIKE M R${i + 1}`, 0.9, 0.26 + i * 0.2, 0.38, {
      width: 0.025,
      height: 0.018,
      pan: -45,
      tilt: 24,
      watts: 1180,
    }),
  );

  // 12 Robe Tetra2 92ch pixel tilt bars forming sweeping bass wing lines
  const tetras = Array.from({ length: 12 }, (_, i) => {
    const x = 0.12 + 0.76 * (i / 11);
    return b.addFixture('robe-tetra2-92', 'rim', `Robe Tetra2 ${i + 1}`, x, 0.28 + Math.abs(x - 0.5) * 0.22, 0.68, {
      width: 0.052,
      height: 0.012,
      tilt: 46,
      zoom: 5.5,
      focus: 'Flower-effect pixel bar',
      watts: 670,
    });
  });

  // 12 Floor Ayrton Cobra 0.6° aerial cannons
  const floorCannons = Array.from({ length: 12 }, (_, i) => {
    const x = 0.14 + 0.72 * (i / 11);
    return b.addFixture('ayrton-cobra-39', 'floor', `Floor Cobra ${i + 1}`, x, 0.95, 0.26, {
      pan: (0.5 - x) * 110,
      tilt: -46,
      zoom: 0.7,
      focus: 'Upward razor aerial',
      watts: 420,
    });
  });

  // 6 Molefay 4-Lite blinders along front curve
  const blinders = Array.from({ length: 6 }, (_, i) =>
    b.addFixture('molefay-4lite-4', 'ambient', `Molefay 4-Lite ${i + 1}`, 0.18 + 0.64 * (i / 5), 0.16, 0.22, {
      width: 0.024,
      height: 0.024,
      tilt: 48,
      zoom: 55,
      watts: 2600,
    }),
  );

  // Curved Arch Trusses + Ladders + Circular Riser
  b.addPiece('arcTruss', 'Grand front curved arc truss', { x: w / 2, y: h * 0.87, z: d * 0.42, width: 25, height: 0.5, depth: 5.2, color: '#9aa8c4' }, arcHeads);
  b.addPiece('arcTruss', 'Mid curved strobe arch', { x: w / 2, y: h * 0.8, z: d * 0.56, width: 21, height: 0.44, depth: 3.8, color: '#8f9eb8' }, strikeMid);
  b.addPiece('ladder', 'Left cryo & strobe tower', { x: w * 0.1, y: h * 0.52, z: d * 0.38, width: 0.72, height: 8.4, depth: 0.36 }, strikeLeft);
  b.addPiece('ladder', 'Right cryo & strobe tower', { x: w * 0.9, y: h * 0.52, z: d * 0.38, width: 0.72, height: 8.4, depth: 0.36 }, strikeRight);
  b.addPiece('cylinder', 'Circular bass DJ deck', { x: w / 2, y: 0.7, z: d * 0.42, width: 4.8, height: 1.4, depth: 4.8, color: '#262838' });

  // Multi-Surface Shaped LED Walls: Curved Concave Wall + Hexagon + 6 Diamond Pods + Curved DJ Fascia
  b.addWall({
    name: 'Curved Concave Main Wall',
    shape: 'curved',
    role: 'program',
    x: w / 2,
    y: 5.6,
    z: d * 0.79,
    width: 21,
    height: 7.4,
    depth: 0.2,
    curveDegrees: 72,
    transparency: 0,
    brightness: 1.25,
    pattern: 'radial',
  });
  b.addWall({
    name: 'Centerpiece Hexagon Portal',
    shape: 'hexagon',
    role: 'accent',
    x: w / 2,
    y: 5.8,
    z: d * 0.68,
    width: 5.8,
    height: 5.2,
    depth: 0.15,
    transparency: 0.12,
    brightness: 1.45,
    pattern: 'fractal',
  });
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      b.addWall({
        name: `Diamond Pod ${side < 0 ? 'L' : 'R'}${k + 1}`,
        shape: 'diamond',
        role: 'accent',
        x: w / 2 + side * (7.2 + k * 2.7),
        y: 8.6 - k * 1.45,
        z: d * (0.64 - k * 0.05),
        width: 2.3,
        height: 2.3,
        depth: 0.14,
        yaw: -side * 16,
        transparency: 0,
        brightness: 1.35,
        pattern: 'strobeBars',
      });
    }
  }
  b.addWall({
    name: 'Curved DJ Fascia',
    shape: 'curved',
    role: 'fascia',
    x: w / 2,
    y: 0.75,
    z: d * 0.31,
    width: 5.2,
    height: 1.4,
    depth: 0.12,
    curveDegrees: -68,
    transparency: 0,
    brightness: 1.3,
    pattern: 'strobeBars',
  });

  // Heavy Bass FX: Curved-arc flamers, diagonal tower CO2 jets, chopped laser matrix, sparks
  b.addFx('haze', 'Bass canyon haze', 0, 120, { intensity: 0.56, volume: 0.82, color: '#a896ff', count: 4 });
  const laserMat = b.addFx('laser', 'Drop laser matrix (8 Hz chopper)', 45, 30, {
    color: '#00ff9c',
    pattern: 'matrix',
    count: 14,
    rays: 16,
    opening: 0.9,
    divergence: 0.15,
    chopRate: 8,
    intensity: 0.98,
  });
  b.addFx('flame', 'Curved-arc wave flamers', 45, 6, {
    color: '#ff5c12',
    pattern: 'wave',
    count: 10,
    y: 0.96,
    depth: 0.22,
    mount: 'curvedArc' as FxMount,
    pitch: 12,
    intensity: 0.98,
    volume: 0.92,
  });
  b.addFx('jet', 'Left tower diagonal CO2 jets', 45, 5, {
    color: '#e5f8ff',
    pattern: 'cone',
    count: 4,
    x: 0.1,
    y: 0.52,
    depth: 0.35,
    mount: 'towerLeft' as FxMount,
    pitch: 28,
    yaw: 48,
    intensity: 0.94,
  });
  b.addFx('jet', 'Right tower diagonal CO2 jets', 45, 5, {
    color: '#e5f8ff',
    pattern: 'cone',
    count: 4,
    x: 0.9,
    y: 0.52,
    depth: 0.35,
    mount: 'towerRight' as FxMount,
    pitch: 28,
    yaw: -48,
    intensity: 0.94,
  });
  b.addFx('spark', 'Apron spark fountains', 105, 12, {
    color: '#ffd27a',
    pattern: 'cone',
    count: 8,
    y: 0.97,
    depth: 0.14,
    mount: 'curvedArc' as FxMount,
    intensity: 0.92,
  });
  const laserFin = b.addFx('laser', 'Finale crimson vortex', 105, 15, {
    color: '#ff1e42',
    pattern: 'vortex',
    count: 16,
    rays: 18,
    opening: 0.92,
    divergence: 0.25,
    chopRate: 12,
    intensity: 1.0,
  });

  const times = [0, 15, 30, 45, 75, 90, 105];
  const names = ['Intro · Sub Drone', 'Verse · Acid Scan', 'Build · Snare Roll', 'Drop · Pyro + Thunder', 'Breakdown · Deep Space', 'Rise · Chopped Matrix', 'Finale · Extinction'];
  const pals: Colors[] = [
    ['#6c1bff', '#00f0ff', '#ff2994'],
    ['#00ff87', '#00c8ff', '#a8ff00'],
    ['#ff3c00', '#ffaa00', '#ffffff'],
    ['#ff1e2e', '#ff8c00', '#00ffcc'],
    ['#2b1e8f', '#8e2eff', '#00b7ff'],
    ['#ff0099', '#7b00ff', '#ffffff'],
    ['#ff1938', '#ff9900', '#ffffff'],
  ];

  const cues: Cue[] = names.map((name, i) => {
    const pal = pals[i];
    const peak = i === 3 || i === 6;
    const build = i === 2 || i === 5;
    return makeCue(b.id, i, name, times[i], [0, 1.5, 0.8, 0.1, 2.5, 0.8, 0.12][i], headlineNotes.rr_bass_arch, [
      makeLayer(`${b.id}-c${i}-l1`, 'Curved arch MegaPointes', 'truss', pal, {
        effect: peak ? 'flyout' : 'matrixScan',
        movement: peak ? 'canopy' : 'zipper',
        zoom: peak ? 1.8 : 4.2,
        level: 0.98,
        speed: peak ? 2.1 : 1.2,
        travel: 0.95,
      }),
      makeLayer(`${b.id}-c${i}-l2`, 'Color STRIKE M thunder strobes', 'wings', [pal[1], '#ffffff', pal[0]], {
        effect: peak ? 'thunder' : build ? 'strobe' : 'blocks',
        movement: 'wavefront',
        level: peak ? 1.0 : build ? 0.9 : 0.55,
        signal: 'kickOnset',
        ...(peak ? { strobe: strobeSpec('thunder', 20, 0.25, 1) } : build ? { strobe: strobeSpec('strobe', 15, 0.2, 1) } : {}),
      }),
      makeLayer(`${b.id}-c${i}-l3`, 'Tetra2 pixel tilt bars', 'rim', [pal[2], pal[0], pal[1]], {
        effect: 'tiltChase',
        movement: 'wavefront',
        zoom: 5.5,
        level: 0.9,
        speed: 1.6,
      }),
      makeLayer(`${b.id}-c${i}-l4`, 'Floor Cobra aerial cannons', 'floor', [pal[0], pal[2], pal[1]], {
        effect: peak ? 'flyout' : 'fan',
        movement: peak ? 'diamond' : 'rake',
        zoom: 0.7,
        level: i === 4 ? 0.42 : 0.96,
        panSpin: peak ? 0.4 : 0,
      }),
      makeLayer(`${b.id}-c${i}-l5`, 'Molefay 4-Lite blinders', 'ambient', ['#ffb86b', '#ffe6c2', '#ffffff'], {
        effect: 'tungsten',
        movement: 'hold',
        level: peak ? 0.86 : 0.12,
        signal: 'kickOnset',
      }),
    ]);
  });

  return validateShow({
    format: 'open-ambilight/6',
    name: headlineTemplates.rr_bass_arch,
    fixtures: autoPatch(b.fixtures),
    set: b.set,
    wallSurfaces: b.wallSurfaces,
    effects: b.effects,
    projection: b.projection('canopy', 16, 'grid', [laserMat.id, laserFin.id]),
    venue,
    scenic: true,
    master: 0.92,
    bpm: b.bpm,
    duration: b.duration,
    cues,
    levels: { truss: 1, wings: 1, center: 1, floor: 1, rim: 1, ambient: 1 },
  });
}

// =============================================================================
// 3. Red Rocks · Sandstone Jam & Blinders (Goose / Billy Strings / GRiZ Golden Hour)
// =============================================================================
function buildRrSandstoneJam(): Show {
  // Golden hour sunset bathing Red Rocks sandstone, ZERO rear LED wall!
  const venue: Venue = { width: 34, height: 14, depth: 20, backdrop: 'rock', sky: 'golden', twilight: 0.72 };
  const b = new RigBuilder('rr_sandstone_jam', venue, 112);
  const { width: w, height: h, depth: d } = venue;

  // Overhead Ayrton Rivale Profile 42ch on curved & front trusses
  const frontRivales = Array.from({ length: 8 }, (_, i) => {
    const x = 0.16 + 0.68 * (i / 7);
    return b.addFixture('rivale-42', 'truss', `Front Rivale ${i + 1}`, x, 0.14, 0.26, {
      pan: (0.5 - x) * 70,
      tilt: -22,
      zoom: 16,
      gobo: 'petals',
      focus: 'Band key & breakup',
      watts: 700,
    });
  });
  const archRivales = Array.from({ length: 8 }, (_, i) => {
    const u = i / 7;
    const theta = (u - 0.5) * Math.PI * 0.62;
    const x = 0.5 + 0.34 * Math.sin(theta);
    const depth = 0.64 - 0.16 * Math.cos(theta);
    return b.addFixture('rivale-42', 'truss', `Arch Rivale ${i + 1}`, x, 0.18, depth, {
      pan: -theta * 58,
      tilt: 24,
      zoom: 8,
      gobo: 'bars',
      focus: 'Aerial fan',
      watts: 700,
    });
  });

  // 14 Robe Spiider 49ch honeycomb washes on mid & rear pipes
  const midSpiiders = Array.from({ length: 14 }, (_, i) => {
    const x = 0.12 + 0.76 * (i / 13);
    return b.addFixture('robe-spiider-49', 'wings', `Overhead Spiider ${i + 1}`, x, 0.22, 0.56, {
      pan: (0.5 - x) * 65,
      tilt: 18,
      zoom: 24,
      focus: 'Honeycomb wash',
      watts: 660,
    });
  });

  // 12 Martin MAC Aura PXL 33ch on 6 vertical floor pipes
  const floorPipes: Fixture[][] = [];
  for (let p = 0; p < 6; p++) {
    const x = 0.16 + 0.68 * (p / 5);
    const pair = [0, 1].map((tier) =>
      b.addFixture('mac-aura-pxl-33', 'rim', `Pipe ${p + 1} Aura PXL ${tier + 1}`, x, 0.52 + tier * 0.22, 0.78, {
        pan: (0.5 - x) * 50,
        tilt: -14 + tier * 18,
        zoom: 18,
        focus: 'Upstage pipe aura',
        watts: 500,
      }),
    );
    floorPipes.push(pair);
  }

  // 10 Portman P1 7ch hexagonal retro tungsten scenic lamps in an upstage arc
  const portmans = Array.from({ length: 10 }, (_, i) => {
    const u = i / 9;
    const theta = (u - 0.5) * Math.PI * 0.68;
    const x = 0.5 + 0.35 * Math.sin(theta);
    const y = 0.42 + 0.14 * (1 - Math.cos(theta));
    return b.addFixture('portman-p1-7', 'center', `Portman P1 ${i + 1}`, x, y, 0.82, {
      width: 0.032,
      height: 0.032,
      tilt: 12,
      zoom: 48,
      focus: 'Retro tungsten scenic glow',
      watts: 1610,
    });
  });

  // 12 Robe Spiider 49ch floor sandstone uplights bathing Ship & Creation Rock
  const rockUplights = Array.from({ length: 12 }, (_, i) => {
    const side = i < 6 ? -1 : 1;
    const k = i % 6;
    const x = side < 0 ? 0.04 + k * 0.045 : 0.96 - k * 0.045;
    return b.addFixture('robe-spiider-49', 'floor', `Canyon Uplight ${i + 1}`, x, 0.93, 0.3 + k * 0.12, {
      pan: side * -48,
      tilt: -62,
      zoom: 38,
      focus: 'Ship & Creation Rock sandstone',
      watts: 660,
    });
  });

  // 8 Molefay 8-Lite warm tungsten blinders
  const molefays = Array.from({ length: 8 }, (_, i) =>
    b.addFixture('molefay-8lite-8', 'ambient', `Molefay 8-Lite ${i + 1}`, 0.14 + 0.72 * (i / 7), 0.12, 0.16, {
      width: 0.036,
      height: 0.022,
      tilt: 54,
      zoom: 56,
      focus: 'Crowd tungsten swell',
      watts: 5200,
    }),
  );

  // Set geometry (NO LED WALL!)
  b.addPiece('truss', 'Front FOH key & blinder truss', { x: w / 2, y: h * 0.88, z: d * 0.2, width: 25, height: 0.4, depth: 0.4 }, [...frontRivales, ...molefays]);
  b.addPiece('truss', 'Mid honeycomb wash truss', { x: w / 2, y: h * 0.8, z: d * 0.56, width: 26, height: 0.4, depth: 0.4 }, midSpiiders);
  b.addPiece('arcTruss', 'Upstage curved profile & Portman arc', { x: w / 2, y: h * 0.76, z: d * 0.72, width: 24, height: 0.42, depth: 4.0 }, archRivales);
  floorPipes.forEach((pair, p) => {
    const x = (0.16 + 0.68 * (p / 5)) * w;
    b.addPiece('cylinder', `Upstage pipe ${p + 1}`, { x, y: 3.4, z: d * 0.78, width: 0.14, height: 6.8, depth: 0.14, color: '#6b758a' }, pair);
  });
  b.addPiece('box', 'Band drum & keys riser', { x: w / 2, y: 0.35, z: d * 0.58, width: 10.5, height: 0.7, depth: 3.6, color: '#38302c' });

  // Subtle organic canyon haze only (no lasers/pyro!)
  b.addFx('haze', 'Warm golden canyon air', 0, 120, { intensity: 0.36, volume: 0.62, color: '#ffc98b', count: 3 });

  const times = [0, 15, 30, 45, 75, 90, 105];
  const names = ['Intro · Golden Hour', 'Verse · Canyon Sunset', 'Build · Warm Swell', 'Peak · Tungsten Blinders', 'Jam · Indigo Sandstone', 'Rise · Amber Fan', 'Encore · Full Canyon'];
  const pals: Colors[] = [
    ['#ff9442', '#ffd18a', '#3d7eff'],
    ['#ff6a33', '#d948ff', '#ffd699'],
    ['#00c2d1', '#ff8c3a', '#ffe8bd'],
    ['#ff9d3b', '#ffe0a8', '#ffffff'],
    ['#2a3cff', '#a033ff', '#ff6495'],
    ['#ff4f5a', '#ffaa38', '#44e5ff'],
    ['#ff8829', '#42b8ff', '#fff0cf'],
  ];

  const cues: Cue[] = names.map((name, i) => {
    const pal = pals[i];
    const peak = i === 3 || i === 6;
    const cueTwilights = [0.92, 0.72, 0.52, 0.34, 0.16, 0.08, 0.02];
    return {
      ...makeCue(b.id, i, name, times[i], [0, 3, 2, 0.6, 4, 2, 0.8][i], headlineNotes.rr_sandstone_jam, [
      makeLayer(`${b.id}-c${i}-l1`, 'Rivale curved aerials & breakup', 'truss', pal, {
        effect: peak ? 'fan' : 'mirror',
        movement: peak ? 'canopy' : i === 4 ? 'pendulum' : 'wave',
        zoom: peak ? 6 : 15,
        gobo: peak ? 'open' : i % 2 === 0 ? 'petals' : 'bars',
        level: 0.92,
        speed: 0.65,
      }),
      makeLayer(`${b.id}-c${i}-l2`, 'Spiider honeycomb washes', 'wings', [pal[1], pal[0], pal[2]], {
        effect: 'aurora',
        movement: 'wave',
        zoom: 26,
        level: 0.84,
        speed: 0.55,
      }),
      makeLayer(`${b.id}-c${i}-l3`, 'Portman P1 retro tungsten arc', 'center', ['#ff9e44', '#ffd89e', '#fff4df'], {
        effect: 'tungsten',
        movement: 'hold',
        level: peak ? 0.96 : i === 4 ? 0.34 : 0.72,
        signal: 'overall',
        amount: 0.35,
      }),
      makeLayer(`${b.id}-c${i}-l4`, 'Pipe MAC Aura PXL crosslight', 'rim', [pal[2], pal[1], pal[0]], {
        effect: 'sweep',
        movement: 'rake',
        zoom: 16,
        level: 0.8,
        signal: 'snareOnset',
      }),
      makeLayer(`${b.id}-c${i}-l5`, 'Exposed sandstone rock wash', 'floor', [pal[0], '#ff6830', pal[2]], {
        effect: 'aurora',
        movement: 'hold',
        zoom: 38,
        level: 0.94,
        signal: 'overall',
      }),
      makeLayer(`${b.id}-c${i}-l6`, 'Molefay 8-Lite crowd blinders', 'ambient', ['#ffaa52', '#ffe0b2', '#fff7e6'], {
        effect: 'tungsten',
        movement: 'hold',
        level: peak ? 0.94 : i === 2 || i === 5 ? 0.52 : 0.16,
        signal: peak ? 'kickOnset' : 'off',
      }),
    ]),
      twilight: cueTwilights[i],
    };
  });

  return validateShow({
    format: 'open-ambilight/6',
    name: headlineTemplates.rr_sandstone_jam,
    fixtures: autoPatch(b.fixtures),
    set: b.set,
    wallSurfaces: [], // Authentic zero-LED-wall open Red Rocks canyon!
    effects: b.effects,
    venue,
    scenic: true,
    master: 0.9,
    bpm: b.bpm,
    duration: b.duration,
    cues,
    levels: { truss: 1, wings: 1, center: 1, floor: 1, rim: 1, ambient: 1 },
  });
}

// =============================================================================
// 4. Arena · Kinetic Robotic Pods (Justice Hyperdrama / Phish Chris Kuroda)
// =============================================================================
function buildArenaKinetic(): Show {
  const venue: Venue = { width: 36, height: 16, depth: 22, backdrop: 'stage', sky: 'night' };
  const b = new RigBuilder('arena_kinetic', venue, 122);
  const { width: w, height: h, depth: d } = venue;

  // 6 Motorized Kinetic Truss Pods, each carrying 4 MegaPointes + 2 Atomic 3000 LEDs + 1 attached LED Face!
  const podIds: string[] = [];
  for (let p = 0; p < 6; p++) {
    const podId = `arena_kinetic-pod-${p + 1}`;
    podIds.push(podId);
    const u = p / 5;
    const cx = 0.15 + 0.7 * u;
    const cz = 0.34 + (p % 2) * 0.22;
    const cyNorm = 0.2;
    const podFixtures: Fixture[] = [];

    for (let k = 0; k < 4; k++) {
      const fx = cx + (k - 1.5) * 0.028;
      podFixtures.push(
        b.addFixture('robe-megapointe-39', 'truss', `Pod ${p + 1} MegaPointe ${k + 1}`, fx, cyNorm, cz, {
          pan: (0.5 - fx) * 60,
          tilt: 16,
          zoom: 3.2,
          focus: 'Kinetic pod beam',
          watts: 470,
        }),
      );
    }
    for (let k = 0; k < 2; k++) {
      const fx = cx + (k - 0.5) * 0.045;
      podFixtures.push(
        b.addFixture('atomic-3000-led-14', 'center', `Pod ${p + 1} Atomic 3000 ${k + 1}`, fx, cyNorm + 0.01, cz - 0.02, {
          width: 0.02,
          height: 0.018,
          tilt: 28,
          focus: 'Xenon strobe + RGB aura',
          watts: 1100,
        }),
      );
    }

    const kineticCfg: KineticConfig = {
      motion: 'wave',
      liftRange: 1.4,
      tiltRange: 16,
      speed: 0.5,
      phase: p / 6,
      maxHoistSpeed: 1.2,
      simulatedOnly: true,
    };
    b.addPiece(
      'truss',
      `Motorized Pod ${p + 1}`,
      {
        x: cx * w,
        y: (1 - cyNorm) * h + 0.45,
        z: cz * d,
        width: 4.5,
        height: 0.42,
        depth: 0.85,
        color: '#b8c4db',
        kinetic: kineticCfg,
      },
      podFixtures,
      podId,
    );

    // Attached LED Pod Face moving in 3D lockstep with the kinetic hoist pod!
    b.addWall({
      name: `Kinetic Pod ${p + 1} LED Face`,
      shape: 'flat',
      role: 'accent',
      x: cx * w,
      y: (1 - cyNorm) * h + 0.45,
      z: cz * d - 0.46,
      width: 4.4,
      height: 0.95,
      depth: 0.1,
      transparency: 0,
      brightness: 1.85,
      parentPieceId: podId,
      pattern: 'monolith',
    });
  }

  // Flanking IMAG screens
  for (const side of [-1, 1]) {
    b.addWall({
      name: `Arena IMAG ${side < 0 ? 'Left' : 'Right'}`,
      shape: 'flat',
      role: 'imag',
      x: side < 0 ? 3.8 : w - 3.8,
      y: 7.4,
      z: d * 0.62,
      width: 4.8,
      height: 7.2,
      depth: 0.16,
      yaw: -side * 16,
      transparency: 0,
      brightness: 1.0,
      pattern: 'imag',
    });
  }

  // Static mothergrid + side ladders + X5 Bar apron + Cobra floor monolith
  const leftJdc = Array.from({ length: 6 }, (_, i) =>
    b.addFixture('jdc1-normal-23', 'wings', `Ladder L JDC1 ${i + 1}`, 0.08, 0.22 + i * 0.11, 0.45, {
      width: 0.02,
      height: 0.015,
      pan: 52,
      tilt: 18,
      watts: 1200,
    }),
  );
  const rightJdc = Array.from({ length: 6 }, (_, i) =>
    b.addFixture('jdc1-normal-23', 'wings', `Ladder R JDC1 ${i + 1}`, 0.92, 0.22 + i * 0.11, 0.45, {
      width: 0.02,
      height: 0.015,
      pan: -52,
      tilt: 18,
      watts: 1200,
    }),
  );
  for (let i = 0; i < 16; i++) {
    const x = 0.12 + 0.76 * (i / 15);
    b.addFixture('x5-bar-1000-88', 'rim', `Apron X5 Bar ${i + 1}`, x, 0.94, i % 2 === 0 ? 0.18 : 0.76, {
      width: 0.044,
      height: 0.011,
      tilt: -42,
      zoom: 5.5,
      watts: 750,
    });
  }
  for (let i = 0; i < 8; i++) {
    const x = 0.2 + 0.6 * (i / 7);
    b.addFixture('ayrton-cobra-39', 'floor', `Monolith Cobra ${i + 1}`, x, 0.95, 0.84, {
      pan: (0.5 - x) * 80,
      tilt: -38,
      zoom: 0.65,
      watts: 420,
    });
  }

  b.addPiece('truss', 'Static Arena Mothergrid', { x: w / 2, y: h - 0.55, z: d * 0.45, width: 30, height: 0.5, depth: 0.5, color: '#6b7488' });
  b.addPiece('ladder', 'Stage-left JDC1 torm', { x: w * 0.08, y: h * 0.52, z: d * 0.45, width: 0.72, height: 9.2, depth: 0.36 }, leftJdc);
  b.addPiece('ladder', 'Stage-right JDC1 torm', { x: w * 0.92, y: h * 0.52, z: d * 0.45, width: 0.72, height: 9.2, depth: 0.36 }, rightJdc);
  b.addPiece('box', 'Brutalist Synth Monolith Deck', { x: w / 2, y: 0.65, z: d * 0.52, width: 9.2, height: 1.3, depth: 3.4, color: '#1b1d26' });

  b.addFx('haze', 'Dense arena architectural haze', 0, 120, { intensity: 0.62, volume: 0.85, color: '#d4deff', count: 5 });

  // Per-cue 3D Kinetic Hoist Choreography across all 6 motorized truss pods!
  const kineticCues: Array<Record<string, KineticPose>> = [
    // 0: Flat Cathedral Ceiling
    Object.fromEntries(podIds.map((id) => [id, { liftY: 0, pitch: 0, roll: 0 }])),
    // 1: V-Chevron Descent
    Object.fromEntries(podIds.map((id, i) => [id, { liftY: -Math.abs(i - 2.5) * 1.15, pitch: 18, roll: (i < 3 ? 1 : -1) * 18 }])),
    // 2: Staggered Robotic Wave
    Object.fromEntries(podIds.map((id, i) => [id, { liftY: (i % 2 === 0 ? 1.1 : -2.6), pitch: i % 2 === 0 ? -22 : 26, roll: (i - 2.5) * 6 }])),
    // 3: Brutalist Split-Open Cathedral Drop (dramatic dramatic wings + deep center drop!)
    Object.fromEntries(podIds.map((id, i) => [id, { liftY: i === 2 || i === 3 ? -3.4 : 0.8, slideX: (i < 3 ? -1.4 : 1.4), pitch: 32, roll: (i < 3 ? -26 : 26) }])),
    // 4: Low Intimate Hover Canopy
    Object.fromEntries(podIds.map((id) => [id, { liftY: -4.2, pitch: 8, roll: 0 }])),
    // 5: Inverted Arch Rise
    Object.fromEntries(podIds.map((id, i) => [id, { liftY: -((2.5 - Math.abs(i - 2.5)) * 1.35) || 0, pitch: -24, roll: (i < 3 ? -16 : 16) }])),
    // 6: Full Symphony Diamond
    Object.fromEntries(podIds.map((id, i) => [id, { liftY: -Math.abs(i - 2.5) * 0.9, pitch: 24, roll: (i < 3 ? 22 : -22) }])),
  ];

  const times = [0, 15, 30, 45, 75, 90, 105];
  const names = ['Intro · Flat Ceiling', 'Verse · V-Chevron', 'Build · Staggered Wave', 'Drop · Split Cathedral', 'Breakdown · Low Hover', 'Rise · Inverted Arch', 'Finale · Robotic Symphony'];
  const pals: Colors[] = [
    ['#ffae42', '#fff4de', '#ff5924'],
    ['#ffe0a3', '#ffffff', '#7ba4ff'],
    ['#ff2e4c', '#ff9838', '#ffffff'],
    ['#ffffff', '#ffbe55', '#2a7bff'],
    ['#1d3580', '#7098ff', '#ffe2b8'],
    ['#ff4824', '#ffae38', '#ffffff'],
    ['#fff3d6', '#38a8ff', '#ff5524'],
  ];

  const cues: Cue[] = names.map((name, i) => {
    const pal = pals[i];
    const peak = i === 3 || i === 6;
    const build = i === 2 || i === 5;
    return makeCue(
      b.id,
      i,
      name,
      times[i],
      [0, 3.5, 2.5, 1.4, 4.0, 2.5, 1.8][i],
      headlineNotes.arena_kinetic,
      [
        makeLayer(`${b.id}-c${i}-l1`, 'Kinetic Pod MegaPointe curtains', 'truss', pal, {
          effect: peak ? 'flyout' : 'curtain',
          movement: peak ? 'canopy' : 'wavefront',
          zoom: peak ? 2.0 : 4.5,
          level: 0.98,
          speed: peak ? 1.5 : 0.8,
        }),
        makeLayer(`${b.id}-c${i}-l2`, 'Pod Atomic 3000 xenon + aura', 'center', ['#ffffff', pal[0], pal[2]], {
          effect: peak ? 'thunder' : build ? 'strobe' : 'blocks',
          movement: 'hold',
          level: peak ? 0.98 : build ? 0.85 : 0.32,
          signal: 'kickOnset',
          ...(peak ? { strobe: strobeSpec('thunder', 16, 0.24, 1) } : build ? { strobe: strobeSpec('strobe', 12, 0.2, 0.9) } : {}),
        }),
        makeLayer(`${b.id}-c${i}-l3`, 'Apron X5 Bar architectural sweep', 'rim', [pal[1], pal[0], pal[2]], {
          effect: 'tiltChase',
          movement: 'wavefront',
          zoom: 5.5,
          level: 0.9,
          speed: 1.2,
        }),
        makeLayer(`${b.id}-c${i}-l4`, 'Torm JDC1 crosswash', 'wings', [pal[2], pal[0], pal[1]], {
          effect: 'mirror',
          movement: 'hold',
          level: peak ? 0.88 : 0.56,
          signal: 'snareOnset',
        }),
        makeLayer(`${b.id}-c${i}-l5`, 'Upstage Cobra razor pillars', 'floor', [pal[0], '#ffffff', pal[1]], {
          effect: peak ? 'matrixScan' : 'fan',
          movement: peak ? 'diamond' : 'rake',
          zoom: 0.65,
          level: 0.94,
        }),
      ],
      kineticCues[i],
    );
  });

  return validateShow({
    format: 'open-ambilight/6',
    name: headlineTemplates.arena_kinetic,
    fixtures: autoPatch(b.fixtures),
    set: b.set,
    wallSurfaces: b.wallSurfaces,
    effects: b.effects,
    venue,
    scenic: true,
    master: 0.9,
    bpm: b.bpm,
    duration: b.duration,
    cues,
    levels: { truss: 1, wings: 1, center: 1, floor: 1, rim: 1, ambient: 1 },
  });
}

// =============================================================================
// 5. Festival · Halo Ring + HOLO Mesh (Tame Impala / Eric Prydz HOLO / Anyma)
// =============================================================================
function buildFestivalHaloHolo(): Show {
  const venue: Venue = { width: 42, height: 17, depth: 26, backdrop: 'rock', sky: 'dusk', twilight: 0.22 };
  const b = new RigBuilder('festival_halo_holo', venue, 126);
  const { width: w, height: h, depth: d } = venue;

  // 24 Ayrton Cobra 0.6° laser-phosphor beams hung around the motorized circular Halo Ring Truss!
  const haloId = 'festival_halo_holo-halo-ring';
  const haloCobras = Array.from({ length: 24 }, (_, i) => {
    const a = (i * Math.PI * 2) / 24;
    const x = 0.5 + 0.165 * Math.cos(a);
    const depth = 0.48 + 0.24 * Math.sin(a);
    return b.addFixture('ayrton-cobra-39', 'truss', `Halo Cobra ${i + 1}`, x, 0.22, depth, {
      pan: ((a * 180) / Math.PI) % 180 - 90,
      tilt: 14,
      zoom: 0.65,
      focus: 'Orbital Halo ring beam',
      watts: 420,
    });
  });

  b.addPiece(
    'ringTruss',
    'Motorized Circular Halo Ring',
    {
      x: w / 2,
      y: h * 0.78,
      z: d * 0.48,
      width: 13.8,
      height: 0.52,
      depth: 13.8,
      color: '#cfdcf5',
      kinetic: {
        motion: 'orbit',
        liftRange: 1.6,
        tiltRange: 20,
        speed: 0.65,
        phase: 0,
        maxHoistSpeed: 1.0,
        simulatedOnly: true,
      },
    },
    haloCobras,
    haloId,
  );

  // 16 Astera Titan Tube FP1 48ch outlining the upstage polygonal portal sculpture
  const portalTubes = Array.from({ length: 16 }, (_, i) => {
    const a = (i * Math.PI * 2) / 16;
    const x = 0.5 + 0.16 * Math.cos(a);
    const y = 0.48 + 0.28 * Math.sin(a);
    let rot = Math.round(((a + Math.PI / 2) * 180) / Math.PI) % 360;
    if (rot > 180) rot -= 360;
    return b.addFixture('astera-titan-48', 'center', `Portal Titan Tube ${i + 1}`, x, y, 0.84, {
      width: 0.042,
      height: 0.009,
      rotation: rot,
      watts: 72,
    });
  });
  b.addPiece('polyFrame', 'Upstage Polygonal Portal Frame', {
    x: w / 2,
    y: 8.6,
    z: d * 0.84,
    width: 13.5,
    height: 9.8,
    depth: 0.36,
    color: '#d4e2ff',
  }, portalTubes);

  // Flanking Color STRIKE M vertical ladders + deck JDC1 SPix + upstage Tetra2
  const leftStrikes = Array.from({ length: 6 }, (_, i) =>
    b.addFixture('color-strike-m-74', 'wings', `Tower L Strike ${i + 1}`, 0.09, 0.22 + i * 0.11, 0.42, {
      width: 0.022,
      height: 0.016,
      pan: 46,
      tilt: 16,
      watts: 1180,
    }),
  );
  const rightStrikes = Array.from({ length: 6 }, (_, i) =>
    b.addFixture('color-strike-m-74', 'wings', `Tower R Strike ${i + 1}`, 0.91, 0.22 + i * 0.11, 0.42, {
      width: 0.022,
      height: 0.016,
      pan: -46,
      tilt: 16,
      watts: 1180,
    }),
  );
  for (let i = 0; i < 12; i++) {
    const x = 0.16 + 0.68 * (i / 11);
    b.addFixture('jdc1-spix-68', 'floor', `Deck JDC1 SPix ${i + 1}`, x, 0.95, 0.22, {
      width: 0.02,
      height: 0.014,
      tilt: -44,
      watts: 1200,
    });
  }
  for (let i = 0; i < 8; i++) {
    const x = 0.2 + 0.6 * (i / 7);
    b.addFixture('robe-tetra2-92', 'rim', `Backline Tetra2 ${i + 1}`, x, 0.16, 0.78, {
      width: 0.048,
      height: 0.011,
      tilt: 38,
      zoom: 6,
      watts: 670,
    });
  }

  b.addPiece('ladder', 'Left festival tower', { x: w * 0.09, y: h * 0.54, z: d * 0.42, width: 0.8, height: 10.2, depth: 0.4 }, leftStrikes);
  b.addPiece('ladder', 'Right festival tower', { x: w * 0.91, y: h * 0.54, z: d * 0.42, width: 0.8, height: 10.2, depth: 0.4 }, rightStrikes);
  b.addPiece('box', 'Center HOLO Performance Plinth', { x: w / 2, y: 0.75, z: d * 0.52, width: 7.2, height: 1.5, depth: 3.8, color: '#1a1e2e' });

  // Multi-layer Holographic LED architecture: 80% Transparent HOLO Gauze + Arched Portal + Flanking Totems
  b.addWall({
    name: 'HOLO 80% Transparent Holographic Gauze',
    shape: 'flat',
    role: 'program',
    x: w / 2,
    y: 7.4,
    z: d * 0.34,
    width: 24,
    height: 9.6,
    depth: 0.08,
    transparency: 0.8,
    brightness: 1.65,
    pattern: 'monolith',
  });
  b.addWall({
    name: 'Upstage Arched Portal Mesh',
    shape: 'portal',
    role: 'accent',
    x: w / 2,
    y: 7.2,
    z: d * 0.82,
    width: 13.0,
    height: 9.4,
    depth: 0.14,
    transparency: 0.35,
    brightness: 1.4,
    pattern: 'radial',
  });
  for (const side of [-1, 1]) {
    b.addWall({
      name: `LED Totem ${side < 0 ? 'Left' : 'Right'}`,
      shape: 'totem',
      role: 'accent',
      x: side < 0 ? 7.2 : w - 7.2,
      y: 6.2,
      z: d * 0.66,
      width: 2.4,
      height: 9.2,
      depth: 0.18,
      yaw: -side * 14,
      transparency: 0,
      brightness: 1.25,
      pattern: 'prism',
    });
  }

  // 360° Ring Laser Array + Vertical Laser Curtain + Low Fog + Haze
  b.addFx('haze', 'Festival holographic mist', 0, 120, { intensity: 0.58, volume: 0.86, color: '#9ed2ff', count: 5 });
  b.addFx('fog', 'Low-lying stage floor cloud', 0, 120, { intensity: 0.44, volume: 0.72, color: '#b4d4ff', y: 0.94, depth: 0.52, count: 4 });
  const ringLaser1 = b.addFx('laser', 'Halo 360° laser ring', 15, 30, {
    color: '#2cf5ff',
    pattern: 'curtain',
    count: 12,
    rays: 16,
    opening: 0.85,
    divergence: 0.32,
    intensity: 0.94,
  });
  const ringLaser2 = b.addFx('laser', 'HOLO drop vortex & chopper', 45, 35, {
    color: '#d43cff',
    pattern: 'vortex',
    count: 12,
    rays: 18,
    opening: 0.92,
    spectrum: 0.75,
    divergence: 0.28,
    chopRate: 6,
    intensity: 0.98,
  });
  const ringLaser3 = b.addFx('laser', 'Finale celestial ring curtain', 105, 15, {
    color: '#ff9642',
    pattern: 'prismFan',
    count: 12,
    rays: 18,
    spectrum: 0.95,
    divergence: 0.35,
    intensity: 1.0,
  });

  // Per-cue Halo Ring kinetic choreography!
  const haloPoses: KineticPose[] = [
    { liftY: 0.6, pitch: 0, roll: 0 },
    { liftY: -0.8, pitch: 18, roll: -12 },
    { liftY: -2.2, pitch: 28, roll: 14 },
    { liftY: -3.2, pitch: 34, roll: -18 },
    { liftY: -1.4, pitch: 12, roll: 24 },
    { liftY: -2.6, pitch: -24, roll: -16 },
    { liftY: -1.8, pitch: 26, roll: 18 },
  ];

  const times = [0, 15, 30, 45, 75, 90, 105];
  const names = ['Intro · HOLO Awakening', 'Verse · Halo Tilt', 'Build · Portal Pulse', 'Drop · 360° Orbital Vortex', 'Breakdown · Celestial Gauze', 'Rise · Continuous Spin', 'Finale · Supernova'];
  const pals: Colors[] = [
    ['#1d6bff', '#2cf5ff', '#b2f2ff'],
    ['#6f2bff', '#00e5ff', '#ff54c8'],
    ['#ff3c88', '#ff9d3b', '#ffffff'],
    ['#00f5d4', '#b517ff', '#ffffff'],
    ['#1b35a8', '#52b6ff', '#ffd6a5'],
    ['#ff5e3a', '#d42eff', '#00f0ff'],
    ['#2ef2ff', '#ff8238', '#ffffff'],
  ];

  const cues: Cue[] = names.map((name, i) => {
    const pal = pals[i];
    const peak = i === 3 || i === 6;
    const build = i === 2 || i === 5;
    return makeCue(
      b.id,
      i,
      name,
      times[i],
      [0, 3.2, 2.0, 0.25, 3.5, 2.0, 0.35][i],
      headlineNotes.festival_halo_holo,
      [
        makeLayer(`${b.id}-c${i}-l1`, 'Halo Ring Cobra 360° orbital beams', 'truss', pal, {
          effect: peak ? 'flyout' : 'fan',
          movement: peak ? 'corkscrew' : 'circle',
          zoom: 0.65,
          level: 0.98,
          speed: peak ? 1.6 : 0.85,
          panSpin: peak || build ? 0.45 : 0.14,
          tiltSpin: i === 5 ? 0.28 : 0,
        }),
        makeLayer(`${b.id}-c${i}-l2`, 'Portal Astera Titan Tube chases', 'center', [pal[1], pal[2], pal[0]], {
          effect: 'pixels',
          movement: 'hold',
          level: 0.96,
          speed: peak ? 1.8 : 1.0,
          signal: 'treble',
        }),
        makeLayer(`${b.id}-c${i}-l3`, 'Tower Color STRIKE M strobes', 'wings', [pal[2], pal[0], pal[1]], {
          effect: peak ? 'thunder' : build ? 'strobe' : 'mirror',
          movement: 'wavefront',
          level: peak ? 0.96 : build ? 0.86 : 0.5,
          signal: 'kickOnset',
          ...(peak ? { strobe: strobeSpec('thunder', 16, 0.25, 1) } : build ? { strobe: strobeSpec('strobe', 12, 0.22, 0.9) } : {}),
        }),
        makeLayer(`${b.id}-c${i}-l4`, 'Deck JDC1 SPix uplight surge', 'floor', [pal[0], pal[1], '#ffffff'], {
          effect: peak ? 'strobe' : 'aurora',
          movement: 'wavefront',
          level: peak ? 0.92 : 0.68,
          ...(peak ? { strobe: strobeSpec('pulse', 10, 0.35, 0.95) } : {}),
        }),
        makeLayer(`${b.id}-c${i}-l5`, 'Backline Tetra2 sky sweep', 'rim', [pal[1], pal[0], pal[2]], {
          effect: 'tiltChase',
          movement: 'wavefront',
          zoom: 6,
          level: 0.86,
        }),
      ],
      { [haloId]: haloPoses[i] },
    );
  });

  return validateShow({
    format: 'open-ambilight/6',
    name: headlineTemplates.festival_halo_holo,
    fixtures: autoPatch(b.fixtures),
    set: b.set,
    wallSurfaces: b.wallSurfaces,
    effects: b.effects,
    projection: b.projection('ring', 12, 'tunnelRing', [ringLaser1.id, ringLaser2.id, ringLaser3.id]),
    venue,
    scenic: true,
    master: 0.92,
    bpm: b.bpm,
    duration: b.duration,
    cues,
    levels: { truss: 1, wings: 1, center: 1, floor: 1, rim: 1, ambient: 1 },
  });
}

export function createHeadlineShow(id: HeadlineRigId): Show {
  switch (id) {
    case 'rr_transparent':
      return buildRrTransparent();
    case 'rr_bass_arch':
      return buildRrBassArch();
    case 'rr_sandstone_jam':
      return buildRrSandstoneJam();
    case 'arena_kinetic':
      return buildArenaKinetic();
    case 'festival_halo_holo':
      return buildFestivalHaloHolo();
  }
}
