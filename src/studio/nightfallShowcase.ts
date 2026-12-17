import { type Cue, type Layer, type Show, validateShow } from './model';
import { makeLayer } from './presets';
import { equipment, inventory, layerUnits } from './equipment';
import { banks, bankFixtures, productionNightfall } from './nightfallRig';
import { setPixelTrack, type PixelLook } from './pixelLook';

// Look up real cue identities, since an edit can move, retime or remove a cue.
// The touring and other Nightfall mixes share cue IDs but do not have these layers.
const featured = [
  [1, 'Mirrored paths', '#f9b881', '#899bff'],
  [7, 'Canopy from the center', '#7effdc', '#229bff'],
  [12, 'Crossing banks', '#fd65bc', '#a264ff'],
  [17, 'Piano and narrow beams', '#ffeacc', '#91b6ff'],
  [23, 'Outside in', '#ff4e60', '#ffbf4d'],
  [28, 'Spectrum wave', '#53ffce', '#ff58d9'],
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
  const [overhead, towers, , deck] = banks.map(bank => bankFixtures(show, bank));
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
