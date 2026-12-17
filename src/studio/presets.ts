import type { StageFixture, StageFixtureKind, StageGroupRole, AiShowCueSheet, AppSettings } from '../types';
import { createStagePreset } from '../engine/stageDesigner';
import { CONCERT_PALETTES, CONCERT_PHASERS } from '../engine/concertRig';
import { collections, library } from './harmony';
import { isStudy, rockRoom, studies, touringPlot } from './rockPlots';
import { isVenueStudy, venuePlot, venueTemplates } from './venueStudies';
import { createHeadlineShow, headlineTemplates, isHeadlineRig } from './headlineRigs';
import { autoPatch } from './patch';
import { kinds, uid, validateShow, type Layer, type Fixture, type Show, type Cue, type Colors } from './model';

export const palettes: { name: string; colors: Colors }[] = [
  { name: 'Ultraviolet', colors: ['#267aff', '#a55aff', '#ff4fca'] },
  { name: 'Polar night', colors: ['#205cff', '#24dcff', '#936bff'] },
  { name: 'Blue hour', colors: ['#1ab8ff', '#623fff', '#ff64be'] },
  { name: 'Solar bloom', colors: ['#ff376e', '#ff803e', '#ffc885'] },
  { name: 'Afterglow', colors: ['#6638ff', '#f95eb7', '#ffa46a'] },
  { name: 'Northern lights', colors: ['#24efbd', '#28c4ff', '#8049ff'] },
  ...collections,
  ...library,
  ...CONCERT_PALETTES.map((p) => ({ name: p.name, colors: [p.primary, p.secondary, p.accent] as Colors })),
];
export const templates: Record<string, string> = {
  arena: 'Arena stage',
  strip120: 'Single strip · 120 pixels',
  desk: '5 × 24 desktop',
  theatre: 'School theatre · 36 fixtures',
  ...venueTemplates,
  ...studies,
  ...headlineTemplates,
  amphitheatre: 'Outdoor festival · 400 fixtures',
  winter: 'Holiday house · Winter',
  harvest: 'Holiday house · Halloween',
  four: '4 × 24 desktop',
  dj_booth: 'DJ booth',
  red_rocks_stage: 'Canyon concert',
  classic_house: 'House & garden',
  smart_living_room: 'Living room',
  wall: '200,000 pixel wall',
  blank: 'Empty venue',
};
export function fixture(
  kind: StageFixtureKind,
  group: StageGroupRole,
  x = 0.5,
  y = 0.5,
  depth = 0.5,
  props: Partial<Fixture> = {},
): Fixture {
  const head = kind === 'moving_head';
  const single = head || kind === 'spot';
  return {
    id: uid(),
    name: kinds[kind],
    kind,
    group,
    x,
    y,
    depth,
    width: single ? 0.04 : 0.28,
    height: single ? 0.04 : 0.25,
    rotation: 0,
    enabled: true,
    ledCount: single ? 1 : kind === 'matrix' ? 256 : 24,
    dmxUniverse: 1,
    dmxChannel: 1,
    outputTarget: 'primary',
    profile: head ? 'head' : 'rgb',
    watts: single ? 180 : 24,
    cable: 5,
    circuit: '',
    focus: '',
    pan: 0,
    tilt: 0,
    ...props,
  };
}
export function legacyRig(list: StageFixture[]) {
  return autoPatch(
    list.map((f) =>
      fixture(f.kind, f.group, f.x, f.y, 0.5, {
        id: f.id,
        name: f.name,
        width: f.width,
        height: f.height,
        rotation: f.rotation,
        enabled: f.enabled,
        outputTarget: f.outputTarget,
        ledCount: f.kind === 'moving_head' ? 1 : f.ledCount,
      }),
    ),
  );
}
/** Read only creative settings from Classic. Do not bring credentials or destination addresses into show files. */
export function migrateClassic(saved: Partial<AppSettings>): Show {
  const stage = saved?.stageLayout;
  if (!Array.isArray(stage?.fixtures) || !stage.fixtures.length || stage.fixtures.length > 8192)
    throw Error('No usable Classic stage found. Open a Classic backup with a saved stage.');
  const next = createShow('desk');
  next.name = 'Classic · ' + (stage.presetName || 'Stage');
  next.fixtures = legacyRig(stage.fixtures);
  const config = saved.concertRig;
  const palette = CONCERT_PALETTES.find((p) => p.id === config?.palette);
  if (typeof saved.brightness === 'number') next.master = saved.brightness;
  for (const c of next.cues) {
    const l = c.layers[0];
    if (config && CONCERT_PHASERS.some((p) => p.id === config.phaser)) l.phaser = config.phaser;
    if (config?.customPalette) l.colors = structuredClone(config.customPalette);
    else if (palette) l.colors = [palette.primary, palette.secondary, palette.accent];
  }
  return validateShow(next);
}
function production(outdoor: boolean) {
  const list: Fixture[] = [];
  function row(
    count: number,
    group: StageGroupRole,
    kind: StageFixtureKind,
    y: number,
    z: number,
    tag: string,
    props: (i: number, x: number) => Partial<Fixture>,
    left = 0.055,
    right = 0.945,
  ) {
    for (let i = 0; i < count; i++) {
      const x = left + (right - left) * (count > 1 ? i / (count - 1) : 0.5);
      list.push(
        fixture(kind, group, x, y, z, {
          name: tag + ' ' + (i + 1),
          circuit: tag + ' / ' + (1 + Math.floor(i / 4)),
          ...props(i, x),
        }),
      );
    }
  }
  if (!outdoor) {
    row(12, 'truss', 'spot', 0.09, 0.08, 'FOH', (_, x) => ({
      pan: (0.5 - x) * 90,
      tilt: -36,
      zoom: 23,
      focus: 'Stage wash',
    }));
    row(8, 'wings', 'moving_head', 0.19, 0.51, 'Special', (_, x) => ({
      pan: (0.5 - x) * 82,
      tilt: 24,
      zoom: 14,
    }));
    row(8, 'rim', 'spot', 0.12, 0.9, 'Back', (_, x) => ({ pan: (0.5 - x) * 100, tilt: 30, zoom: 28 }));
    row(8, 'floor', 'strip', 0.97, 0.95, 'Cyc', () => ({ ledCount: 12, width: 0.108, height: 0.014 }));
    return autoPatch(list);
  }
  for (let r = 0; r < 4; r++)
    row(
      24,
      'truss',
      'moving_head',
      0.085 + r * 0.047,
      0.18 + 0.19 * r,
      'Truss ' + (r + 1),
      (i, x) => ({
        pan: (0.5 - x) * 140,
        tilt: 18 + (i % 4) * 5,
        zoom: r % 2 ? 7 : 14,
        focus: 'Aerial fan',
        watts: 480,
      }),
      0.15,
      0.85,
    );
  for (const sign of [-1, 1]) {
    for (let bank = 0; bank < 3; bank++) {
      const x = 0.5 + sign * (0.39 + 0.034 * bank);
      for (let i = 0; i < 8; i++)
        list.push(
          fixture('moving_head', 'wings', x, 0.18 + 0.092 * i, 0.32 + bank * 0.23, {
            name: `Tower ${sign < 0 ? 'L' : 'R'}${bank + 1} / ${i + 1}`,
            pan: -sign * 68,
            tilt: 54,
            zoom: 11,
            watts: 320,
            circuit: 'Tower ' + sign + ' / ' + bank,
          }),
        );
    }
  }
  row(24, 'floor', 'moving_head', 0.938, 0.54, 'Rock wash', (i, x) => ({
    pan: (x - 0.5) * 23,
    tilt: -51,
    zoom: 28,
    gobo: i % 4 === 0 ? 'petals' : 'open',
    watts: 375,
    focus: 'Rock face',
  }));
  row(
    24,
    'floor',
    'moving_head',
    0.96,
    0.28,
    'Floor beam',
    (_, x) => ({ pan: (0.5 - x) * 78, tilt: -22, zoom: 9, watts: 245 }),
    0.12,
    0.88,
  );
  for (let r = 0; r < 8; r++)
    row(
      16,
      'center',
      'matrix',
      0.35 + r * 0.064,
      0.96,
      'Video ' + (r + 1),
      () => ({ width: 0.027, height: 0.059, ledCount: 64, watts: 150 }),
      0.285,
      0.715,
    );
  for (let r = 0; r < 2; r++)
    row(
      24,
      'rim',
      'strip',
      0.3 + r * 0.535,
      0.78,
      'Pixel rail ' + (r + 1),
      () => ({ ledCount: 16, width: 0.029, height: 0.01, watts: 80 }),
      0.15,
      0.85,
    );
  row(32, 'ambient', 'strip', 0.99, 0.075, 'Apron', () => ({
    ledCount: 8,
    width: 0.025,
    height: 0.014,
    watts: 48,
  }));
  return autoPatch(list);
}
export function rig(template: string): Fixture[] {
  if (isHeadlineRig(template)) return createHeadlineShow(template).fixtures;
  if (isVenueStudy(template)) return venuePlot(template, fixture, () => production(true)).fixtures;
  if (isStudy(template))
    return autoPatch(
      touringPlot(template).map((u) => {
        const pixel = u.type !== 'head';
        const batten = u.type === 'batten';
        return fixture(pixel ? 'strip' : 'moving_head', u.role, u.x, u.y, u.z, {
          name: u.label,
          focus: u.focus,
          pan: u.pan,
          tilt: u.tilt,
          zoom: u.zoom,
          circuit: u.label.split(' /')[0] + ' · ' + (1 + Math.floor(u.row / 4)),
          ...(pixel
            ? {
                optic: u.type as 'batten' | 'hybrid',
                ledCount: batten ? 20 : 12,
                width: batten ? 1 / rockRoom.height : 0.017,
                height: batten ? 0.009 : 0.022,
                rotation: batten ? 90 : 0,
              }
            : { gobo: u.focus === 'Breakup' ? ('dots' as const) : ('open' as const) }),
        });
      }),
    );
  if (template === 'strip120')
    return autoPatch([
      fixture('strip', 'center', 0.5, 0.5, 0.5, {
        name: 'Main strip',
        ledCount: 120,
        width: 0.92,
        height: 0.025,
      }),
    ]);
  if (template === 'amphitheatre' || template === 'theatre') return production(template === 'amphitheatre');
  if (template === 'winter' || template === 'harvest') return legacyRig(createStagePreset('classic_house'));
  if (template === 'blank') return [];
  if (template === 'wall')
    return autoPatch(
      Array.from({ length: 20 }, (_, i) =>
        fixture('matrix', 'center', 0.12 + (i % 5) * 0.19, 0.15 + Math.floor(i / 5) * 0.23, 0.8, {
          width: 0.18,
          height: 0.21,
          ledCount: 10000,
          name: `Tile ${i + 1}`,
          circuit: `Row ${1 + Math.floor(i / 5)}`,
          watts: 450,
        }),
      ),
    );
  if (template === 'four')
    return autoPatch(
      Array.from({ length: 4 }, (_, i) =>
        fixture('strip', (['truss', 'wings', 'center', 'floor'] as const)[i], 0.5, 0.2 + i * 0.2, 0.5, {
          name: `Strip ${i + 1}`,
          width: 0.8,
          ledCount: 24,
        }),
      ),
    );
  if (template === 'red_rocks_stage')
    return legacyRig(createStagePreset(template)).map((f) => {
      if (f.kind === 'moving_head') {
        if (f.group === 'truss') {
          f.pan = (0.5 - f.x) * 67;
          f.tilt = -60;
          f.zoom = 22;
          f.gobo = 'petals';
        } else f.tilt = 20;
      }
      return f;
    });
  if (template !== 'arena') return legacyRig(createStagePreset(template));
  const list: Fixture[] = [];
  function add(
    name: string,
    kind: StageFixtureKind,
    g: StageGroupRole,
    x: number,
    y: number,
    z: number,
    p: Partial<Fixture>,
  ) {
    list.push(fixture(kind, g, x, y, z, { name, circuit: `${g[0].toUpperCase()}-${x < 0.5 ? 1 : 2}`, ...p }));
  }
  for (let i = 0; i < 12; i++) {
    const x = 0.071 + 0.078 * i;
    add(`Beam ${i + 1}`, 'moving_head', 'truss', x, 0.102, 0.32, {
      pan: (0.5 - x) * 79 + (i % 2 === 0 ? 8 : -8),
      tilt: 16,
      focus: 'Downstage fan',
    });
  }
  for (const side of [-1, 1]) {
    const tag = side < 0 ? 'L' : 'R';
    for (let i = 0; i < 4; i++)
      add(`Wing ${tag}${i + 1}`, 'moving_head', 'wings', 0.5 + side * 0.45, 0.27 + i * 0.18, 0.51, {
        pan: -side * (i % 2 === 0 ? 51 : 34),
        tilt: 11,
        focus: 'Cross light',
      });
    for (let i = 0; i < 5; i++)
      add(`Blade ${tag}${i + 1}`, 'strip', 'rim', 0.5 + side * (0.16 + 0.058 * i), 0.601, 0.93, {
        width: 0.255 + i * 0.018,
        height: 0.02,
        rotation: 90,
        ledCount: 42,
      });
    for (let i = 0; i < 4; i++)
      add(`Uplight ${tag}${i + 1}`, 'moving_head', 'floor', 0.5 + side * (0.14 + i * 0.088), 0.951, 0.69, {
        pan: side * (i - 1.5) * 20,
        tilt: -8,
        focus: 'Aerial fan',
      });
    for (let i = 0; i < 3; i++)
      add(`Riser ${tag}${i + 1}`, 'strip', 'ambient', 0.5 + side * 0.274, 0.94 + i * 0.027, 0.132, {
        width: 0.378,
        ledCount: 60,
      });
  }
  for (let i = 0; i < 3; i++)
    add(`Halo ${i + 1}`, 'ring', 'center', 0.5, 0.492, 0.89 - i * 0.04, {
      width: 0.237 - i * 0.029,
      height: 0.528 - i * 0.064,
      ledCount: 128 - 16 * i,
    });
  add('Deck fascia', 'strip', 'center', 0.5, 0.898, 0.412, { width: 0.24, ledCount: 64 });
  return autoPatch(list);
}
export function makeLayer(props: Partial<Layer> = {}): Layer {
  return {
    id: uid(),
    name: 'Color wash',
    target: 'all',
    effect: 'wash',
    colors: [...palettes[0].colors],
    level: 0.9,
    speed: 1,
    spread: 0.62,
    enabled: true,
    signal: 'bass',
    amount: 0.45,
    blend: 'normal',
    phaser: 'vocal_ribbons',
    ...props,
  };
}
export function createShow(template = 'arena'): Show {
  if (isHeadlineRig(template)) return createHeadlineShow(template);
  const study = isVenueStudy(template) ? venuePlot(template, fixture, () => production(true)) : undefined;
  const fixtures = study?.fixtures ?? rig(template);
  const present = new Set(fixtures.map((f) => f.group));
  const cues: Cue[] = ['Intro', 'Verse', 'Build', 'Drop', 'Breakdown', 'Rise', 'Finale'].map((name, i) => {
    const pal: Colors = [...palettes[[0, 1, 4, 2, 5, 3, 0][i]].colors];
    const rate = [1, 0.75, 1.4, 1.6, 0.45, 1.35, 1.6][i];
    const layers: Layer[] = [
      makeLayer({
        name: 'Beam sweep',
        target: 'truss',
        colors: [...pal],
        effect: 'sweep',
        level: 0.84,
        speed: rate,
        signal: 'bass',
        amount: 0.65,
        blend: 'screen',
      }),
      makeLayer({
        name: 'Halo pulse',
        target: 'center',
        colors: [pal[1], pal[2], '#d6fbff'],
        effect: 'pulse',
        level: 0.76,
        signal: 'kickOnset',
        blend: 'add',
        amount: 0.85,
      }),
      makeLayer({
        name: 'Pixel chase',
        target: 'rim',
        colors: [pal[0], pal[1], pal[0]],
        effect: 'pixels',
        level: 0.8,
        signal: 'treble',
        blend: 'screen',
        speed: rate * 1.5,
      }),
      makeLayer({
        name: 'Base wash',
        colors: [...pal],
        speed: rate * 0.5,
        level: 0.8,
        amount: 0.38,
        signal: 'overall',
      }),
    ];
    if (template !== 'arena') {
      layers[0].target = 'all';
      layers[0].effect = 'concert';
      layers[0].name = 'Concert motion';
      layers[0].phaser = i % 2 ? 'bpm_chase' : 'vocal_ribbons';
    }
    if (template === 'winter' || template === 'harvest') {
      const festive: Colors[] =
        template === 'winter'
          ? [
              ['#003426', '#ff233b', '#ffdca0'],
              ['#0539bc', '#34e3ff', '#fffef1'],
              ['#340848', '#ffbc37', '#ff445d'],
            ]
          : [
              ['#140331', '#9948ff', '#ff6c08'],
              ['#021807', '#51ff3d', '#b506db'],
              ['#4f0016', '#ff2100', '#ffae26'],
            ];
      layers.forEach((l, j) => {
        l.colors = [...festive[(i + j) % 3]];
        l.speed *= 0.42;
        l.amount *= 0.43;
      });
      layers[0].effect = template === 'winter' ? 'constellation' : 'aurora';
      layers[0].name = template === 'winter' ? 'Starlight' : 'Ghost light';
    }
    if (template === 'theatre') {
      layers[0].effect = 'wash';
      layers[0].name = 'Key light';
      layers[0].target = 'truss';
      layers[0].colors = ['#ffd999', '#fff2d8', '#ffecba'];
      layers[0].signal = 'off';
      layers[1].target = 'wings';
      layers[1].movement = 'hold';
      layers[1].name = 'Specials';
    }
    if (study) {
      const hall = template.startsWith('sydney');
      const arena = template.startsWith('orlando');
      const peak = i === 3 || i === 6;
      const interlude = hall && i === 4;
      layers.length = 0;
      const looks = (['hold', 'pendulum', 'lattice', 'canopy', 'hold', 'wavefront', 'diamond'] as const)[i];
      const lead = arena ? 'center' : 'truss';
      if (present.has(lead)) layers.push(makeLayer({
        name: hall ? 'Pod profiles' : 'Overhead fan', target: lead, colors: [...pal],
        effect: peak ? 'fan' : 'sweep', movement: looks, zoom: peak ? 6 : interlude ? 14 : 17,
        level: hall && !peak ? .74 : .86, speed: rate, travel: hall ? .44 : .8, signal: 'bass',
        ...(hall && !peak ? { amount: .24 } : {}),
      }));
      if (present.has('wings')) layers.push(makeLayer({
        name: arena ? 'Middle echo' : 'Cross light', target: 'wings', colors: [pal[1], pal[2], pal[0]],
        effect: 'mirror', movement: peak ? 'wavefront' : interlude ? 'hold' : 'rake', zoom: 12, level: peak ? 0.85 : 0.43,
        speed: rate * 0.72, signal: 'snareOnset',
      }));
      if (hall || arena) layers.push(makeLayer({
        name: hall ? 'Pod wash' : 'Spot key', target: hall ? 'ambient' : 'truss', colors: ['#ffe8d2', '#ffe5b4', '#fff5ea'],
        effect: 'solid', signal: 'off', movement: 'hold', level: interlude ? .32 : peak ? .38 : hall ? .51 : .64,
      }));
      for (const target of ['floor', 'rim', 'center', 'ambient'] as const) {
        if (!present.has(target) || target === lead || (target === 'ambient' && hall)) continue;
        const pixels = fixtures.some(f => f.group === target && (f.kind === 'strip' || f.kind === 'matrix'));
        layers.push(makeLayer({
          name: { floor: 'Deck', rim: 'Backlight', center: hall ? 'Specials' : 'Video wall', ambient: 'Apron' }[target],
          target, colors: [pal[2], pal[1], pal[0]], level: peak ? 0.85 : 0.52, speed: rate,
          effect: pixels ? 'pixels' : 'wash', movement: peak && !pixels ? 'wave' : 'hold', signal: pixels ? 'treble' : 'kickOnset',
        }));
      }
    } else if (isStudy(template)) {
      const peak = i === 3 || i === 6,
        build = i === 2 || i === 5;
      const path = (['hold', 'pendulum', 'lattice', 'canopy', 'diamond', 'wavefront', 'flyout'] as const)[i];
      const rear = (['hold', 'wave', 'diamond', 'rake', 'circle', 'zipper', 'search'] as const)[i];
      layers.length = 0;
      const add = (
        name: string,
        target: Layer['target'],
        effect: Layer['effect'],
        movement: Layer['movement'],
        zoom: number,
        level: number,
        props: Partial<Layer> = {},
      ) =>
        layers.push(
          makeLayer({
            name,
            target,
            colors: [...pal],
            effect,
            level,
            speed: rate * 0.8,
            signal: 'overall',
            amount: 0.36,
            travel: 0.9,
            spread: 0.86,
            phase: 0.52,
            movement,
            zoom,
            ...props,
          }),
        );
      if (template === 'waves') {
        const fire: Colors = ['#f30905', '#ff2907', '#ff823e'];
        const ice: Colors = ['#87bcff', '#fff7ed', '#ffffff'];
        if (i === 2 || i === 5) pal.splice(0, 3, ...fire);
        if (i === 3) pal.splice(0, 3, ...ice);
        const paths = ['pendulum', 'wavefront', 'wavefront', 'zipper', 'circle', 'flyout', 'canopy'] as const;
        add('Front curtain', 'truss', 'curtain', paths[i], peak ? 3 : 6, 0.98, { phase: 0.65 });
        add('Middle echo', 'rim', 'tracer', build ? 'wavefront' : paths[i], 4, 0.92, {
          phase: 0.92,
          signal: 'snareOnset',
          speed: rate * 1.2,
          colors: [pal[2], pal[0], pal[1]],
        });
        add('Rear pixels', 'center', peak ? 'marquee' : 'blocks', peak ? 'wavefront' : 'wave', 7, 0.8, {
          phase: 0.28,
          signal: 'bass',
          colors: [pal[1], pal[2], pal[0]],
        });
        add('Hybrid glow', 'wings', 'blinders', 'hold', 42, peak ? 0.84 : build ? 0.35 : 0.08, {
          colors: ['#ff985a', '#ffe8c8', '#fff9ea'],
          signal: 'kickOnset',
          amount: 0.7,
        });
      } else {
        const texture = template === 'breakup';
        add(
          texture ? 'Profile breakup' : 'Upper fan',
          'truss',
          peak ? 'fan' : 'mirror',
          path,
          peak ? 3 : build ? 3.5 : 16,
          0.94,
          { gobo: peak ? 'open' : texture ? 'dots' : 'petals', signal: build ? 'buildTension' : 'bass' },
        );
        add(
          texture ? 'Overhead answer' : 'Rim light',
          texture ? 'wings' : 'rim',
          peak ? 'blocks' : 'sweep',
          rear,
          peak ? 4 : build ? 5 : 19,
          0.9,
          {
            gobo: peak ? 'open' : texture ? 'bars' : 'iris',
            colors: [pal[2], pal[1], pal[0]],
            signal: 'snareOnset',
          },
        );
        if (!texture) {
          add('Light the sandstone', 'floor', 'aurora', 'hold', 30, 0.87, {
            colors: [pal[1], pal[0], '#ff8341'],
            gobo: 'petals',
          });
          add('Downstage specials', 'wings', 'solid', 'hold', 19, 0.49, {
            colors: ['#ffe3cb', '#ffc493', '#fff3de'],
            signal: 'off',
          });
        }
        add('Band key', 'ambient', 'solid', 'hold', 22, peak ? 0.5 : 0.64, {
          colors: ['#ffd7b6', '#faeedd', '#ffffff'],
          signal: 'off',
        });
      }
    } else if (['amphitheatre', 'arena', 'red_rocks_stage'].includes(template) && [1, 2, 3, 5, 6].includes(i)) {
      const lead = layers[0];
      lead.target = template === 'red_rocks_stage' ? 'wings' : 'truss';
      lead.movement = (['hold', 'rake', 'lattice', 'canopy', 'hold', 'wavefront', 'flyout'] as const)[i];
      lead.travel = 0.93;
      lead.zoom = 3.5;
      lead.name = 'Aerial sweep';
    }
    for (const layer of layers) {
      if (layer.target !== 'all' && !present.has(layer.target)) layer.target = 'all';
    }
    if (template === 'strip120') {
      layers[1].name = 'Kick pulse';
      layers[2].name = 'Treble chase';
      layers[0].level = 0.65;
      layers[2].level = 0.45;
      layers[3].level = 0.34;
    }
    return {
      name,
      time: [0, 15, 30, 45, 75, 90, 105][i],
      id: uid(),
      fade: [0, 2, 1, 0.15, 3, 1, 0.2][i],
      notes: '',
      layers,
      focus: {},
    };
  });
  return {
    format: 'open-ambilight/6',
    name: template === 'arena' ? 'Nightfall' : templates[template],
    fixtures,
    ...(study ? { set: study.set } : {}),
    venue: study ? study.venue : isStudy(template)
      ? { ...rockRoom }
      : template === 'amphitheatre'
        ? { width: 48, height: 17, depth: 28, backdrop: 'rock' }
        : template === 'strip120'
          ? { width: 4, height: 1, depth: 1 }
          : template === 'red_rocks_stage'
            ? { width: 30, height: 12, depth: 15, backdrop: 'rock' }
            : { width: 22, height: 10, depth: 9 },
    scenic: !!study || isStudy(template) || ['arena', 'theatre', 'amphitheatre', 'red_rocks_stage'].includes(template),
    master: 0.85,
    bpm: 128,
    duration: 120,
    cues,
    levels: { truss: 1, wings: 1, center: 1, floor: 1, rim: 1, ambient: 1 },
  };
}
export function fromSheet(sheet: AiShowCueSheet, duration: number): Cue[] {
  const scale = duration / (sheet.cues.at(-1)!.atSec + 20);
  return sheet.cues.map((c) => {
    const p = CONCERT_PALETTES.find((v) => v.id === (c.palette ?? sheet.palette)) ?? CONCERT_PALETTES[0];
    const colors: Colors = c.customPalette ?? sheet.customPalette ?? [p.primary, p.secondary, p.accent];
    return {
      id: uid(),
      name: c.label,
      time: Math.round(c.atSec * scale * 100) / 100,
      fade: c.section === 'drop' ? 0.2 : 1.5,
      focus: {},
      notes: sheet.storyArc,
      layers: [
        ...((c.groups?.length ? c.groups : ['all']) as Layer['target'][]).map((target) =>
          makeLayer({
            target,
            effect: 'concert',
            name: `${c.section} · ${target}`,
            phaser: c.phaser,
            colors: [...colors],
            signal: 'overall',
            blend: 'screen',
          }),
        ),
        makeLayer({ colors: [...colors], level: 0.52 }),
      ],
    };
  });
}
