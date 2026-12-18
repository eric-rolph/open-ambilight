import { type Cue, type Layer, type Show, validateShow } from './model';
import { makeLayer } from './presets';
import { equipment, inventory, layerUnits } from './equipment';
import type { KineticPose } from './kineticRig';
import { banks, bankFixtures, productionNightfall } from './nightfallRig';
import { setPixelTrack, type PixelLook } from './pixelLook';
import { makeFormation, makeMotif } from './projection';
import type { SetPiece } from './scenic';
import type { WallSurface } from './wallSurfaces';

// Look up real cue identities, since an edit can move, retime or remove a cue.
// The touring and other Nightfall mixes share cue IDs but do not have these layers.
const featured = [
  [1, 'Act I · Golden hour sandstone & shadowed steel', '#f9b881', '#899bff'],
  [7, 'Act II · FOH crowd lasers, V8T blow-through & split Halo', '#7effdc', '#229bff'],
  [12, 'Act III · Kinetic truss wave, canopy tunnel & strobes', '#fd65bc', '#a264ff'],
  [17, 'Act IV · Piano sanctuary · lowered Halo canopy & negative space', '#ffeacc', '#91b6ff'],
  [23, 'Act V · Towers laser curtain, molten pyro & thunder', '#ff4e60', '#ffbf4d'],
  [28, 'Act VI · 360° orbital ring starburst, beam spin & spectrum', '#53ffce', '#ff58d9'],
] as const;

export function showcaseMoments(show: Show) {
  return featured.flatMap(([number, description, from, to]) => {
    const id = 'night-q' + number;
    const index = show.cues.findIndex(c => c.id === id);
    const cue = show.cues[index];
    if (!cue?.layers.some(l => l.id.startsWith(id + '-feature-'))) return [];
    const lead = Math.max(0, cue.time - 8 * 60 / show.bpm);
    const end = show.cues[index+1]?.time ?? show.duration;
    const inspect = cue.time + Math.min(.65 * 60 / show.bpm, (end - cue.time) / 2);
    return [{ number, index, cue, description, from, to, lead, inspect }];
  }).sort((a,b) => a.index - b.index);
}

type Shape = NonNullable<Layer['movement']>;
type Note = [beat: number, level: number, zoom?: number];

// Build ordinary editable cue data once. Keep the touring study, its wheel
// tracking and the recorded music grid independent of the featured arrangement.
export function nightfallShowcase(venue: 'festival' | 'redrocks' = 'festival'): Show {
  const show = productionNightfall(false, venue);
  const rig = inventory(show.fixtures);
  const [overhead, towers, , deck, rails] = banks.map(bank => bankFixtures(show, bank));
  const railIds = rails.map(f => f.id);
  const lenses = [...overhead, ...towers, ...deck].map(f => f.id);
  const cue = (number: number) => show.cues[number - 1];
  const add = (c: Cue, name: string, mask: string[], ink: string, props: Partial<Layer>) => {
    c.layers.unshift(makeLayer({
      id: c.id + '-feature-' + c.layers.length, mask, name, colors: [ink, ink, ink],
      effect: 'solid', blend: 'screen', signal: 'off', level: 1, inheritMotion: true, ...props,
    }));
  };

  // Leave the common RGB beds intact. Lens controls belong to the movers,
  // not to every matrix tile and fixed strip receiving the same colors.
  for (const c of show.cues) {
    const base = c.layers.find(l => l.focusDistance !== undefined);
    if (base) {
      add(c, 'Rack focus · profiles', lenses, '#000000',
        { focusDistance: base.focusDistance, ...(base.iris === undefined ? {} : { iris: base.iris }) });
    }
    for (const l of c.layers) {
      const targets = layerUnits(rig, l);
      const ranges = targets.map(f => f.range);
      const low = Math.max(...ranges.map(r => r?.[0] ?? Infinity));
      const high = Math.min(...ranges.map(r => r?.[1] ?? -Infinity));
      const values = [l, ...l.choreography?.keys ?? []];
      for (const v of values) {
        if (v.zoom !== undefined) {
          if (low > high) delete v.zoom;
          else v.zoom = Math.min(high, Math.max(low, v.zoom));
        }
        if (!targets.every(f => f.controls.iris)) delete v.iris;
        if (!targets.every(f => f.controls.frost)) delete v.frost;
      }
      if (!targets.every(f => f.controls.focus)) delete l.focusDistance;
      // Wheel slots in the touring patch supply the actual gobo shapes.
      delete l.gobo;
      if (targets.some(f => !f.controls.pan && !f.controls.tilt)) l.inheritMotion = true;
    }
  }

  // Each half of the back pipe traces one side of the melody on the deck.
  // The two beams of color trade places, then return to the opening focus.
  function strings(n: number, width: number, level: number, warm: string, cool: string) {
    const c = cue(n), duration = cue(n + 1).time - c.time;
    for (const side of [-1, 1]) {
      const bank = overhead.filter((f, i) => i >= 72 && (f.x - .5) * side > 0 && i % 2 === (side > 0 ? 0 : 1));
      const color = (n === 2 || n === 18) === (side > 0) ? warm : cool;
      add(c, 'Strings · ' + (side < 0 ? 'left' : 'right'), bank.map(f => f.id), color, {
        level, signal: 'mid', amount: .23, zoom: 5, iris: .95, frost: .025,
        focusPath: { active: true, keys: [0.04, .24, -.09, .18, .04].map((x, i) => ({
          time: i * duration / 4, x: .5 + side * x * width, y: .985,
          depth: i % 2 ? .36 : .18, curve: 'smooth',
        })) },
        choreography: envelope([[0, .86, 4.2], [1, 1, 6.3], [3, .56, 4], [4, .86, 4.2]], true),
      });
    }
  }
  strings(1, 1, .94, '#ff9745', '#548aff');
  strings(2, 1.26, 1, '#ffb660', '#a05aff');
  strings(17, .46, .52, '#ffe1c2', '#669cff');
  strings(18, .74, .66, '#ffbf8a', '#986cff');
  strings(30, 1, .92, '#ffaf52', '#7550ff');
  strings(31, .64, .75, '#ffc583', '#548aff');

  // The opening silhouette frames the wall. Repeat it in miniature in
  // the piano section and let the last downbeat dissolve back into it.
  for (const n of [1, 2, 3, 4, 5, 17, 18, 19, 20, 21, 30, 31]) {
    const c = cue(n);
    const piano = n === 17 || n === 18;
    const rise = [3, 4, 5, 19, 20, 21].includes(n);
    const outside = deck.filter((f, i) => Math.abs(f.x - .5) > .22 && (rise || i % 3 !== 1));
    add(c, 'Footlights · mirror', outside.map(f => f.id), rise ? '#ff752b' : '#483bff', {
      movement: 'fan', speed: .44, spread: .83, travel: .72, zoom: 6, iris: 1, frost: .02,
      signal: rise ? 'buildTension' : 'mid', amount: .28, level: piano ? .28 : rise ? .81 : .72,
    });
  }

  // Give each build a continuous crescendo across cue boundaries. Restarting
  // a rise at every change of color used to extinguish the whole rig.
  for (const start of [3, 19]) {
    for (const [i, level] of [64, 80, 94].entries()) {
      Object.assign(cue(start + i).arc!, { shape: 'steady', level });
    }
  }
  for (const n of [11, 13, 14, 15, 16, 24, 26, 29]) cue(n).arc!.shape = 'breathe';
  cue(30).arc!.shape = 'steady';

  // Mirror two rear towers across the apron. Alternate the leading side
  // every two beats while the actual aim makes one long, smooth pass.
  function wings(n: number, color: string, level: number, pinch = false) {
    const c = cue(n), duration = cue(n + 1).time - c.time;
    for (const side of [-1, 1]) {
      const ids = towers.filter((f, i) => (f.x - .5) * side > 0 && i % 24 >= 16 && (!pinch || i % 4 === 0));
      const lead = side === (n % 2 ? 1 : -1);
      const high = lead ? 1 : .48, low = lead ? .48 : 1;
      const positions = pinch ? [.28, .12, 0] : [n % 2 ? .22 : -.16, .03, n % 2 ? -.16 : .22];
      add(c, 'Sweep · ' + (side < 0 ? 'left' : 'right'), ids.map(f => f.id), color, {
        level, signal: 'snareOnset', amount: .25, zoom: 5.5, iris: .94, frost: .025,
        focusPath: { active: true, keys: positions.map((x, i) => ({
          time: duration * i / 2, x: .5 + x * side, y: i === 1 ? .86 : .985,
          depth: i === 1 ? .12 : .28, curve: 'smooth',
        })) },
        choreography: pinch ? undefined : envelope([[0, high], [2, low], [4, high]], true),
      });
    }
  }
  for (const n of [3, 4, 5]) wings(n, '#63caff', .86);
  for (const n of [19, 20, 21]) wings(n, '#ffa84b', .93);

  // Stagger mirror pairs in three banks on the four large arrivals.
  // The first opens from center, the second crosses, the third contracts.
  // Bank colors form a continuous spectrum only on the final reprise.
  const arrivals: [number, Shape, string[], number[]][] = [
    [7, 'canopy', ['#aefff6', '#00e3ff', '#345cff'], [0, 1, 2]],
    [12, 'lattice', ['#ff429e', '#8e48ff', '#45d6ff'], [1, 2, 0]],
    [23, 'flyout', ['#ff3556', '#ff7020', '#ffe581'], [2, 1, 0]],
    [28, 'wavefront', ['#34ffb5', '#2da6ff', '#ff358c'], [0, 2, 1]],
  ];
  for (const [n, path, colors, order] of arrivals) {
    const c = cue(n);
    c.arc!.motion = 100;
    for (const [i, step] of order.entries()) {
      const ids = overhead.filter((f, j) => j < 48 && Math.floor(Math.abs(j % 24 - 11.5) / 4) === i);
      const offset = step * .5;
      const notes: Note[] = [[0, step ? .08 : 1, step ? 4 : 8]];
      if (step) notes.push([offset - .14, .08, 4], [offset, 1, 8]);
      notes.push([offset + .7, .6, 5], [2, .28, 4], [3.75, .24, 4], [4, step ? .08 : 1, step ? 4 : 8]);
      // Four bars of accents, one rotation. Repeating a four-beat motion
      // here whips the heads through a complete revolution on every bar.
      const phrase = Array.from({ length: 4 }, (_, bar) =>
        notes.slice(bar ? 1 : 0).map(([at, v, z]): Note => [at + bar * 4, v, z])).flat();
      add(c, 'Release · ' + ['center', 'middle', 'outer'][i], ids.map(f => f.id), colors[i], {
        movement: path, travel: .95, spread: 1, phase: .85, speed: .65, iris: .98, frost: .025,
        level: .74, choreography: envelope(phrase, true),
      });
    }
  }

  // Keep the intervening phrases alive between audio transients.
  const answers: [number, Shape, string, string][] = [
    [8, 'cross', '#50ebff', '#315dff'], [9, 'wave', '#15ffc1', '#7dfaff'],
    [10, 'diamond', '#b451ff', '#5895ff'], [11, 'cross', '#fa7fff', '#9758ff'],
    [13, 'figure8', '#ff52c7', '#643aff'], [14, 'sweep', '#ff6b35', '#ff255b'],
    [15, 'fan', '#ffb939', '#ff4343'], [16, 'cross', '#84aaff', '#5f4aff'],
    [24, 'diamond', '#ff8551', '#de2761'], [25, 'cross', '#49ffce', '#fe6253'],
    [26, 'corkscrew', '#0bdfff', '#7d4cff'], [27, 'cross', '#ffa756', '#3b66ff'],
    [29, 'fan', '#ffb848', '#f94691'],
  ];
  for (const [n, path, ink, echo] of answers) {
    const c = cue(n);
    wings(n, ink, .92, n === 27);
    if (n === 27) Object.assign(c.arc!, { shape: 'steady', level: 68 });
    for (const bank of [0, 1]) {
      const ids = overhead.filter((_, i) => i >= 48 && (i % 4 === bank || i % 4 === 3 - bank));
      const lift = bank ? .42 : 1;
      const tail = n === 27 ? .08 : lift;
      add(c, 'Relay · ' + (bank ? 'reply' : 'call'), ids.map(f => f.id), bank ? echo : ink, {
        movement: path, level: .78, signal: 'bass', amount: .27,
        travel: .84, speed: .66, phase: .42 + bank * .38, spread: .92, frost: .03, iris: .94,
        choreography: envelope([[0, lift, 4.5], [2, 1.42 - lift, 7], [4, lift, 4.5],
          [6, 1.42 - lift, 7], [8, tail, 4.5]], n !== 27),
      });
    }
  }

  // Pixel feeds are scoped to strips so the wall keeps its full resolution
  // stem-driven shader score, including any wall edits made by the operator.
  function apron(start: number, end: number, pattern: PixelLook['pattern'], palette: PixelLook['palette'],
    level: number, speed: number, detail: number) {
    for (let n = start; n <= end; n++) {
      setPixelTrack(cue(n), 'strip-ambient', {
        target: 'strip-ambient', pattern, palette, level, speed, detail, response: 68,
      });
    }
  }
  apron(1, 2, 'silk', 'moon', 28, 50, 2);
  apron(3, 5, 'chevrons', 'gold', 58, 100, 3);
  apron(7, 10, 'ripple', 'lagoon', 79, 100, 4);
  apron(11, 11, 'facets', 'ultraviolet', 48, 150, 6);
  apron(12, 16, 'orbit', 'orchid', 74, -100, 4);
  apron(17, 18, 'silk', 'moon', 16, -25, 2);
  apron(19, 21, 'chevrons', 'ember', 66, -150, 5);
  apron(23, 24, 'blades', 'ember', 88, 100, 6);
  apron(25, 26, 'ripple', 'glacier', 76, -100, 4);
  apron(27, 27, 'silk', 'gold', 34, 25, 1);
  apron(28, 28, 'orbit', 'rainbow', 93, 100, 3);
  apron(29, 30, 'facets', 'gold', 68, 50, 3);
  apron(31, 31, 'silk', 'moon', 21, 25, 2);
  // One scenic outline per drop. Let the dark bank return between attacks
  // so the back wall can carry the tune without bleaching the foreground.
  type Aim = [offset: number, y: number, depth: number];
  function pair(n: number, name: string, units: typeof deck, ink: string, route: Aim[], notes: Note[]) {
    const c = cue(n), length = cue(n + 1).time - c.time;
    const minZoom = Math.max(...units.map(f => equipment(f).range![0]));
    for (const side of [-1, 1]) {
      const mask = units.filter(f => (f.x - .5) * side > 0).map(f => f.id);
      add(c, name + (side < 0 ? ' · left' : ' · right'), mask, ink, {
        blend: 'normal', movement: 'hold', iris: .98, frost: .015, zoom: Math.max(minZoom, 5),
        focusPath: { active: true, keys: route.map(([x, y, depth], i) => ({
          time: length * i / (route.length - 1), x: .5 + side * x, y, depth, curve: 'smooth',
        })) },
        choreography: envelope(notes.map(([at, level, zoom]) => [at, level, Math.max(minZoom, zoom ?? 5)]), true),
      });
    }
  }
  function shade(n: number, units: typeof deck, notes: Note[]) {
    add(cue(n), 'Negative space · dimmer', units.map(f => f.id), '#000000',
      { blend: 'normal', choreography: envelope(notes, true) });
  }
  const upstage = overhead.slice(48);
  // Leave the first downbeat at full width, then expose the wall's vanishing point.
  const center = overhead.slice(0, 48).filter(f => Math.abs(f.x - .5) < .13);
  for (const n of [7, 28]) shade(n, center, [[0,0],[1.42,0],[2.4,.48],[3.5,.48],[4,0]]);
  const edges = deck.filter(f => Math.abs(f.x - .5) > .22);
  const spires = deck.filter(f => Math.abs(f.x - .5) < .19);
  shade(7, [...upstage, ...towers, ...deck], [[0,.05],[1.42,.09],[2.3,.84],[3.55,.75],[4,.05]]);
  pair(7, 'Ice arch', edges, '#39eeff',
    [[.39,.05,.58],[.14,.08,.46],[.27,.1,.64],[.09,.05,.52],[.39,.05,.58]],
    [[0,1,7],[1,.43,4],[2,.95,5],[3.6,.54,4],[4,1,7]]);
  shade(12, [...towers, ...deck], [[0,.55],[1,.9],[2.5,.28],[4,.55]]);
  pair(12, 'Violet scissors', upstage.filter(f => Math.abs(f.x - .5) > .19), '#a038ff',
    [[-.22,.97,.26],[.32,.97,.35],[.02,.98,.15],[-.32,.97,.25],[.27,.98,.26]],
    [[0,1,5],[1.8,.35,4],[2,1,6],[2.8,.72,4],[4,1,5]]);
  shade(23, [...towers, ...upstage], [[0,.05],[1.42,.08],[2.5,.85],[3.5,.58],[4,.05]]);
  pair(23, 'Ember columns', spires, '#ff3910',
    [[.04,.08,.49],[.4,.08,.38],[.18,.06,.51],[.25,.09,.39],[.07,.06,.32]],
    [[0,1,7],[1.5,.52,4],[2,1,5],[2.8,.45,4],[3.5,.88,6],[4,1,7]]);
  shade(28, [...upstage, ...towers], [[0,.2],[1.8,.86],[3.8,.22],[6,.8],[8,.2]]);
  pair(28, 'Prism crown', edges, '#22ffbb',
    [[-.18,.12,.42],[.32,.08,.54],[.39,.24,.44],[.06,.03,.49],[-.18,.12,.42]],
    [[0,1,5],[1,.28,4],[1.5,.98,6],[3,.4,4],[4,1,5]]);

  // Echo the opening build on the offbeats of the instrumental passages.
  // Keep the center open for the picture. Close it only at phrase endings.
  for (const [n, , ink, echo] of answers) {
    if (n === 27) continue; // isolate the pickup before the final spectrum
    const close = [10, 15, 26, 29].includes(n);
    const inner: Aim = [close ? -.08 : .14, .08, .46];
    const outer: Aim = [.37, .14, .38];
    const route = n % 2 ? [inner, outer, inner] : [outer, inner, outer];
    pair(n, 'Offbeat folds', close ? spires : edges, n % 2 ? echo : ink, route,
      [[0,.48,4],[.5,1,6],[1.3,.56,4],[2.3,.4,4],[2.5,1,7],[3.5,.72,5],[4,.48,4]]);
  }

  // Commercial strobe, thunder-burst, tilt-chase and 360° orbital spin accents
  // layered onto the pixel rails and outer release banks without disturbing any
  // blackout pocket, 24-layer budget, or installed-optic warning boundary.
  add(cue(5), 'Build pulse · pixel rails', railIds, '#ffc278', {
    effect: 'strobe', level: .88, speed: 1.5, signal: 'buildTension', amount: .45,
    strobe: { mode: 'pulse', rate: 10, duty: .36, tube: .9 },
  });
  add(cue(7), 'V8T strobe shimmer · rails', railIds, '#7effef', {
    effect: 'tiltChase', level: .92, speed: 1.6, signal: 'kickOnset', amount: .42,
    strobe: { mode: 'pulse', rate: 10, duty: .42, tube: .95 },
  });
  const drop1Outer = cue(7).layers.find((l) => l.name === 'Release · outer');
  if (drop1Outer) drop1Outer.panSpin = .22;
  add(cue(12), 'Crossing strobe · pixel rails', railIds, '#ff5ae0', {
    effect: 'strobe', level: .94, speed: 1.8, signal: 'snareOnset', amount: .48,
    strobe: { mode: 'strobe', rate: 12, duty: .30, tube: 1.0 },
  });
  add(cue(21), 'Crescendo pulse · pixel rails', railIds, '#ff9848', {
    effect: 'strobe', level: .92, speed: 1.9, signal: 'buildTension', amount: .5,
    strobe: { mode: 'pulse', rate: 14, duty: .34, tube: .95 },
  });
  add(cue(23), 'Ember thunder · pixel rails', railIds, '#ff5424', {
    effect: 'thunder', level: .98, speed: 2.0, signal: 'kickOnset', amount: .55,
    strobe: { mode: 'thunder', rate: 16, duty: .28, tube: 1.0 },
  });
  const finaleOuter = cue(28).layers.find((l) => l.name === 'Release · outer');
  if (finaleOuter) {
    finaleOuter.panSpin = .34;
    finaleOuter.tiltSpin = .14;
  }
  add(cue(28), 'Spectrum pulse · pixel rails', railIds, '#ffffff', {
    effect: 'tiltChase', level: .96, speed: 1.8, signal: 'kickOnset', amount: .45,
    strobe: { mode: 'pulse', rate: 12, duty: .42, tube: 1.0 },
  });

  // Per-cue Red Rocks outdoor sky arc: open in luminous Golden Hour, sink smoothly
  // through Sunset and Blue-Hour Dusk into pitch starry canyon night for the drops,
  // then exhale to a silver pre-dawn horizon on the closing piano pluck.
  show.venue = { ...show.venue, sky: 'golden', twilight: 0.86 };
  const skyArc = [
    0.86, 0.70,                         // 1–2: Act I · Opening strings · Golden hour
    0.54, 0.38, 0.22, 0.08,             // 3–6: First build · Canyon sunset -> dusk
    0.04, 0.01, 0, 0, 0,                // 7–11: Act II · Drop 1 · Blue-hour into starry night
    0, 0, 0, 0, 0,                      // 12–16: Act III · Drop 2 · Full canyon night
    0, 0,                               // 17–18: Act IV · Piano sanctuary · Deep starry night
    0, 0, 0, 0,                         // 19–22: Second build · Gathering ember
    0, 0, 0, 0, 0,                      // 23–27: Act V · Drop 3 · Ember cathedral
    0, 0,                               // 28–29: Act VI · Spectrum finale
    0.10, 0.20, 0.14,                   // 30–32: Coda · Pre-dawn silver horizon
  ];
  show.cues.forEach((c, i) => {
    c.twilight = skyArc[i] ?? 0;
  });

  // Commercial headline scenic & kinetic rigging: motorized Orbital Halo Ring,
  // sweeping curved proscenium arc truss, 4 articulated robotic truss pods
  // carrying 22 real overhead moving-head profiles (`hung`), flanking vertical
  // torm ladders, and upstage polygonal portal frame.
  const { width: w, height: h, depth: d } = show.venue;
  const haloId = 'showcase-halo';
  const arcId = 'showcase-arc';
  const podIds = ['showcase-pod-1', 'showcase-pod-2', 'showcase-pod-3', 'showcase-pod-4'] as const;
  const podXs = [0.21, 0.36, 0.64, 0.79];
  const podZs = [0.37, 0.56, 0.56, 0.37];
  const podYs = [0.85, 0.80, 0.80, 0.85];
  // Partition up to 22 overhead profiles onto the kinetic Halo & 4 pods without duplicating any existing set hangs
  const existingHung = new Set((show.set ?? []).flatMap((p) => p.hung ?? []));
  const avail = (xs: typeof overhead) => xs.map((f) => f.id).filter((id) => !existingHung.has(id));
  const row2 = overhead.slice(24, 48);
  const row3 = overhead.slice(48, 72);
  const haloHung = avail(row2.slice(9, 15));
  const podHung: string[][] = [
    avail(row2.slice(0, 4)),
    avail(row3.slice(5, 9)),
    avail(row3.slice(15, 19)),
    avail(row2.slice(20, 24)),
  ];
  const headlineSet: SetPiece[] = [
    {
      id: haloId,
      name: 'Orbital Motorized Halo Ring',
      kind: 'ringTruss',
      color: '#cfdcf5',
      x: +(w * 0.5).toFixed(3),
      y: +(h * 0.84).toFixed(3),
      z: +(d * 0.44).toFixed(3),
      width: +(w * 0.30).toFixed(3),
      height: 0.46,
      depth: +(w * 0.30).toFixed(3),
      yaw: 0,
      pitch: 0,
      roll: 0,
      ...(haloHung.length ? { hung: haloHung } : {}),
      kinetic: {
        motion: 'orbit',
        liftRange: 1.15,
        tiltRange: 15,
        speed: 0.44,
        phase: 0,
        maxHoistSpeed: 1.25,
        simulatedOnly: true,
      },
    },
    {
      id: arcId,
      name: 'Curved Proscenium Arc Truss',
      kind: 'arcTruss',
      color: '#9eacc9',
      x: +(w * 0.5).toFixed(3),
      y: +(h * 0.89).toFixed(3),
      z: +(d * 0.30).toFixed(3),
      width: +(w * 0.64).toFixed(3),
      height: 0.44,
      depth: +(d * 0.18).toFixed(3),
      yaw: 0,
      pitch: 0,
      roll: 0,
      kinetic: {
        motion: 'breathe',
        liftRange: 0.65,
        tiltRange: 7,
        speed: 0.36,
        phase: 0.25,
        maxHoistSpeed: 1.0,
        simulatedOnly: true,
      },
    },
    ...podIds.map((pid, idx): SetPiece => ({
      id: pid,
      name: `Kinetic Truss Pod ${idx + 1}`,
      kind: 'truss',
      color: '#bac8e2',
      x: +(w * podXs[idx]).toFixed(3),
      y: +(h * podYs[idx]).toFixed(3),
      z: +(d * podZs[idx]).toFixed(3),
      width: +(w * 0.115).toFixed(3),
      height: 0.4,
      depth: 0.8,
      yaw: 0,
      pitch: 0,
      roll: 0,
      ...(podHung[idx].length ? { hung: podHung[idx] } : {}),
      kinetic: {
        motion: 'wave',
        liftRange: 0.9,
        tiltRange: 13,
        speed: 0.42,
        phase: idx / 4,
        maxHoistSpeed: 1.25,
        simulatedOnly: true,
      },
    })),
    {
      id: 'showcase-ladder-l',
      name: 'Stage-Left Vertical Torm Ladder',
      kind: 'ladder',
      color: '#9aa8c4',
      x: +(w * 0.08).toFixed(3),
      y: +(h * 0.50).toFixed(3),
      z: +(d * 0.38).toFixed(3),
      width: 0.78,
      height: +(h * 0.62).toFixed(3),
      depth: 0.36,
      yaw: 0,
      pitch: 0,
      roll: 0,
    },
    {
      id: 'showcase-ladder-r',
      name: 'Stage-Right Vertical Torm Ladder',
      kind: 'ladder',
      color: '#9aa8c4',
      x: +(w * 0.92).toFixed(3),
      y: +(h * 0.50).toFixed(3),
      z: +(d * 0.38).toFixed(3),
      width: 0.78,
      height: +(h * 0.62).toFixed(3),
      depth: 0.36,
      yaw: 0,
      pitch: 0,
      roll: 0,
    },
    {
      id: 'showcase-portal',
      name: 'Upstage Polygonal Portal Frame',
      kind: 'polyFrame',
      color: '#c8d6f0',
      x: +(w * 0.5).toFixed(3),
      y: +(h * 0.49).toFixed(3),
      z: +(d * 0.84).toFixed(3),
      width: +(w * 0.36).toFixed(3),
      height: +(h * 0.62).toFixed(3),
      depth: 0.34,
      yaw: 0,
      pitch: 0,
      roll: 0,
    },
  ];
  show.set = [...(show.set ?? []), ...headlineSet];

  // Choreograph per-cue 3D Kinetic Hoist poses across every act of Nightfall
  const kineticScene = (
    halo: KineticPose,
    podFn: (idx: number) => KineticPose,
  ): Record<string, KineticPose> => ({
    [haloId]: halo,
    [podIds[0]]: podFn(0),
    [podIds[1]]: podFn(1),
    [podIds[2]]: podFn(2),
    [podIds[3]]: podFn(3),
  });
  show.cues.forEach((c, idx) => {
    const n = idx + 1;
    // 1. Per-cue kinetic hoist choreography (with 22 hung moving heads riding Halo & pods)
    if (n <= 2 || n >= 30) {
      c.kinetic = kineticScene({ liftY: 0.4, pitch: 4, roll: 0 }, () => ({ liftY: 0.3, pitch: 0, roll: 0 }));
    } else if (n <= 6) {
      const step = (n - 2) / 4;
      c.kinetic = kineticScene(
        { liftY: +(-1.8 * step).toFixed(2), pitch: Math.round(16 * step), roll: 0 },
        (i) => ({ liftY: +((-0.5 - (i === 1 || i === 2 ? 1.1 : 0.3)) * step).toFixed(2), pitch: Math.round(14 * step), roll: (i < 2 ? 1 : -1) * Math.round(16 * step) }),
      );
    } else if (n <= 11) {
      c.kinetic = kineticScene(
        { liftY: -2.4, pitch: 26, roll: n % 2 ? 12 : -12 },
        (i) => ({ liftY: i === 1 || i === 2 ? -2.2 : 0.6, slideX: i < 2 ? -1.4 : 1.4, pitch: 24, roll: (i < 2 ? -22 : 22) }),
      );
    } else if (n <= 16) {
      const flip = n % 2 === 0 ? 1 : -1;
      c.kinetic = kineticScene(
        { liftY: -1.6, pitch: -18 * flip, roll: 20 * flip },
        (i) => ({ liftY: (i % 2 === 0 ? 0.9 : -2.5) * flip, pitch: (i % 2 === 0 ? -22 : 24) * flip, roll: (i < 2 ? 16 : -16) * flip }),
      );
    } else if (n <= 18) {
      c.kinetic = kineticScene(
        { liftY: -3.4, pitch: 5, roll: 0 },
        () => ({ liftY: -3.2, pitch: 5, roll: 0 }),
      );
    } else if (n <= 22) {
      const step = (n - 18) / 4;
      c.kinetic = kineticScene(
        { liftY: +(-3.0 + 2.4 * step).toFixed(2), pitch: Math.round(-20 * step), roll: 0 },
        (i) => ({ liftY: +((i === 1 || i === 2 ? 0.6 : -1.8) * step).toFixed(2), pitch: Math.round(-18 * step), roll: (i < 2 ? -14 : 14) }),
      );
    } else if (n <= 27) {
      c.kinetic = kineticScene(
        { liftY: -2.8, pitch: 30, roll: n % 2 ? -16 : 16 },
        (i) => ({ liftY: i === 1 || i === 2 ? -2.9 : 0.8, slideX: i < 2 ? -1.6 : 1.6, pitch: 28, roll: (i < 2 ? -26 : 26) }),
      );
    } else {
      c.kinetic = kineticScene(
        { liftY: -1.8, pitch: 24, roll: 18 },
        (i) => ({ liftY: i === 1 || i === 2 ? -1.4 : -0.4, pitch: 20, roll: (i < 2 ? 22 : -22) }),
      );
    }

    // 2. Per-cue LED wall restraint & reveal (dark powered-down cabinets in quiet acts -> full reveal on drops)
    if (n <= 2) {
      c.wallMix = { program: 0, accent: 0, imag: 0, fascia: 0.24 };
    } else if (n === 3) {
      c.wallMix = { program: 0.08, accent: 0.22, imag: 0.14, fascia: 0.48 };
    } else if (n === 4) {
      c.wallMix = { program: 0.18, accent: 0.42, imag: 0.28, fascia: 0.68 };
    } else if (n === 5) {
      c.wallMix = { program: 0.30, accent: 0.65, imag: 0.44, fascia: 0.84 };
    } else if (n === 6 || n === 22) {
      c.wallMix = { program: 0, accent: 0, imag: 0, fascia: 0 };
    } else if (n <= 9) {
      c.wallMix = { program: 0.58, accent: 0.88, imag: 0.78, fascia: 0.95 };
    } else if (n <= 11) {
      c.wallMix = { program: 0.44, accent: 0.66, imag: 0.52, fascia: 0.80 };
    } else if (n <= 15) {
      c.wallMix = { program: 0.94, accent: 1.0, imag: 0.86, fascia: 1.0 };
    } else if (n === 16) {
      c.wallMix = { program: 0.32, accent: 0.40, imag: 0.28, fascia: 0.52 };
    } else if (n <= 18) {
      c.wallMix = { program: 0, accent: 0, imag: 0, fascia: 0.14 };
    } else if (n <= 21) {
      const ramp = (n - 18) / 3;
      c.wallMix = { program: +(0.12 + 0.28 * ramp).toFixed(2), accent: +(0.25 + 0.47 * ramp).toFixed(2), imag: +(0.18 + 0.34 * ramp).toFixed(2), fascia: +(0.48 + 0.40 * ramp).toFixed(2) };
    } else if (n <= 26) {
      c.wallMix = { program: 0.90, accent: 1.0, imag: 0.92, fascia: 1.0 };
    } else if (n === 27) {
      c.wallMix = { program: 0.25, accent: 0.35, imag: 0.20, fascia: 0.50 };
    } else if (n <= 29) {
      c.wallMix = { program: 1.0, accent: 1.0, imag: 1.0, fascia: 1.0 };
    } else if (n === 30) {
      c.wallMix = { program: 0.36, accent: 0.30, imag: 0.20, fascia: 0.54 };
    } else if (n === 31) {
      c.wallMix = { program: 0.10, accent: 0.08, imag: 0, fascia: 0.24 };
    } else {
      c.wallMix = { program: 0, accent: 0, imag: 0, fascia: 0 };
    }

    // 3. Per-cue 3D laser formation & motif progression (held dark in quiet acts -> 4 distinct chapters)
    if (n <= 6 || (n >= 17 && n <= 22) || n >= 30) {
      c.projection = { enabled: false };
    } else if (n <= 11) {
      c.projection = { formation: 'foh', motif: 'wave', count: 8, depth: 0.54, radius: 0.38, beats: 12, enabled: true };
    } else if (n <= 16) {
      c.projection = { formation: 'canopy', motif: 'tunnelRing', count: 10, depth: 0.16, radius: 0.24, beats: 8, enabled: true };
    } else if (n <= 27) {
      c.projection = { formation: 'towers', motif: 'curtain', count: 8, depth: 0.22, radius: 0.30, beats: 8, enabled: true };
    } else {
      c.projection = { formation: 'ring', motif: 'star', count: 12, depth: 0.12, radius: 0.28, beats: 16, enabled: true };
    }

    // 4. Concise AI Artistic Direction story notes for live Stage Director overlay
    const story =
      n <= 2 ? 'Act I · First Light — Golden-hour sandstone & mirrored strings; LED walls held dark'
      : n <= 5 ? 'Act I · Gathering Dusk — Sunset cools to violet twilight as trusses fold into a chevron'
      : n === 6 ? 'Act I · Held Breath — Pure negative space before the first drop'
      : n <= 11 ? 'Act II · Open Water — FOH crowd lasers, split kinetic cathedral & V8T ignite as one'
      : n <= 16 ? 'Act III · Ultraviolet — Kinetic truss wave, canopy tunnelRing lasers & strobes'
      : n <= 18 ? 'Act IV · Weightless — Walls & lasers dark; Halo & 22 hung movers form a piano canopy'
      : n <= 21 ? 'Act V · Rising Ember — Inverted-arch kinetic climb as amber tension pulses build'
      : n === 22 ? 'Act V · Held Breath II — One beat of dark stillness before fire'
      : n <= 27 ? 'Act V · Firebreak — Flanking tower laser curtains, twin pyro plumes & thunder'
      : n <= 29 ? 'Act VI · Full Spectrum — 360° orbital starburst, continuous beam spin & kinetic diamond'
      : 'Coda · Silver Horizon — Walls exhale to dark steel as trusses lift into pre-dawn starlight';
    c.notes = c.notes ? `${c.notes}\n${story}` : story;
  });

  // Multi-surface & transparent blow-through LED wall architecture:
  // 50% ROE Vanish V8T front scrim, 80% HOLO portal attached to the orbiting Halo,
  // 4 kinetic monolith LED pod faces, 6 flanking chevron diamond pods, 2 portrait IMAGs & curved DJ fascia.
  const wallSurfaces: WallSurface[] = [
    {
      id: 'showcase-wall-v8t',
      name: 'ROE Vanish V8T Scrim (68% Transparent)',
      shape: 'flat',
      role: 'program',
      x: +(w * 0.5).toFixed(3),
      y: +(h * 0.44).toFixed(3),
      z: +(d * 0.80).toFixed(3),
      width: +(w * 0.48).toFixed(3),
      height: +(h * 0.52).toFixed(3),
      depth: 0.12,
      transparency: 0.68,
      brightness: 0.95,
      pattern: 'grid',
    },
    {
      id: 'showcase-wall-holo',
      name: 'Orbital HOLO Gauze Portal (78% Transparent)',
      shape: 'portal',
      role: 'accent',
      x: +(w * 0.5).toFixed(3),
      y: +(h * 0.62).toFixed(3),
      z: +(d * 0.44).toFixed(3),
      width: +(w * 0.28).toFixed(3),
      height: +(h * 0.36).toFixed(3),
      depth: 0.08,
      transparency: 0.78,
      brightness: 1.1,
      parentPieceId: haloId,
      pattern: 'radial',
    },
    ...podIds.map((pid, idx): WallSurface => ({
      id: `showcase-wall-pod-${idx + 1}`,
      name: `Kinetic Pod ${idx + 1} LED Face`,
      shape: 'flat',
      role: 'accent',
      x: +(w * podXs[idx]).toFixed(3),
      y: +(h * podYs[idx]).toFixed(3),
      z: +(d * podZs[idx] - 0.45).toFixed(3),
      width: +(w * 0.112).toFixed(3),
      height: 0.92,
      depth: 0.1,
      transparency: 0,
      brightness: 1.05,
      parentPieceId: pid,
      pattern: 'monolith',
    })),
    ...([-1, 1] as const).flatMap((side) =>
      [0, 1, 2].map((k): WallSurface => ({
        id: `showcase-wall-diamond-${side < 0 ? 'l' : 'r'}${k + 1}`,
        name: `Diamond Pod ${side < 0 ? 'L' : 'R'}${k + 1}`,
        shape: 'diamond',
        role: 'accent',
        x: +(w * (0.5 + side * (0.225 + k * 0.052))).toFixed(3),
        y: +(h * (0.64 - k * 0.125)).toFixed(3),
        z: +(d * (0.72 - k * 0.04)).toFixed(3),
        width: +(w * 0.046).toFixed(3),
        height: +(w * 0.046).toFixed(3),
        depth: 0.14,
        yaw: -side * 16,
        transparency: 0,
        brightness: 1.05,
        pattern: 'strobeBars',
      })),
    ),
    {
      id: 'showcase-wall-imag-l',
      name: 'IMAG Tower Left',
      shape: 'flat',
      role: 'imag',
      x: +(w * 0.085).toFixed(3),
      y: +(h * 0.44).toFixed(3),
      z: +(d * 0.58).toFixed(3),
      width: +(w * 0.095).toFixed(3),
      height: +(h * 0.44).toFixed(3),
      depth: 0.16,
      yaw: 20,
      transparency: 0,
      brightness: 1.1,
      pattern: 'imag',
    },
    {
      id: 'showcase-wall-imag-r',
      name: 'IMAG Tower Right',
      shape: 'flat',
      role: 'imag',
      x: +(w * 0.915).toFixed(3),
      y: +(h * 0.44).toFixed(3),
      z: +(d * 0.58).toFixed(3),
      width: +(w * 0.095).toFixed(3),
      height: +(h * 0.44).toFixed(3),
      depth: 0.16,
      yaw: -20,
      transparency: 0,
      brightness: 1.1,
      pattern: 'imag',
    },
    {
      id: 'showcase-wall-fascia',
      name: 'Curved Artist Booth Fascia',
      shape: 'curved',
      role: 'fascia',
      x: +(w * 0.5).toFixed(3),
      y: 0.82,
      z: +(d * 0.32).toFixed(3),
      width: +(w * 0.14).toFixed(3),
      height: 1.45,
      depth: 0.14,
      curveDegrees: -68,
      transparency: 0,
      brightness: 1.1,
      pattern: 'prism',
    },
  ];
  show.wallSurfaces = wallSurfaces;

  // 360° Orbital Ring Laser Projection Array synced to Nightfall's 4 peak arrival laser clips
  const hex = makeMotif('hexagon');
  show.projection = {
    projectors: makeFormation('ring', 12),
    zones: [
      { name: 'Audience bowl', kind: 'audience', x: 0.08, y: 0.62, z: -0.5, w: 0.84, h: 0.36, d: 0.48 },
    ],
    clipIds: ['night-fx-3', 'night-fx-5', 'night-fx-9', 'night-fx-11'].filter((id) =>
      show.effects?.some((e) => e.id === id),
    ),
    art: hex.art,
    closed: hex.closed,
    path: [
      { x: 0.5, y: 0.34 },
      { x: 0.64, y: 0.42 },
      { x: 0.36, y: 0.42 },
    ],
    depth: 0.12,
    radius: 0.25,
    beats: 16,
  };

  // Keep the three numbered release banks first. Operators and stored
  // assistant instructions can still address e.g. cue 7 layer 2 directly.
  for (const [n] of arrivals) {
    const layers = cue(n).layers;
    const start = layers.findIndex(l => l.name.startsWith('Release · '));
    layers.unshift(...layers.splice(start, 3));
  }
  return validateShow(show);
}

function envelope(notes: Note[], loop: boolean): Layer['choreography'] {
  return {
    beats: notes.at(-1)![0], loop,
    keys: notes.map(([at, level, zoom]) => ({ at, level, ease: 'smooth', ...(zoom === undefined ? {} : { zoom }) })),
  };
}
