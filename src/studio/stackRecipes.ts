import { SYNTH_STUDY } from './nightfall';
import { cueDuration } from './transition';
import { uid, validateShow, type Colors, type Cue, type CueTrigger, type Layer, type Show } from './model';
import { createShow, makeLayer } from './presets';
import { linkLayer, makeEntry } from './library';
import { section } from './revision';

const SYNTH_CALL = 'GO with ' + SYNTH_STUDY + ' at zero.';

export const stackRecipes = [
  { id: 'manual', name: 'Manual GO', detail: 'Clear all automatic links. Call every cue yourself.' },
  {
    id: 'time',
    name: 'Timeline intervals',
    detail: 'Keep the seconds between starts. Each countdown begins on the preceding GO.',
  },
  {
    id: 'beats',
    name: 'Tempo links',
    detail: 'Convert each interval at the show BPM. The links follow tempo changes in Live.',
  },
  {
    id: 'band',
    name: 'Live band',
    detail: 'Call song sections. Link fills and repeated phrases up to eight bars by beat.',
  },
  {
    id: 'edm',
    name: 'EDM · Kick returns',
    detail:
      'Call the builds and breaks. Link by beat and take drops from short pickups on a 55% kick. Use GO without audio.',
  },
  {
    id: 'theatre',
    name: 'Theatre · Scene changes',
    detail:
      'Call scenes and holds. Short transitions follow the preceding fade, with room for the original pause.',
  },
];

// Cue names can be arbitrary. Prefer a leading Director chapter tag and never
// infer an audio gate from a reference to a drop in the body of a note.
function chapter(cue: Cue) {
  const tag = section(cue).trim();
  if (/^(?:suspense|suspension|pickup|held breath|pre[- ]drop)\b/i.test(tag)) return 'pickup';
  if (/^(?:drop|climax|finale|final drop|bass return)\b/i.test(tag)) return 'drop';
  if (/^(?:build|rise|lift)\b/i.test(tag)) return 'build';
  if (/^(?:breakdown|break|bridge|solo|interlude)\b/i.test(tag)) return 'break';
  if (/^(?:intro|opening|outro|afterglow|verse|chorus|pre[- ]chorus|refrain|coda)\b/i.test(tag))
    return tag.split(/\s+/)[0].toLowerCase();
  if (/^groove\b/i.test(tag)) return 'groove';
  return '';
}
const call =
  /^(?:act|scene|curtain|bows?|house|standby|stand by|hold|wait|go|manual|interval|blackout|dialogue|speech|applause|encore)\b/i;
const hold = /^(?:bows?|hold|wait|interval|dialogue|speech|applause)\b/i;
const precise = (value: number) => Math.round(value * 1e9) / 1e9;

function interval(
  kind: 'beats' | 'time' | 'follow',
  gap: number,
  fade: number,
  bpm: number,
): CueTrigger | undefined {
  // Leave an unrepresentable gap manual. Clamping a long pause would recall
  // the next cue before the operator expected it.
  if (kind === 'beats') {
    const value = precise((gap * bpm) / 60);
    if (value >= 0.125 && value <= 1024) return { kind, value };
  } else if (kind === 'time') {
    const value = precise(gap);
    if (value >= 0.05 && value <= 7200) return { kind, value };
  } else {
    const value = precise(gap - fade);
    if (value >= 0 && value <= 7200) return { kind, value };
  }
}

function incoming(id: string, current: Cue, prev: Cue, bpm: number): CueTrigger | undefined {
  const gap = current.time - prev.time;
  if (id === 'time' || id === 'beats') return interval(id, gap, cueDuration(prev), bpm);
  if (id === 'manual' || call.test(current.name.trim()) || call.test(section(current).trim())) return;
  if (hold.test(prev.name.trim()) || hold.test(section(prev).trim())) return;
  if (id === 'theatre') {
    // An operator can lengthen a spoken scene indefinitely. Link only short
    // changes where the earlier fade can actually finish before the new look.
    if (gap <= 12 && gap - cueDuration(prev) <= 4) return interval('follow', gap, cueDuration(prev), bpm);
    return;
  }
  const here = chapter(current),
    before = chapter(prev);
  const beats = interval('beats', gap, cueDuration(prev), bpm);
  if (id === 'band') {
    if (here && here !== 'pickup' && (here !== before || here === 'drop')) return;
    return beats && beats.value <= 32 ? beats : undefined;
  }
  // Never arm the first kick of a long build as the drop. A short pickup
  // gives the detector time to hear a low sample before the accent.
  if (here === 'drop' && before !== 'drop' && beats && beats.value <= (before === 'pickup' ? 4 : 2))
    return { kind: 'hit', signal: 'kick', value: 55 };
  if (here && !['groove', 'pickup', 'drop'].includes(here) && here !== before) return;
  return beats;
}

/** Rewrite only incoming stack links. Score times, submasters, playback
 * snapshots and the caller's original show stay independent. */
export function designStack(show: Show, id: string): Show {
  if (!stackRecipes.some((x) => x.id === id)) throw Error('Choose a listed cue stack recipe.');
  const copy = structuredClone(show);
  copy.cues.forEach((cue, i) => {
    const trigger = i ? incoming(id, cue, copy.cues[i - 1], copy.bpm) : undefined;
    if (trigger) cue.trigger = trigger;
    else delete cue.trigger;
  });
  return validateShow(copy);
}

const colors = {
  Lagoon: ['#3e34ea', '#30cfff', '#58facf'],
  Sunset: ['#ff9d23', '#fe2899', '#ad40ff'],
  Moonlight: ['#4544f5', '#53ceff', '#a29bff'],
  Jade: ['#00cda5', '#75f7ee', '#b5fdff'],
  Orchid: ['#624bff', '#f651be', '#ffaaa7'],
  Copper: ['#e94324', '#ff9946', '#ffe096'],
  Porcelain: ['#8ccaff', '#fff6e8', '#c6f9ff'],
  Lamplight: ['#ffd8a9', '#fff0d8', '#ffe2c6'],
} satisfies Record<string, Colors>;
type Tone = keyof typeof colors;
type Path = NonNullable<Layer['movement']>;

// A two-part pixel score for the home strip and the festival's video wall.
// Each entry pairs a foreground gesture with a quieter bed. Only the gesture
// listens to music, so a paused source leaves the look legible.
type PixelPhrase = [
  gesture: string,
  ink: Tone,
  effect: Layer['effect'],
  speed: number,
  level: number,
  bed: Tone,
  glow: number,
  signal: Layer['signal'],
  direction: string,
];
// prettier-ignore
const pixels: Record<number, PixelPhrase> = {
  0: ['Prism split','Lagoon','fan',.38,.88,'Sunset',.52,'off',SYNTH_CALL + ' Let the two sides open over the pink glow.'],
  8: ['Single voice','Lamplight','pulse',.22,.59,'Moonlight',.22,'off','Let a single warm pool move through the blue.'],
  16: ['Twin tides','Jade','mirror',.73,.93,'Moonlight',.44,'bass','Follow the vocal fade plus two and a half seconds. The bass answers on opposite sides.'],
  32: ['Counterpoint','Orchid','tracer',.84,.9,'Lagoon',.48,'snareOnset','Watch the two lines cross on the snare.'],
  48: ['Amber answer','Copper','aurora',.86,.94,'Jade',.31,'off','Let the amber folds widen. Stand by the roll.'],
  64: ['Roll','Orchid','tunnel',1.29,.96,'Moonlight',.48,'buildTension','The snare tightens. Follow the rings moving out from the middle.'],
  80: ['Quick steps','Porcelain','pixels',1.48,.98,'Orchid',.55,'snareOnset','Stand by the kick return. The chase drops away two beats before the downbeat.'],
  94: ['Heartbeat','Lamplight','pulse',0,.22,'Copper',.055,'off','Hold a single warm glint. Without music, call GO at 45 s.'],
  96: ['First ripple','Porcelain','impact',1.2,1,'Jade',.81,'kickOnset','The returning kick sends a white wave from the center. Let it run for four bars.'],
  112: ['Split current','Lagoon','vortex',1.31,.98,'Porcelain',.43,'kickOnset','Watch the split current alternate against the white bed.'],
  128: ['Sunset ribbons','Sunset','fan',.89,.94,'Orchid',.68,'bass','Stand by Piano solo. Hold the full ribbons until the drums cut at 75 s.'],
  160: ['Piano keys','Lamplight','constellation',.64,.88,'Moonlight',.16,'off','GO on the drum cut at 75 s. Leave isolated warm notes in the blue.'],
  168: ['Strings','Moonlight','aurora',.35,.56,'Jade',.19,'off','Let soft teal light return under the strings.'],
  176: ['Vocal echo','Lamplight','mirror',.47,.79,'Orchid',.29,'off','Answer each side with a pool of warm light.'],
  192: ['Rising embers','Copper','cascade',1.21,.93,'Orchid',.48,'snareOnset','Bring back amber with the second roll.'],
  208: ['Open lattice','Porcelain','marquee',1.64,.96,'Sunset',.59,'snareOnset','Stand by the final kick. The moving lights narrow to embers for two beats.'],
  222: ['Embers','Copper','constellation',.32,.48,'Orchid',.085,'off','Hold the embers. Without music, call GO at 105 s.'],
  224: ['Gold ripple','Lamplight','impact',1.55,1,'Copper',.96,'kickOnset','The last kick carries a warm white wave over a bright amber field.'],
  240: ['Last turn','Jade','tunnel',1.11,.94,'Copper',.79,'bass','Stand by bows on the last bar. Hold here for an extended ending.'],
  252: ['Curtain glow','Lamplight','wash',0,.37,'Copper',.72,'off','GO at the last bar or on the conductor’s release. Leave the steady gradient up for applause.'],
};

/** The synth score has 64 four-beat bars at 128 BPM. Enter positions in beats so
 * the tempo links, operator calls and ordinary timeline share one score. */
export function createStackDemo(rig: 'sandstone' | 'amphitheatre' | 'strip120' = 'sandstone'): Show {
  const show = createShow(rig);
  show.name =
    'Nightfall · Curtain call' +
    (rig === 'strip120' ? ' · Strip' : rig === 'amphitheatre' ? ' · Festival' : '');
  show.cues = [];
  show.library = [];
  const palette = (tone: Tone) => {
    const entry = makeEntry(show, 'color', tone, makeLayer({ colors: colors[tone] }));
    show.library!.push(entry);
    return entry;
  };
  const swatches = new Map((Object.keys(colors) as Tone[]).map((tone) => [tone, palette(tone)]));
  function mark(name: string, x: number, depth: number) {
    const entry = makeEntry(show, 'point', name, makeLayer({ point: { x, y: 0.89, depth } }));
    show.library!.push(entry);
    return entry;
  }
  const mic = mark('Center mic', 0.5, 0.18),
    keys = mark('Piano', 0.305, 0.39);
  if (rig === 'strip120') show.library = show.library.filter((x) => x.kind !== 'point');

  const towers = show.fixtures.filter((f) => f.group === 'wings');
  const specials = towers.filter((f) => f.depth < 0.4 && f.y < 0.48);
  const sides = towers.filter((f) => !specials.includes(f));
  function pixelScore(beat: number, cue: Cue) {
    const [name, ink, effect, speed, level, bed, glow, signal, direction] = pixels[beat];
    const scale = rig === 'strip120' ? 1 : 0.75;
    const layer = (tone: Tone, opts: Partial<Layer>) => {
      const l = makeLayer({ target: 'center', signal: 'off', amount: 0, ...opts });
      linkLayer(l, swatches.get(tone)!);
      return l;
    };
    const pair = [
      layer(ink, {
        name,
        effect,
        speed,
        level: level * scale,
        spread: effect === 'pulse' ? 0.78 : 0.64,
        signal,
        amount: signal === 'off' ? 0 : 0.42,
        blend: 'screen',
      }),
      layer(bed, {
        name: bed + ' glow',
        effect: 'wash',
        speed: speed * 0.27,
        level: glow * scale,
        spread: 0.84,
      }),
    ];
    if (rig === 'strip120') {
      cue.layers = pair;
      cue.notes = cue.notes.split(' · ')[0] + ' · ' + direction;
      return;
    }
    // The festival's backline is a pair of LED rails. Give their moving
    // parts to the side towers and reserve the front bank for the soloist.
    for (const l of cue.layers) {
      if (l.target === 'wings') l.mask = specials.map((f) => f.id);
      if (l.target === 'ambient') l.name = 'Apron glow';
    }
    const rear = cue.layers.find((l) => l.target === 'rim');
    if (rear) {
      const side = structuredClone(rear);
      Object.assign(side, { id: uid(), target: 'wings', name: 'Side towers', mask: sides.map((f) => f.id) });
      cue.layers.push(side);
      rear.name = 'Pixel rails';
      rear.effect = rear.movement === 'hold' ? 'wash' : 'tracer';
      delete rear.movement;
      delete rear.gobo;
      delete rear.zoom;
    }
    cue.layers.push(...pair);
  }
  function bank(
    name: string,
    target: Layer['target'],
    tone: Tone,
    level: number,
    props: Partial<Layer> = {},
  ) {
    const layer = makeLayer({
      name,
      target,
      level,
      signal: 'off',
      amount: 0,
      movement: 'hold',
      effect: 'solid',
      zoom: 22,
      gobo: 'open',
      ...props,
    });
    linkLayer(layer, swatches.get(tone)!);
    return layer;
  }
  function special(level: number, point = mic) {
    const layer = bank(point.name + ' special', 'wings', 'Lamplight', level, { zoom: 11, gobo: 'iris' });
    linkLayer(layer, point);
    return layer;
  }
  function stage(tone: Tone, level: number, key: number) {
    return [
      bank('Canyon wash', 'floor', tone, level, { effect: 'aurora', speed: 0.28, zoom: 33, gobo: 'petals' }),
      bank('Band light', 'ambient', 'Lamplight', key, { zoom: 24 }),
    ];
  }
  function overhead(
    tone: Tone,
    path: Path,
    level: number,
    zoom: number,
    gobo: Layer['gobo'],
    speed: number,
    signal: Layer['signal'] = 'off',
  ) {
    return bank('Upper fan', 'truss', tone, level, {
      movement: path,
      zoom,
      gobo,
      speed,
      travel: 0.91,
      phase: 0.38,
      spread: 0.84,
      signal,
      amount: signal === 'off' ? 0 : 0.36,
      effect: zoom < 8 ? 'fan' : 'wash',
    });
  }
  function edge(tone: Tone, path: Path, level: number, speed: number, signal: Layer['signal'] = 'off') {
    return bank('Upstage echo', 'rim', tone, level, {
      movement: path,
      effect: path === 'hold' ? 'wash' : 'mirror',
      zoom: path === 'hold' ? 16 : 5,
      gobo: path === 'hold' ? 'petals' : 'bars',
      speed,
      travel: 0.85,
      phase: 0.79,
      spread: 0.93,
      signal,
      amount: signal === 'off' ? 0 : 0.54,
    });
  }
  function cue(
    beat: number,
    tag: string,
    name: string,
    link: 'go' | CueTrigger['kind'],
    fade: number,
    notes: string,
    ...layers: Layer[]
  ) {
    const prev = show.cues.at(-1),
      time = (beat * 60) / show.bpm;
    const cue: Cue = { id: uid(), name, time, fade, notes: tag + ' · ' + notes, focus: {}, layers };
    if (link === 'hit') cue.trigger = { kind: 'hit', signal: 'kick', value: 55 };
    else if (link !== 'go' && prev) cue.trigger = interval(link, time - prev.time, cueDuration(prev), show.bpm);
    if (rig !== 'sandstone') pixelScore(beat, cue);
    show.cues.push(cue);
  }

  cue(
    0,
    'Opening',
    'Prismatic overture',
    'go',
    0,
    SYNTH_CALL + ' The voice enters after two bars. Stand by the first kick return at 45 s.',
    // Both pipes are bright and fully spread at t=0, including silent preview.
    { ...overhead('Lagoon', 'canopy', 1, 3, 'open', 0.35), effect: 'wash' },
    { ...edge('Sunset', 'lattice', 0.97, 0.36), effect: 'wash', gobo: 'open', zoom: 3 },
    special(0.46),
    ...stage('Copper', 0.96, 0.42),
  );
  cue(
    8,
    'Opening',
    'One voice',
    'time',
    1.25,
    'Find the singer at center mic. Let the warm pool settle before the band appears.',
    special(0.68),
    edge('Moonlight', 'hold', 0.49, 0.17),
    ...stage('Moonlight', 0.36, 0.18),
  );
  cue(
    16,
    'Groove',
    'Band reveal',
    'follow',
    1.6,
    'The four-beat kick settles in. Follow the voice fade plus two and a half seconds.',
    special(0.55),
    overhead('Jade', 'pendulum', 0.73, 13, 'iris', 0.48),
    edge('Moonlight', 'wave', 0.8, 0.74, 'bass'),
    ...stage('Jade', 0.56, 0.42),
  );
  cue(
    32,
    'Groove',
    'Crossing lines',
    'beats',
    1.1,
    'Pass the phrase across the stage. Keep the keys visible through the change.',
    special(0.56, keys),
    overhead('Moonlight', 'cross', 0.84, 9, 'bars', 0.78),
    edge('Orchid', 'sweep', 0.7, 0.61, 'snareOnset'),
    ...stage('Moonlight', 0.65, 0.4),
  );
  cue(
    48,
    'Groove',
    'Answer in amber',
    'beats',
    1.25,
    'Return to center on the vocal answer. Stand by the roll.',
    special(0.65),
    overhead('Copper', 'figure8', 0.8, 12, 'dots', 0.69),
    edge('Jade', 'pendulum', 0.64, 0.63),
    ...stage('Copper', 0.68, 0.38),
  );
  cue(
    64,
    'Build',
    'First ascent',
    'beats',
    0.85,
    'Snare subdivisions tighten. Watch the rear beams answer the roll.',
    overhead('Orchid', 'wave', 0.85, 7, 'prism', 0.92),
    edge('Moonlight', 'diamond', 0.95, 1.22, 'snareOnset'),
    ...stage('Orchid', 0.71, 0.32),
  );
  cue(
    80,
    'Build',
    'Scissor line',
    'beats',
    0.48,
    'Stand by the kick return. The fan cuts to a single special two beats before the downbeat.',
    overhead('Porcelain', 'lattice', 0.94, 4, 'open', 1.36),
    edge('Orchid', 'zipper', 0.93, 1.28, 'snareOnset'),
    ...stage('Orchid', 0.72, 0.19),
  );
  cue(
    94,
    'Suspension',
    'Held breath',
    'beats',
    0.14,
    'Wait for the strong kick. Without music, call GO at 45 s.',
    special(0.42),
    ...stage('Copper', 0.105, 0.045),
  );
  cue(
    96,
    'Drop',
    'Electric dawn',
    'hit',
    0.06,
    'Open the house fan on the returning kick. Let it run for four bars.',
    { ...overhead('Porcelain', 'canopy', 1, 3, 'open', 1.1), effect: 'wash' },
    { ...edge('Jade', 'rake', 1, 1.36, 'kickOnset'), effect: 'wash', gobo: 'open', zoom: 3 },
    ...stage('Jade', 0.96, 0.57),
  );
  cue(
    112,
    'Drop',
    'Mirror current',
    'beats',
    0.38,
    'Alternate upper and rear beams with the percussion.',
    overhead('Lagoon', 'zipper', 1, 4, 'bars', 1.51, 'kickOnset'),
    edge('Porcelain', 'wavefront', 0.96, 1.28, 'snareOnset'),
    ...stage('Moonlight', 0.92, 0.51),
  );
  cue(
    128,
    'Groove',
    'Orchid crown',
    'beats',
    1.1,
    'Stand by Piano solo. Hold the full rig until the drums cut at 75 s.',
    overhead('Sunset', 'search', 0.92, 5, 'open', 0.84),
    edge('Copper', 'circle', 0.95, 1.05, 'bass'),
    ...stage('Orchid', 0.83, 0.45),
  );

  cue(
    160,
    'Breakdown',
    'Piano solo',
    'go',
    1.7,
    'GO on the drum cut at 75 s. Leave the piano isolated in the blue.',
    special(0.77, keys),
    ...stage('Moonlight', 0.22, 0.08),
  );
  cue(
    168,
    'Breakdown',
    'Strings return',
    'time',
    1.25,
    'Feather the rear texture in over the keys. Keep the floor quiet.',
    special(0.65, keys),
    edge('Moonlight', 'hold', 0.53, 0.13),
    ...stage('Moonlight', 0.35, 0.16),
  );
  cue(
    176,
    'Breakdown',
    'A second voice',
    'follow',
    2.2,
    'Let the voice take the focus as the piano decays.',
    special(0.67),
    overhead('Moonlight', 'circle', 0.62, 21, 'petals', 0.32),
    edge('Orchid', 'hold', 0.32, 0.18),
    ...stage('Moonlight', 0.53, 0.2),
  );
  cue(
    192,
    'Build',
    'Copper reprise',
    'beats',
    0.95,
    'Bring back the amber phrase with more width. Listen for the second roll.',
    overhead('Copper', 'diamond', 0.88, 8, 'dots', 0.87),
    edge('Orchid', 'wave', 0.91, 1.27, 'snareOnset'),
    ...stage('Copper', 0.74, 0.31),
  );
  cue(
    208,
    'Build',
    'Open the roof',
    'beats',
    0.54,
    'Stand by the last kick return. The stage narrows again for two beats.',
    overhead('Orchid', 'wavefront', 0.97, 3.5, 'open', 1.31),
    edge('Porcelain', 'lattice', 0.9, 1.48, 'snareOnset'),
    ...stage('Copper', 0.9, 0.28),
  );
  cue(
    222,
    'Suspension',
    'Silhouette',
    'beats',
    0.12,
    'Hold the backlight. Without music, call GO on the last downbeat at 105 s.',
    edge('Copper', 'hold', 0.37, 0.22),
    ...stage('Orchid', 0.1, 0.045),
  );
  cue(
    224,
    'Climax',
    'Gold release',
    'hit',
    0.06,
    'Take the kick to full width. Keep the white light above the copper rear line.',
    { ...overhead('Porcelain', 'flyout', 1, 3, 'open', 1.31), effect: 'wash' },
    { ...edge('Copper', 'canopy', 1, 1.2, 'kickOnset'), effect: 'wash', gobo: 'open', zoom: 3 },
    ...stage('Copper', 0.99, 0.62),
  );
  cue(
    240,
    'Climax',
    'Last refrain',
    'beats',
    0.55,
    'Stand by bows on the last bar. Hold here for an extended ending.',
    overhead('Copper', 'canopy', 1, 4, 'open', 0.76),
    edge('Porcelain', 'rake', 0.94, 1.19, 'bass'),
    ...stage('Jade', 0.93, 0.63),
  );
  cue(
    252,
    'Afterglow',
    'Bows',
    'go',
    1.45,
    'GO at the last bar or on the conductor’s release. Leave the warm band light up for applause.',
    special(0.46),
    overhead('Copper', 'hold', 0.47, 22, 'iris', 0),
    edge('Moonlight', 'hold', 0.44, 0.14),
    ...stage('Copper', 0.54, 0.75),
  );
  return validateShow(show);
}
