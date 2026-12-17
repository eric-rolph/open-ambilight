import { createShow, makeLayer } from './presets';
import { validateShow, type Cue, type Layer, type Colors, type Show } from './model';
import { makeFx, type EffectClip } from './fx';
import type { Choreography } from './choreography';

// Eric Rolph · Who Else Did You Tell. The first kick at 14.866 is eight
// measures after the pickup. Treat the unmetered dialogue separately.
const bpm = 134;
const beat = 60 / bpm;
const pickup = 0.09;
const bar = (n: number, offset = 0) => pickup + (1 + n * 4 + offset) * beat;

const mint = '#12ff89',
  ice = '#90e6ff',
  amber = '#ff7c16',
  white = '#edffff',
  violet = '#7432ff',
  scarlet = '#ff1636',
  blue = '#0542ff',
  pink = '#ff0eae',
  citron = '#e3ff15',
  aqua = '#02f2ec';
type Move = NonNullable<Layer['movement']>;
type Effect = Layer['effect'];
const trio = (a: string, b: string, c = a): Colors => [a, b, c];
const glass = trio(blue, ice),
  alarm = trio(scarlet, amber),
  terminal = trio('#0031aa', mint),
  ultraviolet = trio(violet, pink),
  electric = trio(aqua, blue),
  flare = trio(amber, '#fff272'),
  orchid = trio(pink, violet, blue),
  prism = trio(aqua, pink, citron);

function gain(points: [number, number][], loop = false): Choreography {
  return {
    beats: points.at(-1)![0],
    loop,
    keys: points.map(([at, level]) => ({ at, level, ease: 'smooth' })),
  };
}

// The second sub hit is a syncopated answer on beat 3-and. These are
// the actual envelope times, shared by streamed and file playback.
function kick(straight: boolean) {
  return straight
    ? gain(
        [
          [0, 1],
          [0.62, 0.24],
          [0.92, 0.24],
          [1, 1],
        ],
        true,
      )
    : gain(
        [
          [0, 1],
          [0.8, 0.28],
          [2.38, 0.23],
          [2.5, 0.95],
          [3.25, 0.28],
          [3.9, 0.23],
          [4, 1],
        ],
        true,
      );
}

export function whoElseShow(): Show {
  const show = createShow('amphitheatre');
  const cues: Cue[] = [];
  const effects: EffectClip[] = [];
  show.fixtures.forEach((f, i) => {
    f.id = 'tell-' + (i + 1);
  });
  // Pair movers outside-in on each pipe. A smaller active rig leaves
  // negative space for the laser sheets, solo spots and the video wall.
  const bank = (prefix: string, test: (index: number) => boolean = () => true) =>
    show.fixtures
      .filter((f) => f.name.startsWith(prefix))
      .filter((_, i) => test(i))
      .map((f) => f.id);
  const keys = bank('Truss 1 ', (i) => i === 10 || i === 13);
  const pipes = bank(
    'Truss ',
    (i) =>
      i % 24 === Math.floor(i / 24) * 3 + 1 ||
      i % 24 === 22 - Math.floor(i / 24) * 3 ||
      i % 24 === Math.floor(i / 24) * 3 ||
      i % 24 === 23 - Math.floor(i / 24) * 3,
  );
  const crown = bank(
    'Truss ',
    (i) => i % 24 === Math.floor(i / 24) * 3 + 2 || i % 24 === 21 - Math.floor(i / 24) * 3,
  );
  const deck = bank('Floor beam ', (i) => i % 3 !== 1);
  const rock = bank('Rock wash ', (i) => i % 3 === 0 || i % 3 === 2);
  const towers = bank('Tower ', (i) => i % 8 === 1 || i % 8 === 4 || i % 8 === 7);
  const stripe = [
    ...bank('Apron '),
    ...bank('Pixel rail ', (i) => [0, 1, 4, 5, 18, 19, 22, 23].includes(i % 24)),
  ];
  const question = [
    '..####..',
    '.##..##.',
    '.....##.',
    '....##..',
    '...##...',
    '........',
    '...##...',
    '........',
  ];
  const glyph = bank('Video ', (i) => question[Math.floor(i / 16)][(i % 16) - 4] === '#');
  const status = bank('Video ', (i) => i === 55 || i === 56 || i === 71 || i === 72);
  const left = bank('Truss 1 ', (i) => i === 5 || i === 6);
  const right = bank('Truss 1 ', (i) => i === 17 || i === 18);
  type Target = Layer['target'] | string[];
  function paint(
    name: string,
    target: Target,
    colors: Colors | string,
    level: number,
    effect: Effect = 'wash',
    opts: Partial<Layer> = {},
  ) {
    return makeLayer({
      name,
      ...(typeof target === 'string' ? { target } : { mask: [...target] }),
      colors: typeof colors === 'string' ? trio(colors, colors) : [...colors],
      effect,
      level,
      signal: 'off',
      amount: 0,
      ...opts,
    });
  }
  function cue(time: number, name: string, fade: number, notes: string, ...layers: Layer[]) {
    const id = 'tell-q' + (cues.length + 1);
    cues.push({
      id,
      name,
      time,
      fade,
      notes,
      focus: {},
      layers: layers.map((l, i) => ({ ...l, id: id + '-' + (i + 1) })),
    });
  }
  const pin = (color: string, x = 0.5, mask = keys) =>
    paint('Voice · tight special', mask, color, 0.97, 'solid', {
      movement: 'hold',
      point: { x, y: 0.965, depth: 0.29 },
      zoom: 9,
      iris: 0.91,
    });
  const panel = (colors: Colors, effect: Effect, level = 0.66, speed = 1) =>
    paint('Screen · ' + effect, 'center', colors, level, effect, { speed, spread: 0.72 });
  const face = (colors: Colors, level = 0.45) =>
    paint('Stone · texture', rock, colors, level, 'wash', {
      movement: 'hold',
      zoom: 28,
      gobo: 'petals',
      speed: 0.45,
    });
  const rails = (colors: Colors, straight = false) =>
    paint(straight ? 'Four on the floor' : 'Sub · 1 and 3+', 'rim', colors, 0.92, 'wash', {
      choreography: kick(straight),
      speed: 0,
    });
  // Short, non-repeating strobe pairs on apron and rail ends only. No shutter channel.
  const strobe = (color = white) =>
    paint('Strobe · edge double', stripe, color, 0.98, 'solid', {
      choreography: gain([
        [0, 1],
        [0.15, 1],
        [0.23, 0],
        [0.93, 0],
        [1, 1],
        [1.15, 1],
        [1.23, 0],
      ]),
    });
  const beams = (
    mask: string[],
    color: Colors | string,
    movement: Move,
    zoom: number,
    level = 0.92,
    period = 16,
    phase = 0.58,
  ) =>
    paint('Beams · ' + movement, mask, color, level, 'wash', {
      movement,
      travel: 0.86,
      phase,
      zoom,
      spread: 0.93,
      choreography: {
        beats: period,
        loop: true,
        keys: [
          { at: 0, ease: 'smooth', zoom },
          { at: period / 2, ease: 'smooth', zoom: zoom * 1.45 },
          { at: period, ease: 'smooth', zoom },
        ],
      },
    });
  const dark = (time: number, name: string, fade = 0.09) =>
    cue(time, name, fade, 'Cut the field to hold the breath.', paint('Out', 'all', blue, 0));

  // Prologue. One green square becomes a conversation across the room.
  const ask = () => paint('Who? · pixel type', glyph, mint, 0.86, 'solid');
  const cursor = () => paint('Status · four tiles', status, mint, 1, 'solid');
  cue(
    0,
    'Wake',
    0,
    'One green cursor before the sub enters.',
    cursor(),
    face(glass, 0.25),
    beams(towers, terminal, 'cross', 4, 0.67, 24),
  );
  cue(
    0.44,
    'Handshake',
    0.09,
    'Let the first sub hang in the air.',
    cursor(),
    pin(ice),
    beams(crown, glass, 'pendulum', 7, 0.79, 24),
  );
  cue(
    4.08,
    'Change the URL',
    0.26,
    'The voice opens the first channel on the left.',
    pin(ice, 0.3, left),
    panel(glass, 'constellation', 0.45),
    face(electric, 0.28),
  );
  cue(
    7.69,
    'Pay the fee',
    0.28,
    'A warmer voice on the opposite bank.',
    pin(amber, 0.7, right),
    panel(alarm, 'mirror', 0.47),
    beams(deck, amber, 'cross', 4, 0.61),
  );
  cue(
    11.25,
    'Same question',
    0.28,
    'Count the taps across both sides.',
    beams(towers, glass, 'diamond', 5),
    ask(),
    paint('Taps', 'rim', terminal, 0.82, 'marquee', { speed: 2 }),
  );
  cue(14.29, 'Different door', 0.08, 'The screen snaps shut on the last word.', cursor());
  type Look = [Colors, Move, Move, Effect];
  function groove(n: number, name: string, [colors, high, low, pattern]: Look, notes: string, fade = 0.47) {
    cue(
      bar(n),
      name,
      fade,
      notes,
      beams(pipes, colors, high, 6, 0.83),
      beams(deck, colors[1], low, 5, 0.74, 12, 0.3),
      panel(colors, pattern, 0.69, 1.32),
      rails(colors),
      face(colors, 0.38),
    );
  }
  groove(
    8,
    'Door opens',
    [electric, 'fan', 'cross', 'tunnel'],
    'First syncopated bass. Answer from below.',
    0.06,
  );
  groove(
    12,
    'Intercept',
    [ultraviolet, 'corkscrew', 'sweep', 'cascade'],
    'Reverse the direction on the second four.',
  );
  cue(
    bar(14, 1.5),
    'Carrier lost',
    0.32,
    'The sub falls away. Keep the ticks above the floor.',
    panel(glass, 'constellation'),
    beams(towers, violet, 'wave', 4, 0.66),
    paint('Ticks', 'rim', orchid, 0.68, 'marquee'),
  );
  groove(
    16,
    'Two in the morning',
    [orchid, 'pendulum', 'circle', 'aurora'],
    'Let the verse speak over a slow rocking arc.',
    0.13,
  );
  cue(
    30.48,
    'White screen',
    0.12,
    'Pull the white rectangle out of the dark.',
    panel(trio(ice, white), 'wash', 0.88),
    pin(white),
    rails(glass),
    face(glass),
  );
  groove(18, 'Half awake', [glass, 'figure8', 'pendulum', 'mirror'], 'Cool the glare and trace the reply.');
  groove(
    20,
    'Private channel',
    [electric, 'cross', 'diamond', 'tracer'],
    'Pull the room inward while the voice lowers.',
  );
  cue(
    39.74,
    'Little green light',
    0.14,
    'The green cursor returns on the lyric. Keep the other tiles dark.',
    cursor(),
    pin(mint),
    beams(deck, terminal, 'fan', 4, 0.69),
    rails(terminal),
  );
  cue(
    bar(23),
    'Online',
    0.28,
    'Let green spread from the cursor into the wall.',
    beams(towers, terminal, 'sweep', 5),
    panel(terminal, 'impact', 0.81),
    rails(terminal),
  );

  function build(n: number, colors: Colors) {
    cue(
      bar(n),
      n === 24 ? 'The leak' : 'The leak spreads',
      0.2,
      'Remove the low end when the bass drops out. Tighten the fan over four bars.',
      paint('Narrow to a line', pipes, colors, 0.92, 'wash', {
        movement: 'wave',
        phase: 0.76,
        travel: 0.7,
        choreography: {
          beats: 16,
          loop: false,
          keys: [
            { at: 0, ease: 'smooth', level: 0.35, zoom: 15 },
            { at: 13, ease: 'smooth', level: 1, zoom: 3 },
            { at: 16, ease: 'smooth', level: 0.2, zoom: 3 },
          ],
        },
      }),
      panel(colors, 'cascade', 0.84, 1.7),
      paint('Sidebands', 'rim', colors, 0.85, 'tracer', { speed: 2.3 }),
    );
    cue(
      bar(n + 3),
      n === 24 ? 'Hold the line' : 'Cut the wire',
      0.24,
      'The scan gathers to a line before the hook.',
      beams(towers, colors, 'cross', 4),
      panel(colors, 'mirror', 0.94, 2.4),
      strobe(colors[1]),
    );
    dark(bar(n + 4, -0.5), 'Inhale');
  }
  function glassEcho(n: number) {
    const lines = ['Hands on the glass', 'Glass · reflection'];
    for (const i of [0, 1]) {
      const pair = i ? trio(ice, blue) : glass;
      cue(
        bar(n, -1 + 2 * i),
        lines[i],
        0.14,
        'Exchange the cold and warm edges on the two halves of the line.',
        beams(towers, pair, 'cross', 4, 0.97, 8),
        beams(deck, i ? pink : aqua, 'diamond', 4),
        panel(i ? trio(pink, ice) : trio(ice, pink), 'mirror', 0.98, 1.75),
        rails(pair),
      );
    }
  }
  // The two sides trade the opening kick and the answer on 3-and. On
  // “we” both halves take the same breath. Keep the existing lamp IDs.
  function voices(n: number, i: number, color: Colors, move: Move) {
    return [0, 1].map(side => {
      const first = n === 92 || (i + side + (n === 56 ? 1 : 0)) % 2 === 0;
      const ids = pipes.filter(id => (show.fixtures.find(f => f.id === id)!.x < .5 ? 0 : 1) === side);
      const a = first ? 1 : .12, b = !first || n === 92 ? 1 : .12;
      const layer = beams(ids, color, move, n === 92 ? 4 : 5, .98);
      layer.name = 'Voice · ' + (side ? 'right' : 'left');
      layer.choreography = gain([[0,a],[.76,a*.62],[2.32,a*.4],[2.5,b],[3.2,b*.64],[3.84,b*.3],[4,a]], true);
      return layer;
    });
  }
  function chorus(n: number, looks: Look[]) {
    const names =
      n === 28
        ? ['Who else?', 'The reply', 'Seal breaks', 'In public', 'Who else again?', 'Witness', 'Hands']
        : n === 56
          ? [
              'Second disclosure',
              'Counterclaim',
              'Static',
              'Public key',
              'Who knows?',
              'Other side',
              'Fingerprints',
            ]
          : [
              'We · open the house',
              'We · answer',
              'In the clear',
              'All sides',
              'Everyone',
              'Many voices',
              'Both hands',
            ];
    looks.forEach(([colors, high, low, pattern], i) => {
      const full = n === 92;
      const [call, reply] = voices(n, i, colors, high);
      cue(
        bar(n + i),
        names[i],
        i === 0 || i === 4 ? 0.055 : 0.32,
        full
          ? 'The pronoun changes to “we”. Spread the answer over the audience.'
          : 'Answer the title phrase with alternating silhouettes. Keep the screen moving between attacks.',
        call,
        beams(deck, colors[1], low, 5, full ? .88 : .66, 8, 0.34),
        beams(towers, colors[0], i % 2 ? 'circle' : 'cross', 4, 0.75, 12),
        face(colors, 0.57),
        panel(colors, pattern, 0.82, 1.6),
        rails(colors),
        ...(full ? [beams(crown, colors[2], 'canopy', 4, 0.91, 16, 0.23)] : []),
        ...(i % 4 === 0 ? [strobe()] : [paint('Sidelights', 'ambient', colors, 0.66, 'pixels')]),
        reply,
      );
    });
    glassEcho(n + 7);
    dark(bar(n + 8, -1), 'Cut the reflection', 0.12);
  }
  build(24, orchid);
  chorus(28, [
    [trio(aqua, pink), 'flyout', 'fan', 'impact'],
    [trio(pink, aqua), 'lattice', 'cross', 'vortex'],
    [orchid, 'wavefront', 'pendulum', 'tunnel'],
    [ultraviolet, 'wavefront', 'pendulum', 'tunnel'],
    [trio(blue, mint), 'zipper', 'figure8', 'cascade'],
    [terminal, 'rake', 'circle', 'blocks'],
    [glass, 'rake', 'circle', 'mirror'],
  ]);
  groove(
    36,
    'Me · sliced',
    [trio(amber, pink), 'zipper', 'cross', 'blocks'],
    'Let the chopped voice ricochet across the proscenium.',
    0.045,
  );
  groove(38, 'Me · scatter', [alarm, 'ballyhoo', 'wavefront', 'vortex'], 'Release the symmetric pairs.');
  groove(
    40,
    'Cross traffic',
    [trio(citron, blue), 'lattice', 'fan', 'cascade'],
    'Cross the two beam fields over the floor.',
  );
  groove(42, 'Echo back', [electric, 'rake', 'diamond', 'mirror'], 'Return the question to the stage.');
  groove(
    44,
    'Second verse',
    [trio(amber, violet), 'pendulum', 'fan', 'aurora'],
    'Shift to lower, warmer light for the new verse.',
    0.13,
  );
  groove(
    48,
    'The record',
    [trio(scarlet, violet), 'diamond', 'sweep', 'tunnel'],
    'The circle contracts and heats up.',
  );
  build(52, alarm);
  chorus(56, [
    [trio(amber, blue), 'lattice', 'sweep', 'impact'],
    [trio(blue, amber), 'canopy', 'cross', 'tunnel'],
    [flare, 'search', 'pendulum', 'cascade'],
    [alarm, 'search', 'pendulum', 'cascade'],
    [trio(scarlet, aqua), 'flyout', 'fan', 'vortex'],
    [trio(aqua, scarlet), 'wavefront', 'diamond', 'blocks'],
    [electric, 'wavefront', 'diamond', 'mirror'],
  ]);

  // A conversation in two pools of light. Keep the response positions
  // constant so an audience can follow the speaker even on a wide shot.
  cue(
    bar(64),
    'The room empties',
    0.06,
    'One last impact. Leave the stage to the two voices.',
    pin(ice),
    panel(glass, 'impact', 0.54),
  );
  // Pre-position the silent side in the dark so the next speaker
  // is already in focus when the line lands.
  const standby = (answer: number) => ({
    ...(answer ? pin(ice, 0.3, left) : pin(amber, 0.7, right)),
    name: 'Standby · other voice',
    choreography: gain([
      [0, 0],
      [8, 0],
    ]),
  });
  const dialogue: [number, string][] = [
    [116.88, 'Question'],
    [118.2, 'Rebuttal'],
    [121.03, 'Again'],
    [121.92, 'No'],
    [124.02, 'Question returns'],
    [125.48, 'Deflection'],
    [128.23, 'Last question'],
    [129.11, 'Where?'],
  ];
  dialogue.forEach(([time, name], i) => {
    const answer = i % 2;
    const duration = (dialogue[i + 1]?.[0] ?? bar(72)) - time;
    const side = answer ? 1 : -1;
    cue(
      time,
      name,
      0.16,
      answer ? 'Isolate the answering voice on the warm side.' : 'Isolate the question on the cool side.',
      answer ? pin(amber, 0.7, right) : pin(ice, 0.3, left),
      standby(answer),
      face(answer ? alarm : glass, 0.24),
      paint(
        'Voice print',
        answer ? bank('Tower R2 ') : bank('Tower L2 '),
        answer ? amber : aqua,
        0.6,
        'pulse',
        { movement: 'hold', zoom: 4, speed: 0.62 },
      ),
      paint('Doorway · ' + (answer ? 'right' : 'left'),
        bank('Truss 4 ', j => Math.abs(j - (answer ? 18 : 5)) <= 2),
        answer ? amber : blue, .84, 'solid', {
          movement: 'hold', zoom: 4,
          focusPath: { active: true, keys: [.36, .19, .16].map((x, k) => ({
            time: duration * k / 2, x: .5 + side * x, y: .98, depth: .48, curve: 'smooth',
          })) },
          choreography: gain([[0,.16],[duration * .27 / beat,1],[duration * .74 / beat,.5],[duration / beat,0]]),
        }),

    );
  });
  groove(
    72,
    'Back in the box',
    [ultraviolet, 'circle', 'fan', 'tunnel'],
    'Snap the room back into the conversation.',
    0.05,
  );
  groove(
    74,
    'Closing in',
    [trio(pink, scarlet), 'cross', 'cross', 'mirror'],
    'Close in on the first syllable.',
  );
  function roll(time: number, name: string, colors: Colors, period: number) {
    cue(
      time,
      name,
      0.14,
      'Chase across the screen at the rate of the chopped consonants.',
      beams(towers, colors, 'wave', 4, 0.93, 8),
      beams(pipes, colors[1], 'fan', 4, 0.8, 12),
      paint('Repeat · ' + period + ' beats', 'center', colors, 0.82, 'cascade', {
        choreography: gain(
          [
            [0, 1],
            [period, 0.98],
          ],
          true,
        ),
      }),
      paint('Divide', 'rim', colors, 0.96, 'marquee', { speed: 2.2 }),
      face(colors, 0.34),
    );
  }
  roll(136.48, 'Box · repeat', trio(pink, amber), 1);
  roll(139.61, 'Box · double', trio(citron, scarlet), 0.5);
  cue(142.93, 'Unanswered', 0.07, 'Leave the naked question in a single spot.', pin(white), ask());
  cue(
    bar(80),
    'Bare kick',
    0.045,
    'Straight quarter notes here. Let the light breathe with each kick.',
    beams(deck, scarlet, 'fan', 5, 0.93, 16),
    rails(alarm, true),
    paint('Quarter pulse', 'center', alarm, 0.73, 'solid', { choreography: kick(true) }),
    strobe(scarlet),
  );
  roll(bar(82), 'Double time', flare, 0.5);
  dark(bar(84, -1), 'Air before impact', 0.075);
  cue(
    bar(84),
    'Breach',
    0.045,
    'Bass returns. Let the full width open before changing hue.',
    beams(pipes, prism, 'flyout', 4, 1, 12),
    beams(deck, aqua, 'canopy', 4, 0.96, 12),
    beams(towers, pink, 'cross', 5),
    panel(prism, 'rainbow', 0.81, 1.28),
    rails(prism),
    face(orchid),
    strobe(),
  );
  groove(
    86,
    'Who · fragment',
    [trio(citron, violet), 'zipper', 'cross', 'blocks'],
    'Slice the room with the stutter.',
  );
  groove(
    88,
    'Who · afterimage',
    [trio(blue, pink), 'lattice', 'rake', 'vortex'],
    'Trade the screen with the beams.',
  );
  groove(
    90,
    'Who · multiply',
    [prism, 'search', 'pendulum', 'rainbow'],
    'The two voices merge into a spectrum.',
  );
  cue(
    bar(91),
    'Singular',
    0.18,
    'Hold the last singular question in the green of the opening.',
    pin(mint),
    ask(),
    face(terminal, 0.25),
  );
  chorus(92, [
    [prism, 'flyout', 'wavefront', 'rainbow'],
    [trio(pink, citron, aqua), 'canopy', 'zipper', 'rainbow'],
    [trio(amber, pink), 'rake', 'circle', 'aurora'],
    [flare, 'rake', 'circle', 'aurora'],
    [trio(mint, violet, amber), 'lattice', 'flyout', 'vortex'],
    [electric, 'wavefront', 'cross', 'cascade'],
    [glass, 'wavefront', 'cross', 'mirror'],
  ]);
  cue(
    bar(100),
    'Us',
    0.045,
    'Take the final answer from the stage all the way out into the house.',
    { ...beams(pipes, flare, 'canopy', 4, 1, 16),
      choreography: gain([[0,1],[.65,.94],[1.46,.26],[3.88,.19],[4,1],[5,.6],[8,.92]]) },
    { ...beams(crown, ice, 'search', 4, .86),
      choreography: gain([[0,1],[.7,.14],[2.35,.12],[2.5,1],[3.6,.1],[4,1]], true) },
    beams(deck, pink, 'flyout', 4, 0.95),
    panel(flare, 'mirror', 0.66, 1.37),
    rails(flare),
    strobe(),
    face(alarm),
  );
  groove(
    102,
    'Us · echoes',
    [trio(scarlet, violet, amber), 'ballyhoo', 'wave', 'vortex'],
    'Let the silhouettes split apart.',
  );
  groove(
    104,
    'Us · scatter',
    [trio(violet, aqua), 'zipper', 'fan', 'rainbow'],
    'A final sweep through the full spectrum.',
  );
  groove(
    106,
    'Sell us the door',
    [flare, 'wavefront', 'cross', 'mirror'],
    'Quote the two edges of the opening door in gold.',
  );
  groove(
    108,
    'The bill',
    [orchid, 'pendulum', 'diamond', 'tunnel'],
    'Pull back from the house to the original two colors.',
  );
  cue(
    197.8,
    'I only told the machine',
    0.27,
    'The room contracts to a single voice and the original status light.',
    pin(ice),
    cursor(),
    rails(terminal),
    face(glass, 0.24),
  );
  cue(bar(112), 'Offline', 0.52, 'Let the rails disappear with the drums.', cursor(), face(terminal, 0.2));
  [202.95, 203.84, 204.29].forEach((time, i) =>
    cue(
      time,
      'Knock ' + (i + 1),
      0.035,
      'Three hollow knocks, left, right, center.',
      cursor(),
      paint('Knock', [left, right, keys][i], ice, 0.95, 'solid', {
        movement: 'hold',
        zoom: 6,
        point: { x: [0.3, 0.7, 0.5][i], y: 0.97, depth: 0.29 },
        choreography: gain([
          [0, 1],
          [0.18, 1],
          [0.95, 0],
        ]),
      }),
    ),
  );
  cue(
    204.74,
    'Last sub',
    0.045,
    'Leave one green afterimage over the sub tail.',
    cursor(),
    beams(deck, terminal, 'fan', 5, 0.73),
  );
  dark(205.18, 'Sleep', 1.79);

  const fx = (
    name: string,
    kind: 'laser' | 'fog',
    start: number,
    end: number,
    color: string,
    params: Partial<EffectClip>,
  ) => {
    effects.push({
      ...makeFx(kind, start, end, bpm, end - start),
      id: 'tell-fx-' + (effects.length + 1),
      name,
      color,
      seed: 134 + effects.length * 31,
      ...params,
    });
  };
  function laser(
    name: string,
    n: number,
    length: number,
    color: string,
    pattern: EffectClip['pattern'],
    count: number,
    y: number,
    speed: number,
  ) {
    fx(name, 'laser', bar(n), bar(n) + length * beat, color, {
      pattern,
      count,
      y,
      speed,
      spread: count === 1 ? 0.92 : 0.68,
      opening: count === 1 ? .86 : .65,
      phrasing: pattern === 'braid' ? 'trade' : pattern === 'wave' ? 'chase' : pattern === 'fan' ? 'fold' : 'flow',
      spectrum: n === 88 ? .92 : n >= 84 ? .22 : .08,
      rays: pattern === 'tunnel' ? 16 : count > 2 ? 8 : 11,
      intensity: 0.88,
      volume: 0.84,
      depth: y > 0.65 ? 0.52 : 0.78,
      fadeIn: 0.06,
      fadeOut: 0.34,
    });
  }
  laser('Dial tone', 12, 8, violet, 'sheet', 1, 0.41, 0.57);
  laser('Access granted', 23, 4, mint, 'fan', 1, 0.54, 0.61);
  laser('First question', 28, 8, aqua, 'fan', 2, 0.28, 0.94);
  laser('Second question', 32, 8, pink, 'sheet', 3, 0.74, 0.78);
  laser('Chopped reply', 36, 12, amber, 'wave', 3, 0.35, 1.23);
  laser('Echo chamber', 40, 12, citron, 'tunnel', 2, 0.69, 1.15);
  fx('Smoke · on the lyric', 'fog', 95.42, bar(56), ice, {
    volume: 0.83,
    intensity: 0.72,
    fadeIn: 1,
    fadeOut: 1.73,
  });
  laser('The wire', 55, 3.5, scarlet, 'sheet', 1, 0.44, 0.4);
  laser('Intercept', 56, 12, blue, 'fan', 4, 0.25, 0.97);
  laser('Transfer', 60, 8, aqua, 'liquid', 2, 0.72, 1.26);
  laser('Scan', 74, 8, pink, 'sheet', 2, 0.38, 0.6);
  laser('Chop', 76, 13, amber, 'wave', 3, 0.74, 1.3);
  laser('Bass line', 80, 8, scarlet, 'sheet', 1, 0.4, 0.52);
  laser('Acceleration', 82, 7, citron, 'fan', 2, 0.6, 1.4);
  laser('Breach · high', 84, 16, aqua, 'braid', 4, 0.24, 1.1);
  laser('Breach · low', 84, 8, pink, 'sheet', 2, 0.78, 0.84);
  laser('Spectrum', 88, 12, citron, 'tunnel', 3, 0.35, 1.12);
  laser('Shared · high', 92, 8, amber, 'wave', 3, 0.27, 1.16);
  laser('Shared · low', 92, 12, aqua, 'sheet', 2, 0.73, 0.87);
  laser('All sides', 96, 9, pink, 'fan', 4, 0.44, 1.24);
  laser('Final answer', 100, 8, citron, 'sheet', 4, 0.24, 0.93);
  laser('Final answer · reflection', 100, 12, pink, 'fan', 3, 0.74, 0.88);
  laser('Ripple', 104, 8, aqua, 'liquid', 3, 0.39, 1.06);
  fx('Residual mist', 'fog', 197.8, 205.8, mint, { volume: 0.54, intensity: 0.5, fadeIn: 1.8, fadeOut: 3.2 });
  return validateShow({
    ...show,
    name: 'Who Else Did You Tell',
    master: 0.97,
    bpm,
    beatOffset: pickup,
    duration: 207.16,
    // Short vocal landmarks for rehearsal. The authored cues carry the
    // existing lighting, leaving the accent layer free for the operator.
    lyrics: [
      { time: 12.55, text: 'Same question' },
      { time: 14.32, text: 'Different door' },
      { time: 28.85, text: 'Two in the morning' },
      { time: 30.48, text: 'White screen' },
      { time: 39.74, text: 'Little green light' },
      { time: 50.9, text: 'Who else did you tell?' },
      { time: 52.72, text: 'Who else did you tell?' },
      { time: 58.08, text: 'Who else did you tell?' },
      { time: 59.88, text: 'Who else did you tell?' },
      { time: 62.76, text: 'Hands on the glass' },
      { time: 96.26, text: 'Smoke' },
      { time: 101, text: 'Who else did you tell?' },
      { time: 102.82, text: 'Who else did you tell?' },
      { time: 108.2, text: 'Who else did you tell?' },
      { time: 110, text: 'Who else did you tell?' },
      { time: 112.9, text: 'Hands on the glass' },
      { time: 121.92, text: 'No' },
      { time: 129.11, text: 'Where?' },
      { time: 136.48, text: 'Box' },
      { time: 143, text: 'Who else?' },
      { time: 165.1, text: 'Who else did we tell?' },
      { time: 167.34, text: 'Who else did we tell?' },
      { time: 172.62, text: 'Who else did we tell?' },
      { time: 174.56, text: 'Who else did we tell?' },
      { time: 177.38, text: 'Hands on the glass' },
      { time: 179.52, text: 'Us' },
      { time: 190.2, text: 'Sell us the door' },
      { time: 197.8, text: 'I only told the machine' },
    ],
    cues,
    effects,
  });
}
